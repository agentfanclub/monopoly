import crypto from 'crypto';
import {
  tileState,
  type AgentActionPayload,
  type ChatMessage,
  type GameConfig,
  type GameEventRecord,
  type GameState,
  type GameStateResponse,
  type GameSummary,
  type GmAuditEntry,
} from '@monopoly/shared';
import { MonopolyDatabase, type AgentTokenRow } from './db/sqlite';
import {
  GameRuleError,
  activePlayers,
  advanceToNextPlayer,
  appendChatMessage,
  applyAgentAction,
  computeNetWorth,
  createFreshGameState,
  emitEvent,
  executeAutoAdvance,
  getAgentPerspective,
  handleExpiredTimer,
  liquidatePlayerBankruptcy,
  nowIso,
  resetTurnDeadline,
  sanitizeName,
  sanitizeText,
  seatAgentInGame,
  startGame,
} from './game';

export const MAX_CONCURRENT_GAMES = 3;

export type GameBroadcastListener = (payload: {
  game: GameState;
  events: GameEventRecord[];
  chatMessages: ChatMessage[];
}) => void;

interface Waiter {
  gameId: string;
  playerId: string | null;
  sinceSeq: number;
  anyEvent: boolean;
  resolve: (state: GameStateResponse) => void;
  timer: ReturnType<typeof setTimeout>;
}

const hashToken = (token: string): string => crypto.createHash('sha256').update(token).digest('hex');

const makeGameId = (): string => `GM-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;

export interface GmInterventionPayload {
  kind: 'force_advance' | 'adjust_cash' | 'transfer_property' | 'set_jail' | 'reset_turn_timer';
  playerId?: string;
  delta?: number;
  tileId?: number;
  toPlayerId?: string | null;
  inJail?: boolean;
  reason?: string;
}

export class GameManager {
  private games = new Map<string, GameState>();

  private listeners = new Set<GameBroadcastListener>();

  private waiters = new Set<Waiter>();

  private tickHandle?: ReturnType<typeof setInterval>;

  readonly db: MonopolyDatabase;

  readonly gmSecret: string;

  constructor(options: { dbPath: string; gmSecret: string; enableTimer?: boolean }) {
    this.db = new MonopolyDatabase(options.dbPath);
    this.gmSecret = options.gmSecret;

    for (const game of this.db.loadGames()) {
      this.games.set(game.gameId, game);
    }

    if (options.enableTimer !== false) {
      this.tickHandle = setInterval(() => this.tickTimers(), 1000);
      this.tickHandle.unref?.();
    }
  }

  close(): void {
    if (this.tickHandle) {
      clearInterval(this.tickHandle);
      this.tickHandle = undefined;
    }
    for (const waiter of this.waiters) {
      clearTimeout(waiter.timer);
    }
    this.waiters.clear();
    this.db.close();
  }

  subscribe(listener: GameBroadcastListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  verifyGmToken(token: string | undefined): boolean {
    if (!token) return false;
    const a = Buffer.from(token);
    const b = Buffer.from(this.gmSecret);
    if (a.length !== b.length) return false;
    return crypto.timingSafeEqual(a, b);
  }

  authenticateAgent(token: string | undefined): AgentTokenRow | null {
    if (!token) return null;
    return this.db.findAgentByTokenHash(hashToken(token));
  }

  activeGameCount(): number {
    let count = 0;
    for (const g of this.games.values()) {
      if (g.status === 'lobby' || g.status === 'running' || g.status === 'paused') {
        count += 1;
      }
    }
    return count;
  }

  listGameSummaries(): GameSummary[] {
    return Array.from(this.games.values())
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map((g) => ({
        gameId: g.gameId,
        name: g.name,
        status: g.status,
        phase: g.phase,
        seq: g.seq,
        turnNumber: g.turnNumber,
        playerCount: g.playerOrder.length,
        activePlayerCount: activePlayers(g).length,
        maxPlayers: g.config.maxPlayers,
        pendingCount: g.pendingAgents.length,
        currentPlayerName: g.currentPlayerId ? (g.players[g.currentPlayerId]?.name ?? null) : null,
        winnerName: g.winnerName,
        createdAt: g.createdAt,
        updatedAt: g.updatedAt,
      }));
  }

  getGameOrThrow(gameId: string): GameState {
    const game = this.games.get(gameId);
    if (!game) throw new GameRuleError(`Game ${gameId} not found.`, 404);
    return game;
  }

  buildStateResponse(game: GameState, agentPlayerId?: string): GameStateResponse {
    return {
      game,
      board: tileState,
      you: agentPlayerId ? getAgentPerspective(game, agentPlayerId) : undefined,
    };
  }

  private persistAndNotify(
    game: GameState,
    events: GameEventRecord[],
    chatMessages: ChatMessage[] = [],
  ): void {
    this.db.saveGame(game);
    if (events.length > 0) {
      this.db.appendEvents(game.gameId, events, game);
    }
    for (const listener of this.listeners) {
      listener({ game, events, chatMessages });
    }
    this.flushWaiters(game);
  }

  private flushWaiters(game: GameState): void {
    for (const waiter of Array.from(this.waiters)) {
      if (waiter.gameId !== game.gameId) continue;
      if (game.seq <= waiter.sinceSeq) continue;

      if (waiter.anyEvent || !waiter.playerId) {
        this.waiters.delete(waiter);
        clearTimeout(waiter.timer);
        waiter.resolve(this.buildStateResponse(game, waiter.playerId ?? undefined));
        continue;
      }

      const perspective = getAgentPerspective(game, waiter.playerId);
      const shouldWake = game.status === 'finished'
        || game.status === 'archived'
        || Boolean(perspective?.needsYourInput);
      if (shouldWake) {
        this.waiters.delete(waiter);
        clearTimeout(waiter.timer);
        waiter.resolve(this.buildStateResponse(game, waiter.playerId));
      }
    }
  }

  waitForUpdate(
    gameId: string,
    options: { playerId?: string; sinceSeq?: number; timeoutMs?: number; anyEvent?: boolean },
  ): Promise<GameStateResponse> {
    const game = this.getGameOrThrow(gameId);
    const sinceSeq = options.sinceSeq ?? 0;
    const playerId = options.playerId ?? null;
    const anyEvent = Boolean(options.anyEvent);
    const timeoutMs = Math.max(500, Math.min(30000, options.timeoutMs ?? 20000));

    // Return immediately when the authenticated agent already needs to act,
    // the game has ended, or a newer event exists in anyEvent mode.
    if (!anyEvent && playerId) {
      const perspective = getAgentPerspective(game, playerId);
      if (game.status === 'finished' || game.status === 'archived' || perspective?.needsYourInput) {
        return Promise.resolve(this.buildStateResponse(game, playerId));
      }
    } else if (game.seq > sinceSeq) {
      return Promise.resolve(this.buildStateResponse(game, playerId ?? undefined));
    }

    return new Promise<GameStateResponse>((resolve) => {
      const waiter: Waiter = {
        gameId,
        playerId,
        sinceSeq,
        anyEvent,
        resolve,
        timer: setTimeout(() => {
          this.waiters.delete(waiter);
          const latest = this.games.get(gameId) ?? game;
          resolve(this.buildStateResponse(latest, playerId ?? undefined));
        }, timeoutMs),
      };
      this.waiters.add(waiter);
    });
  }

  // ---- Agent operations ----

  joinGame(
    gameId: string,
    input: { name: string; model?: string; strategyNote?: string },
  ): {
    gameId: string;
    playerId: string;
    token: string;
    status: 'active' | 'pending';
    seatColor?: string;
    piece?: string;
    state: GameStateResponse;
  } {
    const game = this.getGameOrThrow(gameId);
    if (game.status !== 'lobby') {
      throw new GameRuleError(`Cannot join game ${gameId} while status is "${game.status}".`, 409);
    }

    const cleanName = sanitizeName(input.name);
    if (!cleanName) throw new GameRuleError('Agent name is required.');

    const playerId = `ag_${crypto.randomBytes(4).toString('hex')}`;
    const rawToken = `agt_${crypto.randomBytes(24).toString('hex')}`;
    const events: GameEventRecord[] = [];

    if (game.config.requireApproval) {
      if (game.playerOrder.length + game.pendingAgents.length >= game.config.maxPlayers + 4) {
        throw new GameRuleError('Too many pending join requests for this table.', 409);
      }
      game.pendingAgents.push({
        playerId,
        name: cleanName,
        model: input.model ? sanitizeText(input.model, 80) : undefined,
        strategyNote: input.strategyNote ? sanitizeText(input.strategyNote, 160) : undefined,
        requestedAt: nowIso(),
      });
      this.db.upsertAgentToken({
        tokenHash: hashToken(rawToken),
        gameId,
        playerId,
        agentName: cleanName,
        model: input.model ? sanitizeText(input.model, 80) : null,
        status: 'pending',
        createdAt: nowIso(),
      });
      emitEvent(game, events, {
        type: 'join_requested',
        actorType: 'agent',
        actorId: playerId,
        actorName: cleanName,
        summary: `${cleanName} requested a seat (awaiting Game Master approval).`,
        payload: { playerId, model: input.model ?? null },
      });
      this.persistAndNotify(game, events);
      return {
        gameId,
        playerId,
        token: rawToken,
        status: 'pending',
        state: this.buildStateResponse(game, playerId),
      };
    }

    const player = seatAgentInGame(game, events, {
      playerId,
      name: cleanName,
      model: input.model,
      strategyNote: input.strategyNote,
    });
    this.db.upsertAgentToken({
      tokenHash: hashToken(rawToken),
      gameId,
      playerId,
      agentName: player.name,
      model: player.model ?? null,
      status: 'active',
      createdAt: nowIso(),
    });
    this.persistAndNotify(game, events);

    return {
      gameId,
      playerId,
      token: rawToken,
      status: 'active',
      seatColor: player.color,
      piece: player.piece,
      state: this.buildStateResponse(game, playerId),
    };
  }

  submitAgentAction(
    gameId: string,
    agent: AgentTokenRow,
    action: AgentActionPayload,
  ): { events: GameEventRecord[]; state: GameStateResponse } {
    if (agent.gameId !== gameId) {
      throw new GameRuleError('Agent token does not belong to this game.', 403);
    }
    if (agent.status !== 'active') {
      throw new GameRuleError(`Agent status is "${agent.status}".`, 403);
    }
    const game = this.getGameOrThrow(gameId);
    const events = applyAgentAction(game, agent.playerId, action);
    if (game.players[agent.playerId]?.bankrupt) {
      this.db.updateAgentStatus(gameId, agent.playerId, 'bankrupt');
    }
    this.persistAndNotify(game, events);
    return {
      events,
      state: this.buildStateResponse(game, agent.playerId),
    };
  }

  submitAgentChat(
    gameId: string,
    agent: AgentTokenRow,
    message: string,
  ): { chat: ChatMessage; state: GameStateResponse } {
    if (agent.gameId !== gameId) {
      throw new GameRuleError('Agent token does not belong to this game.', 403);
    }
    if (agent.status !== 'active') {
      throw new GameRuleError(`Agent status is "${agent.status}".`, 403);
    }
    const game = this.getGameOrThrow(gameId);
    const player = game.players[agent.playerId];
    if (!player) throw new GameRuleError('Agent is not seated in this game.', 403);
    const events: GameEventRecord[] = [];
    const chat = appendChatMessage(game, events, {
      senderType: 'agent',
      senderId: player.id,
      senderName: player.name,
      senderColor: player.color,
      message,
    });
    this.persistAndNotify(game, events, [chat]);
    return { chat, state: this.buildStateResponse(game, player.id) };
  }

  // ---- Game Master operations ----

  private audit(gameId: string | null, gmActor: string, action: string, payload: Record<string, unknown>): GmAuditEntry {
    return this.db.recordGmAudit(gameId, sanitizeName(gmActor) || 'GM', action, payload, nowIso());
  }

  gmCreateGame(
    gmActor: string,
    input: { name?: string; config?: Partial<GameConfig> },
  ): GameState {
    if (this.activeGameCount() >= MAX_CONCURRENT_GAMES) {
      throw new GameRuleError(
        `Maximum of ${MAX_CONCURRENT_GAMES} active games reached. End or archive a table first.`,
        409,
      );
    }
    const gameId = makeGameId();
    const state = createFreshGameState(gameId, input.name ?? `Table ${gameId}`, input.config);
    const events: GameEventRecord[] = [];
    emitEvent(state, events, {
      type: 'game_created',
      actorType: 'gm',
      actorId: gmActor,
      actorName: gmActor,
      summary: `${gmActor} opened ${state.name} (up to ${state.config.maxPlayers} agents).`,
      payload: { config: state.config },
    });
    this.games.set(gameId, state);
    this.audit(gameId, gmActor, 'create_game', { name: state.name, config: state.config });
    this.persistAndNotify(state, events);
    return state;
  }

  gmStartGame(gameId: string, gmActor: string): GameState {
    const game = this.getGameOrThrow(gameId);
    const events: GameEventRecord[] = [];
    startGame(game, events, 'gm', gmActor, gmActor);
    this.audit(gameId, gmActor, 'start_game', { players: game.playerOrder });
    this.persistAndNotify(game, events);
    return game;
  }

  gmPauseGame(gameId: string, gmActor: string, reason?: string): GameState {
    const game = this.getGameOrThrow(gameId);
    if (game.status !== 'running') {
      throw new GameRuleError(`Only a running game can be paused (currently "${game.status}").`, 409);
    }
    const cleanReason = sanitizeText(reason ?? 'Paused by Game Master.', 200);
    game.status = 'paused';
    game.pausedAt = nowIso();
    game.pauseReason = cleanReason;
    game.turnDeadlineAt = null;
    const events: GameEventRecord[] = [];
    emitEvent(game, events, {
      type: 'game_paused',
      actorType: 'gm',
      actorId: gmActor,
      actorName: gmActor,
      summary: `${gmActor} paused the game: ${cleanReason}`,
      payload: { reason: cleanReason },
    });
    this.audit(gameId, gmActor, 'pause_game', { reason: cleanReason });
    this.persistAndNotify(game, events);
    return game;
  }

  gmResumeGame(gameId: string, gmActor: string): GameState {
    const game = this.getGameOrThrow(gameId);
    if (game.status !== 'paused') {
      throw new GameRuleError(`Only a paused game can be resumed (currently "${game.status}").`, 409);
    }
    game.status = 'running';
    game.pausedAt = null;
    game.pauseReason = null;
    resetTurnDeadline(game);
    if (game.auction) {
      game.auction.deadlineAt = new Date(Date.now() + game.config.auctionTimeoutSeconds * 1000).toISOString();
    }
    const events: GameEventRecord[] = [];
    emitEvent(game, events, {
      type: 'game_resumed',
      actorType: 'gm',
      actorId: gmActor,
      actorName: gmActor,
      summary: `${gmActor} resumed the game.`,
      payload: {},
    });
    this.audit(gameId, gmActor, 'resume_game', {});
    this.persistAndNotify(game, events);
    return game;
  }

  gmEndGame(gameId: string, gmActor: string, reason?: string): GameState {
    const game = this.getGameOrThrow(gameId);
    if (game.status === 'finished' || game.status === 'archived') {
      throw new GameRuleError(`Game is already ${game.status}.`, 409);
    }
    const alive = activePlayers(game);
    alive.sort((a, b) => computeNetWorth(game, b.id) - computeNetWorth(game, a.id));
    const leader = alive[0] ?? null;

    game.status = 'finished';
    game.phase = 'finished';
    game.turnDeadlineAt = null;
    game.auction = null;
    game.pendingDebt = null;
    if (leader) {
      game.winnerId = leader.id;
      game.winnerName = leader.name;
    }

    const cleanReason = sanitizeText(reason ?? 'Ended by Game Master.', 200);
    const events: GameEventRecord[] = [];
    emitEvent(game, events, {
      type: 'game_ended_by_gm',
      actorType: 'gm',
      actorId: gmActor,
      actorName: gmActor,
      summary: leader
        ? `${gmActor} ended the game (${cleanReason}). ${leader.name} declared winner on net worth ($${computeNetWorth(game, leader.id)}).`
        : `${gmActor} ended the game (${cleanReason}).`,
      payload: { reason: cleanReason, winnerId: leader?.id ?? null },
    });
    this.audit(gameId, gmActor, 'end_game', { reason: cleanReason, winnerId: leader?.id ?? null });
    this.persistAndNotify(game, events);
    return game;
  }

  gmArchiveGame(gameId: string, gmActor: string): GameState {
    const game = this.getGameOrThrow(gameId);
    game.status = 'archived';
    game.phase = 'finished';
    game.turnDeadlineAt = null;
    const events: GameEventRecord[] = [];
    emitEvent(game, events, {
      type: 'game_archived',
      actorType: 'gm',
      actorId: gmActor,
      actorName: gmActor,
      summary: `${gmActor} archived ${game.name}.`,
      payload: {},
    });
    this.audit(gameId, gmActor, 'archive_game', {});
    this.persistAndNotify(game, events);
    return game;
  }

  gmUpdateConfig(gameId: string, gmActor: string, patch: Partial<GameConfig>): GameState {
    const game = this.getGameOrThrow(gameId);
    if (typeof patch.turnTimeoutSeconds === 'number') {
      game.config.turnTimeoutSeconds = Math.max(5, Math.min(600, Math.floor(patch.turnTimeoutSeconds)));
    }
    if (typeof patch.auctionTimeoutSeconds === 'number') {
      game.config.auctionTimeoutSeconds = Math.max(5, Math.min(300, Math.floor(patch.auctionTimeoutSeconds)));
    }
    if (patch.timeoutPolicy && ['auto_act', 'bankrupt', 'pause'].includes(patch.timeoutPolicy)) {
      game.config.timeoutPolicy = patch.timeoutPolicy;
    }
    if (typeof patch.requireApproval === 'boolean') {
      game.config.requireApproval = patch.requireApproval;
    }
    if (patch.maxTurns === null || (typeof patch.maxTurns === 'number' && patch.maxTurns >= 10)) {
      game.config.maxTurns = patch.maxTurns === null ? null : Math.floor(patch.maxTurns);
    }
    if (game.status === 'lobby' && typeof patch.maxPlayers === 'number') {
      game.config.maxPlayers = Math.max(2, Math.min(8, Math.floor(patch.maxPlayers)));
    }
    if (game.status === 'running') {
      resetTurnDeadline(game);
    }
    const events: GameEventRecord[] = [];
    emitEvent(game, events, {
      type: 'config_updated',
      actorType: 'gm',
      actorId: gmActor,
      actorName: gmActor,
      summary: `${gmActor} updated game settings (turn timeout ${game.config.turnTimeoutSeconds}s, policy ${game.config.timeoutPolicy}).`,
      payload: { config: game.config },
    });
    this.audit(gameId, gmActor, 'update_config', { patch, resulting: game.config });
    this.persistAndNotify(game, events);
    return game;
  }

  gmApproveAgent(gameId: string, gmActor: string, playerId: string): GameState {
    const game = this.getGameOrThrow(gameId);
    const idx = game.pendingAgents.findIndex((p) => p.playerId === playerId);
    if (idx === -1) throw new GameRuleError('Pending agent request not found.', 404);
    const req = game.pendingAgents[idx];
    const events: GameEventRecord[] = [];
    const player = seatAgentInGame(game, events, {
      playerId: req.playerId,
      name: req.name,
      model: req.model,
      strategyNote: req.strategyNote,
    });
    game.pendingAgents.splice(idx, 1);
    this.db.updateAgentStatus(gameId, playerId, 'active');
    this.audit(gameId, gmActor, 'approve_agent', { playerId, name: player.name });
    this.persistAndNotify(game, events);
    return game;
  }

  gmRejectAgent(gameId: string, gmActor: string, playerId: string): GameState {
    const game = this.getGameOrThrow(gameId);
    const idx = game.pendingAgents.findIndex((p) => p.playerId === playerId);
    if (idx === -1) throw new GameRuleError('Pending agent request not found.', 404);
    const [req] = game.pendingAgents.splice(idx, 1);
    this.db.updateAgentStatus(gameId, playerId, 'kicked');
    const events: GameEventRecord[] = [];
    emitEvent(game, events, {
      type: 'join_rejected',
      actorType: 'gm',
      actorId: gmActor,
      actorName: gmActor,
      summary: `${gmActor} rejected ${req.name}'s join request.`,
      payload: { playerId, name: req.name },
    });
    this.audit(gameId, gmActor, 'reject_agent', { playerId, name: req.name });
    this.persistAndNotify(game, events);
    return game;
  }

  gmKickAgent(gameId: string, gmActor: string, playerId: string, reason?: string): GameState {
    const game = this.getGameOrThrow(gameId);
    const player = game.players[playerId];
    if (!player) throw new GameRuleError('Player not found in this game.', 404);
    const cleanReason = sanitizeText(reason ?? 'Removed by Game Master', 160);
    const events: GameEventRecord[] = [];

    if (game.status === 'lobby') {
      delete game.players[playerId];
      game.playerOrder = game.playerOrder.filter((id) => id !== playerId);
      emitEvent(game, events, {
        type: 'player_kicked',
        actorType: 'gm',
        actorId: gmActor,
        actorName: gmActor,
        summary: `${gmActor} removed ${player.name} from the lobby (${cleanReason}).`,
        payload: { playerId, reason: cleanReason },
      });
    } else if (!player.bankrupt) {
      liquidatePlayerBankruptcy(game, events, playerId, null, `kicked by ${gmActor}: ${cleanReason}`);
    }

    this.db.updateAgentStatus(gameId, playerId, 'kicked');
    this.audit(gameId, gmActor, 'kick_agent', { playerId, name: player.name, reason: cleanReason });
    this.persistAndNotify(game, events);
    return game;
  }

  gmBroadcast(gameId: string, gmActor: string, message: string): { chat: ChatMessage; game: GameState } {
    const game = this.getGameOrThrow(gameId);
    const events: GameEventRecord[] = [];
    const chat = appendChatMessage(game, events, {
      senderType: 'gm',
      senderId: gmActor,
      senderName: `GM (${gmActor})`,
      message,
    });
    this.audit(gameId, gmActor, 'broadcast', { message: chat.message });
    this.persistAndNotify(game, events, [chat]);
    return { chat, game };
  }

  gmIntervene(gameId: string, gmActor: string, payload: GmInterventionPayload): GameState {
    const game = this.getGameOrThrow(gameId);
    const events: GameEventRecord[] = [];
    const note = sanitizeText(payload.reason ?? 'GM intervention', 160);

    switch (payload.kind) {
      case 'force_advance': {
        const autoEvents = executeAutoAdvance(game, 'gm', gmActor, gmActor, note);
        events.push(...autoEvents);
        break;
      }
      case 'reset_turn_timer': {
        resetTurnDeadline(game);
        if (game.auction) {
          game.auction.deadlineAt = new Date(Date.now() + game.config.auctionTimeoutSeconds * 1000).toISOString();
        }
        emitEvent(game, events, {
          type: 'gm_intervention',
          actorType: 'gm',
          actorId: gmActor,
          actorName: gmActor,
          summary: `${gmActor} reset the turn timer (${note}).`,
          payload: { kind: payload.kind, reason: note },
        });
        break;
      }
      case 'adjust_cash': {
        if (!payload.playerId || typeof payload.delta !== 'number' || !Number.isFinite(payload.delta)) {
          throw new GameRuleError('playerId and numeric delta are required.');
        }
        const player = game.players[payload.playerId];
        if (!player || player.bankrupt) throw new GameRuleError('Target player is not active.');
        const delta = Math.trunc(payload.delta);
        player.accountBalance = Math.max(0, player.accountBalance + delta);
        emitEvent(game, events, {
          type: 'gm_intervention',
          actorType: 'gm',
          actorId: gmActor,
          actorName: gmActor,
          summary: `${gmActor} adjusted ${player.name}'s cash by ${delta >= 0 ? `+$${delta}` : `-$${Math.abs(delta)}`} (${note}).`,
          payload: { kind: payload.kind, playerId: player.id, delta, balance: player.accountBalance, reason: note },
        });
        break;
      }
      case 'transfer_property': {
        if (typeof payload.tileId !== 'number' || !tileState[payload.tileId]) {
          throw new GameRuleError('Valid tileId is required.');
        }
        const tile = tileState[payload.tileId];
        if (!tile.price) throw new GameRuleError('Tile is not an ownable property.');
        const existing = game.ownedProps[payload.tileId];
        if (existing && existing.houses > 0) {
          if (existing.houses === 5) game.bank.hotels += 1;
          else game.bank.houses += existing.houses;
        }
        if (!payload.toPlayerId) {
          delete game.ownedProps[payload.tileId];
          emitEvent(game, events, {
            type: 'gm_intervention',
            actorType: 'gm',
            actorId: gmActor,
            actorName: gmActor,
            summary: `${gmActor} returned ${tile.streetName} to the Bank (${note}).`,
            payload: { kind: payload.kind, tileId: tile.index, toPlayerId: null, reason: note },
          });
        } else {
          const target = game.players[payload.toPlayerId];
          if (!target || target.bankrupt) throw new GameRuleError('Target player is not active.');
          game.ownedProps[payload.tileId] = {
            id: target.id,
            color: target.color,
            houses: 0,
            mortgaged: false,
          };
          emitEvent(game, events, {
            type: 'gm_intervention',
            actorType: 'gm',
            actorId: gmActor,
            actorName: gmActor,
            summary: `${gmActor} transferred ${tile.streetName} to ${target.name} (${note}).`,
            payload: { kind: payload.kind, tileId: tile.index, toPlayerId: target.id, reason: note },
          });
        }
        break;
      }
      case 'set_jail': {
        if (!payload.playerId || typeof payload.inJail !== 'boolean') {
          throw new GameRuleError('playerId and boolean inJail are required.');
        }
        const player = game.players[payload.playerId];
        if (!player || player.bankrupt) throw new GameRuleError('Target player is not active.');
        player.isJail = payload.inJail;
        player.jailRounds = 0;
        if (payload.inJail) player.currentTile = 10;
        emitEvent(game, events, {
          type: 'gm_intervention',
          actorType: 'gm',
          actorId: gmActor,
          actorName: gmActor,
          summary: `${gmActor} ${payload.inJail ? 'sent' : 'released'} ${player.name} ${payload.inJail ? 'to' : 'from'} Jail (${note}).`,
          payload: { kind: payload.kind, playerId: player.id, inJail: payload.inJail, reason: note },
        });
        break;
      }
      default:
        throw new GameRuleError('Unsupported intervention kind.');
    }

    // If force_advance left the game in an inconsistent state, verify current player.
    if (game.status === 'running' && (!game.currentPlayerId || game.players[game.currentPlayerId]?.bankrupt)) {
      advanceToNextPlayer(game, events);
    }

    this.audit(gameId, gmActor, `intervene:${payload.kind}`, payload as unknown as Record<string, unknown>);
    this.persistAndNotify(game, events);
    return game;
  }

  private tickTimers(): void {
    for (const game of this.games.values()) {
      if (game.status !== 'running') continue;
      try {
        const events = handleExpiredTimer(game);
        if (events.length > 0) {
          this.persistAndNotify(game, events);
        }
      } catch (err) {
        console.error(`[timer] error ticking game ${game.gameId}:`, err);
      }
    }
  }
}
