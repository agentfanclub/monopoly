import crypto from 'crypto';
import {
  tileState,
  chanceCards,
  chestCards,
  RAILROAD_TILES,
  UTILITY_TILES,
  type AgentActionPayload,
  type AgentPerspective,
  type ChatMessage,
  type DiceValue,
  type GameCard,
  type GameConfig,
  type GameEventRecord,
  type GameState,
  type LegalAction,
  type Player,
  type TokenPiece,
} from '@monopoly/shared';
import { movePlayer, movePlayerToTile, rollDice } from './dice';
import {
  buildHouse,
  computeNetWorth,
  getBuildableTileIds,
  getMortgageableTileIds,
  getSellableHouseTileIds,
  getUnmortgageableTileIds,
  mortgageProperty,
  mortgageTransferFee,
  railroadRent,
  sellHouse,
  streetRent,
  unmortgageProperty,
  utilityRent,
} from './property';
import {
  finalizeAuction,
  passAuction,
  placeBid,
  startAuction,
} from './auction';
import {
  acceptTrade,
  cancelTrade,
  expireTradesForPlayer,
  proposeTrade,
  rejectTrade,
} from './trading';
import { nowIso, sanitizeName, sanitizeText, shuffle } from './text';

export class GameRuleError extends Error {
  statusCode: number;

  constructor(message: string, statusCode = 400) {
    super(message);
    this.name = 'GameRuleError';
    this.statusCode = statusCode;
  }
}

export const SEAT_PALETTE: ReadonlyArray<{ color: string; piece: TokenPiece }> = [
  { color: '#B3261E', piece: 'hat' },
  { color: '#1A5E9A', piece: 'car' },
  { color: '#1E6B43', piece: 'dog' },
  { color: '#B56E0A', piece: 'ship' },
  { color: '#6A2C70', piece: 'boot' },
  { color: '#0E7478', piece: 'thimble' },
  { color: '#9E3B1C', piece: 'barrow' },
  { color: '#2F3A4A', piece: 'iron' },
];

export const DEFAULT_GAME_CONFIG: GameConfig = {
  maxPlayers: 8,
  startingCash: 1500,
  turnTimeoutSeconds: 60,
  auctionTimeoutSeconds: 30,
  timeoutPolicy: 'auto_act',
  requireApproval: false,
  maxTurns: null,
};

export const createFreshGameState = (
  gameId: string,
  name: string,
  partialConfig: Partial<GameConfig> = {},
  rng: () => number = Math.random,
): GameState => {
  const ts = nowIso();
  const config: GameConfig = {
    ...DEFAULT_GAME_CONFIG,
    ...partialConfig,
    maxPlayers: Math.max(2, Math.min(8, Math.floor(partialConfig.maxPlayers ?? DEFAULT_GAME_CONFIG.maxPlayers))),
    startingCash: Math.max(200, Math.min(10000, Math.floor(partialConfig.startingCash ?? DEFAULT_GAME_CONFIG.startingCash))),
    turnTimeoutSeconds: Math.max(5, Math.min(600, Math.floor(partialConfig.turnTimeoutSeconds ?? DEFAULT_GAME_CONFIG.turnTimeoutSeconds))),
    auctionTimeoutSeconds: Math.max(5, Math.min(300, Math.floor(partialConfig.auctionTimeoutSeconds ?? DEFAULT_GAME_CONFIG.auctionTimeoutSeconds))),
    maxTurns: typeof partialConfig.maxTurns === 'number' && partialConfig.maxTurns > 0
      ? Math.min(10000, Math.floor(partialConfig.maxTurns))
      : null,
  };
  return {
    gameId,
    name: sanitizeName(name) || `Table ${gameId}`,
    status: 'lobby',
    phase: 'waiting',
    seq: 0,
    turnNumber: 0,
    roundNumber: 0,
    config,
    playerOrder: [],
    players: {},
    pendingAgents: [],
    currentPlayerId: null,
    hasRolled: false,
    consecutiveDoubles: 0,
    lastDice: { dice1: 0, dice2: 0 },
    ownedProps: {},
    bank: { houses: 32, hotels: 12 },
    chanceOrder: shuffle(chanceCards.map((c) => c.id), rng),
    chestOrder: shuffle(chestCards.map((c) => c.id), rng),
    auction: null,
    auctionQueue: [],
    pendingDebt: null,
    trades: [],
    chat: [],
    recentEvents: [],
    winnerId: null,
    winnerName: null,
    turnStartedAt: null,
    turnDeadlineAt: null,
    pausedAt: null,
    pauseReason: null,
    createdAt: ts,
    updatedAt: ts,
  };
};

export const emitEvent = (
  state: GameState,
  events: GameEventRecord[],
  input: {
    type: string;
    actorType: 'agent' | 'gm' | 'system';
    actorId: string;
    actorName: string;
    summary: string;
    payload?: Record<string, unknown>;
  },
): GameEventRecord => {
  state.seq += 1;
  const ts = nowIso();
  state.updatedAt = ts;
  const record: GameEventRecord = {
    seq: state.seq,
    type: input.type,
    actorType: input.actorType,
    actorId: input.actorId,
    actorName: input.actorName,
    summary: input.summary,
    payload: input.payload ?? {},
    createdAt: ts,
  };
  events.push(record);
  state.recentEvents.push(record);
  if (state.recentEvents.length > 200) {
    state.recentEvents.splice(0, state.recentEvents.length - 200);
  }
  return record;
};

export const activePlayers = (state: GameState): Player[] => (
  state.playerOrder
    .map((id) => state.players[id])
    .filter((p): p is Player => Boolean(p && !p.bankrupt))
);

export const resetTurnDeadline = (state: GameState): void => {
  if (state.status !== 'running') {
    state.turnDeadlineAt = null;
    return;
  }
  const now = Date.now();
  state.turnStartedAt = new Date(now).toISOString();
  state.turnDeadlineAt = new Date(now + state.config.turnTimeoutSeconds * 1000).toISOString();
};

export const allocateSeat = (state: GameState): { color: string; piece: TokenPiece } => {
  const usedColors = new Set(Object.values(state.players).map((p) => p.color));
  for (const seat of SEAT_PALETTE) {
    if (!usedColors.has(seat.color)) return seat;
  }
  return SEAT_PALETTE[state.playerOrder.length % SEAT_PALETTE.length];
};

export const seatAgentInGame = (
  state: GameState,
  events: GameEventRecord[],
  input: { playerId: string; name: string; model?: string; strategyNote?: string },
): Player => {
  if (state.status !== 'lobby') {
    throw new GameRuleError('Cannot join after the game has started.', 409);
  }
  if (state.playerOrder.length >= state.config.maxPlayers) {
    throw new GameRuleError(`Game is full (${state.config.maxPlayers} players max).`, 409);
  }
  const cleanName = sanitizeName(input.name);
  if (!cleanName) {
    throw new GameRuleError('Agent name is required.');
  }
  const duplicate = Object.values(state.players).some(
    (p) => p.name.toLowerCase() === cleanName.toLowerCase(),
  );
  const finalName = duplicate ? `${cleanName} ${state.playerOrder.length + 1}` : cleanName;
  const seat = allocateSeat(state);

  const player: Player = {
    id: input.playerId,
    name: finalName,
    model: input.model ? sanitizeText(input.model, 80) : undefined,
    strategyNote: input.strategyNote ? sanitizeText(input.strategyNote, 160) : undefined,
    currentTile: 0,
    color: seat.color,
    piece: seat.piece,
    accountBalance: state.config.startingCash,
    isJail: false,
    jailRounds: 0,
    getOutOfJailCards: 0,
    bankrupt: false,
    joinedAt: nowIso(),
    turnsTaken: 0,
    timeouts: 0,
  };

  state.players[player.id] = player;
  state.playerOrder.push(player.id);
  emitEvent(state, events, {
    type: 'player_joined',
    actorType: 'agent',
    actorId: player.id,
    actorName: player.name,
    summary: `${player.name} joined the table (${seat.piece}).`,
    payload: { playerId: player.id, piece: seat.piece, color: seat.color, model: player.model ?? null },
  });
  return player;
};

export const startGame = (
  state: GameState,
  events: GameEventRecord[],
  actorType: 'gm' | 'system',
  actorId: string,
  actorName: string,
  rng: () => number = Math.random,
): void => {
  if (state.status !== 'lobby') {
    throw new GameRuleError(`Game is already ${state.status}.`, 409);
  }
  if (state.playerOrder.length < 2) {
    throw new GameRuleError('Need at least 2 seated agents to start a game.', 409);
  }
  state.playerOrder = shuffle(state.playerOrder, rng);
  state.status = 'running';
  state.phase = 'pre_roll';
  state.turnNumber = 1;
  state.roundNumber = 1;
  state.currentPlayerId = state.playerOrder[0];
  state.hasRolled = false;
  state.consecutiveDoubles = 0;
  state.pendingAgents = [];
  resetTurnDeadline(state);

  const first = state.players[state.currentPlayerId];
  emitEvent(state, events, {
    type: 'game_started',
    actorType,
    actorId,
    actorName,
    summary: `Game started with ${state.playerOrder.length} agents. ${first.name} rolls first.`,
    payload: { playerOrder: state.playerOrder, firstPlayerId: state.currentPlayerId },
  });
};

const drawCard = (state: GameState, deck: 'chance' | 'chest', rng: () => number = Math.random): GameCard => {
  const sourceDeck = deck === 'chance' ? chanceCards : chestCards;
  const order = deck === 'chance' ? state.chanceOrder : state.chestOrder;
  if (order.length === 0) {
    const fresh = shuffle(sourceDeck.map((c) => c.id), rng);
    order.push(...fresh);
  }
  const id = order.shift()!;
  const card = sourceDeck.find((c) => c.id === id) ?? sourceDeck[0];
  if (!card.getOutOfJailFree) {
    order.push(card.id);
  }
  return card;
};

const finishLandingOrAdvance = (state: GameState): void => {
  if (state.status === 'finished' || state.phase === 'finished') return;
  if (state.phase === 'auction' || state.phase === 'debt_resolution' || state.phase === 'awaiting_buy') return;

  const current = state.currentPlayerId ? state.players[state.currentPlayerId] : null;
  if (!current || current.bankrupt) {
    return;
  }

  if (state.consecutiveDoubles > 0 && !current.isJail) {
    state.phase = 'pre_roll';
    state.hasRolled = false;
    resetTurnDeadline(state);
  } else {
    state.phase = 'post_roll';
    state.hasRolled = true;
    resetTurnDeadline(state);
  }
};

const checkWinCondition = (state: GameState, events: GameEventRecord[]): boolean => {
  if (state.status === 'finished') return true;
  const alive = activePlayers(state);
  if (alive.length === 1 && state.playerOrder.length >= 2) {
    const winner = alive[0];
    state.status = 'finished';
    state.phase = 'finished';
    state.winnerId = winner.id;
    state.winnerName = winner.name;
    state.turnDeadlineAt = null;
    state.auction = null;
    state.pendingDebt = null;
    emitEvent(state, events, {
      type: 'game_finished',
      actorType: 'system',
      actorId: 'bank',
      actorName: 'Bank',
      summary: `${winner.name} wins the game with $${winner.accountBalance} cash and $${computeNetWorth(state, winner.id)} net worth.`,
      payload: { winnerId: winner.id, winnerName: winner.name, netWorth: computeNetWorth(state, winner.id) },
    });
    return true;
  }
  if (alive.length === 0) {
    state.status = 'finished';
    state.phase = 'finished';
    state.turnDeadlineAt = null;
    return true;
  }
  return false;
};

const checkTurnLimit = (state: GameState, events: GameEventRecord[]): boolean => {
  if (!state.config.maxTurns || state.turnNumber < state.config.maxTurns) return false;
  const alive = activePlayers(state);
  if (alive.length === 0) return false;
  alive.sort((a, b) => computeNetWorth(state, b.id) - computeNetWorth(state, a.id));
  const winner = alive[0];
  state.status = 'finished';
  state.phase = 'finished';
  state.winnerId = winner.id;
  state.winnerName = winner.name;
  state.turnDeadlineAt = null;
  emitEvent(state, events, {
    type: 'game_finished',
    actorType: 'system',
    actorId: 'bank',
    actorName: 'Bank',
    summary: `Turn cap (${state.config.maxTurns}) reached. ${winner.name} wins on net worth ($${computeNetWorth(state, winner.id)}).`,
    payload: { winnerId: winner.id, winnerName: winner.name, reason: 'max_turns' },
  });
  return true;
};

export const advanceToNextPlayer = (state: GameState, events: GameEventRecord[]): void => {
  if (checkWinCondition(state, events)) return;
  if (checkTurnLimit(state, events)) return;

  const currentId = state.currentPlayerId;
  const currentIdx = currentId ? state.playerOrder.indexOf(currentId) : -1;
  let nextId: string | null = null;
  let wrapped = false;

  for (let offset = 1; offset <= state.playerOrder.length; offset += 1) {
    const idx = (currentIdx + offset) % state.playerOrder.length;
    if (currentIdx >= 0 && idx <= currentIdx) wrapped = true;
    const candidate = state.playerOrder[idx];
    if (state.players[candidate] && !state.players[candidate].bankrupt) {
      nextId = candidate;
      break;
    }
  }

  if (!nextId) {
    checkWinCondition(state, events);
    return;
  }

  state.currentPlayerId = nextId;
  state.turnNumber += 1;
  if (wrapped) state.roundNumber += 1;
  state.phase = 'pre_roll';
  state.hasRolled = false;
  state.consecutiveDoubles = 0;
  resetTurnDeadline(state);

  const nextPlayer = state.players[nextId];
  emitEvent(state, events, {
    type: 'turn_started',
    actorType: 'system',
    actorId: 'bank',
    actorName: 'Bank',
    summary: `Turn ${state.turnNumber}: ${nextPlayer.name} is up.`,
    payload: { turnNumber: state.turnNumber, roundNumber: state.roundNumber, playerId: nextId },
  });
};

const distributeToPayees = (state: GameState, payees: string[], amount: number): void => {
  const share = Math.floor(amount / payees.length);
  for (const id of payees) {
    const p = state.players[id];
    if (p && !p.bankrupt) p.accountBalance += share;
  }
};

const chargePlayer = (
  state: GameState,
  events: GameEventRecord[],
  debtorId: string,
  creditorId: string | null,
  amount: number,
  reason: string,
  extra: { payees?: string[]; resumeMove?: number } = {},
): boolean => {
  if (amount <= 0) return true;
  const debtor = state.players[debtorId];
  if (!debtor || debtor.bankrupt) return true;
  const creditor = creditorId ? state.players[creditorId] : null;

  if (debtor.accountBalance >= amount) {
    debtor.accountBalance -= amount;
    if (extra.payees && extra.payees.length > 0) {
      distributeToPayees(state, extra.payees, amount);
    } else if (creditor && !creditor.bankrupt) {
      creditor.accountBalance += amount;
    }
    emitEvent(state, events, {
      type: 'payment',
      actorType: 'agent',
      actorId: debtor.id,
      actorName: debtor.name,
      summary: `${debtor.name} paid $${amount} to ${creditor ? creditor.name : 'the Bank'} (${reason}).`,
      payload: { debtorId, creditorId, amount, reason },
    });
    return true;
  }

  state.pendingDebt = { debtorId, creditorId, amount, reason };
  if (extra.payees && extra.payees.length > 0) state.pendingDebt.payees = [...extra.payees];
  if (typeof extra.resumeMove === 'number') state.pendingDebt.resumeMove = extra.resumeMove;
  state.phase = 'debt_resolution';
  resetTurnDeadline(state);
  emitEvent(state, events, {
    type: 'debt_incurred',
    actorType: 'system',
    actorId: 'bank',
    actorName: 'Bank',
    summary: `${debtor.name} owes $${amount} to ${creditor ? creditor.name : 'the Bank'} (${reason}) and must raise funds or declare bankruptcy.`,
    payload: { debtorId, creditorId, amount, reason, cash: debtor.accountBalance },
  });
  return false;
};

const resolveLanding = (
  state: GameState,
  events: GameEventRecord[],
  playerId: string,
  diceTotal: number,
  options: { rentMultiplierOverride?: number; depth?: number; rng?: () => number } = {},
): void => {
  const depth = options.depth ?? 0;
  if (depth > 4) {
    finishLandingOrAdvance(state);
    return;
  }
  const player = state.players[playerId];
  if (!player || player.bankrupt) return;

  const tile = tileState[player.currentTile];
  if (!tile) {
    finishLandingOrAdvance(state);
    return;
  }

  switch (tile.tileType) {
    case 'start':
    case 'parking':
    case 'jail': {
      finishLandingOrAdvance(state);
      return;
    }
    case 'gojail': {
      player.currentTile = 10;
      player.isJail = true;
      player.jailRounds = 0;
      state.consecutiveDoubles = 0;
      emitEvent(state, events, {
        type: 'sent_to_jail',
        actorType: 'system',
        actorId: 'bank',
        actorName: 'Bank',
        summary: `${player.name} landed on Go To Jail and moved to Jail.`,
        payload: { playerId, reason: 'go_to_jail_tile' },
      });
      state.phase = 'post_roll';
      state.hasRolled = true;
      resetTurnDeadline(state);
      return;
    }
    case 'expense': {
      const tax = tile.rent ?? 0;
      const paid = chargePlayer(state, events, playerId, null, tax, tile.streetName);
      if (paid) finishLandingOrAdvance(state);
      return;
    }
    case 'normal':
    case 'railroad':
    case 'company': {
      const owned = state.ownedProps[tile.index];
      if (!owned) {
        state.phase = 'awaiting_buy';
        resetTurnDeadline(state);
        emitEvent(state, events, {
          type: 'property_offered',
          actorType: 'system',
          actorId: 'bank',
          actorName: 'Bank',
          summary: `${player.name} landed on unowned ${tile.streetName} ($${tile.price}).`,
          payload: { playerId, tileId: tile.index, price: tile.price },
        });
        return;
      }
      if (owned.id === playerId) {
        finishLandingOrAdvance(state);
        return;
      }
      if (owned.mortgaged) {
        emitEvent(state, events, {
          type: 'mortgaged_landing',
          actorType: 'system',
          actorId: 'bank',
          actorName: 'Bank',
          summary: `${player.name} landed on mortgaged ${tile.streetName}. No rent due.`,
          payload: { playerId, tileId: tile.index, ownerId: owned.id },
        });
        finishLandingOrAdvance(state);
        return;
      }

      let rent: number;
      if (tile.tileType === 'normal') {
        rent = streetRent(state, tile.index);
      } else if (tile.tileType === 'railroad') {
        rent = railroadRent(state, tile.index, options.rentMultiplierOverride ?? 1);
      } else {
        rent = utilityRent(state, tile.index, Math.max(2, diceTotal), options.rentMultiplierOverride);
      }

      const paid = chargePlayer(state, events, playerId, owned.id, rent, `rent on ${tile.streetName}`);
      if (paid) finishLandingOrAdvance(state);
      return;
    }
    case 'chance':
    case 'chest': {
      const card = drawCard(state, tile.tileType, options.rng);
      emitEvent(state, events, {
        type: 'card_drawn',
        actorType: 'agent',
        actorId: player.id,
        actorName: player.name,
        summary: `${player.name} drew ${tile.tileType === 'chance' ? 'Chance' : 'Community Chest'}: ${card.message}`,
        payload: { playerId, deck: tile.tileType, cardId: card.id, message: card.message },
      });
      applyCardEffect(state, events, playerId, card, diceTotal, depth + 1, options.rng);
      return;
    }
  }
};

const applyCardEffect = (
  state: GameState,
  events: GameEventRecord[],
  playerId: string,
  card: GameCard,
  diceTotal: number,
  depth: number,
  rng?: () => number,
): void => {
  const player = state.players[playerId];
  if (!player || player.bankrupt) return;

  if (card.reward) {
    player.accountBalance += card.reward;
  }

  if (card.getOutOfJailFree) {
    player.getOutOfJailCards += 1;
  }

  if (card.collectFromEachPlayer) {
    for (const other of activePlayers(state)) {
      if (other.id === playerId) continue;
      const transfer = Math.min(card.collectFromEachPlayer, Math.max(0, other.accountBalance));
      other.accountBalance -= transfer;
      player.accountBalance += transfer;
    }
  }

  if (card.payEachPlayer) {
    const others = activePlayers(state).filter((p) => p.id !== playerId);
    const total = card.payEachPlayer * others.length;
    if (player.accountBalance >= total) {
      player.accountBalance -= total;
      for (const other of others) {
        other.accountBalance += card.payEachPlayer;
      }
    } else {
      // Not enough cash: the debtor must raise funds; once paid, every other player gets their share.
      chargePlayer(state, events, playerId, null, total, card.message, { payees: others.map((p) => p.id) });
      return;
    }
  }

  if (card.repairsPerHouse || card.repairsPerHotel) {
    let houses = 0;
    let hotels = 0;
    for (const owned of Object.values(state.ownedProps)) {
      if (owned.id !== playerId) continue;
      if (owned.houses === 5) hotels += 1;
      else houses += owned.houses;
    }
    const total = houses * (card.repairsPerHouse ?? 0) + hotels * (card.repairsPerHotel ?? 0);
    if (total > 0) {
      const paid = chargePlayer(state, events, playerId, null, total, `repairs (${houses} houses, ${hotels} hotels)`);
      if (!paid) return;
    }
  }

  if (card.penalty) {
    const paid = chargePlayer(state, events, playerId, null, card.penalty, card.message);
    if (!paid) return;
  }

  if (card.goToJail) {
    player.currentTile = 10;
    player.isJail = true;
    player.jailRounds = 0;
    state.consecutiveDoubles = 0;
    state.phase = 'post_roll';
    state.hasRolled = true;
    resetTurnDeadline(state);
    return;
  }

  if (typeof card.moveToTile === 'number') {
    const res = movePlayerToTile(state, playerId, card.moveToTile, true);
    if (res.passedGo) {
      emitEvent(state, events, {
        type: 'passed_go',
        actorType: 'agent',
        actorId: player.id,
        actorName: player.name,
        summary: `${player.name} passed GO and collected $200.`,
        payload: { playerId, tileId: res.to },
      });
    }
    resolveLanding(state, events, playerId, diceTotal, { depth, rng });
    return;
  }

  if (typeof card.moveBy === 'number') {
    movePlayer(state, playerId, card.moveBy);
    resolveLanding(state, events, playerId, diceTotal, { depth, rng });
    return;
  }

  if (card.nearestType) {
    const targets = card.nearestType === 'railroad' ? RAILROAD_TILES : UTILITY_TILES;
    const ahead = targets.find((idx) => idx > player.currentTile);
    const target = ahead ?? targets[0];
    const res = movePlayerToTile(state, playerId, target, true);
    if (res.passedGo) {
      emitEvent(state, events, {
        type: 'passed_go',
        actorType: 'agent',
        actorId: player.id,
        actorName: player.name,
        summary: `${player.name} passed GO and collected $200.`,
        payload: { playerId, tileId: res.to },
      });
    }
    // Classic rule: for the "nearest Utility" card the player throws the dice again to set the rent.
    let rentDiceTotal = diceTotal;
    const targetOwner = state.ownedProps[target];
    if (card.nearestType === 'company' && targetOwner && targetOwner.id !== playerId && !targetOwner.mortgaged) {
      const reroll = rollDice(rng);
      rentDiceTotal = reroll.dice1 + reroll.dice2;
      emitEvent(state, events, {
        type: 'utility_reroll',
        actorType: 'agent',
        actorId: player.id,
        actorName: player.name,
        summary: `${player.name} rolled ${reroll.dice1}+${reroll.dice2} to set the utility rent.`,
        payload: { playerId, dice: reroll },
      });
    }
    resolveLanding(state, events, playerId, rentDiceTotal, {
      rentMultiplierOverride: card.rentMultiplier,
      depth,
      rng,
    });
    return;
  }

  finishLandingOrAdvance(state);
};

export const liquidatePlayerBankruptcy = (
  state: GameState,
  events: GameEventRecord[],
  debtorId: string,
  creditorId: string | null,
  reason: string,
): void => {
  const debtor = state.players[debtorId];
  if (!debtor || debtor.bankrupt) return;

  // Liquidate any buildings back to the bank at half cost first.
  for (const [rawId, owned] of Object.entries(state.ownedProps)) {
    if (owned.id !== debtorId || owned.houses <= 0) continue;
    const tile = tileState[Number(rawId)];
    const houseCost = tile?.houseCost ?? 0;
    if (owned.houses === 5) {
      state.bank.hotels += 1;
      debtor.accountBalance += Math.floor((houseCost * 5) / 2);
    } else {
      state.bank.houses += owned.houses;
      debtor.accountBalance += Math.floor((houseCost * owned.houses) / 2);
    }
    owned.houses = 0;
  }

  expireTradesForPlayer(state, debtorId);

  const ownedTileIds = Object.keys(state.ownedProps)
    .map(Number)
    .filter((id) => state.ownedProps[id]?.id === debtorId);

  const creditor = creditorId && state.players[creditorId] && !state.players[creditorId].bankrupt
    ? state.players[creditorId]
    : null;

  if (creditor) {
    const remainingCash = Math.max(0, debtor.accountBalance);
    creditor.accountBalance += remainingCash;
    creditor.getOutOfJailCards += debtor.getOutOfJailCards;
    let mortgageFees = 0;
    for (const tileId of ownedTileIds) {
      const prop = state.ownedProps[tileId];
      prop.id = creditor.id;
      prop.color = creditor.color;
      if (prop.mortgaged) {
        mortgageFees += mortgageTransferFee(tileId);
      }
    }
    if (mortgageFees > 0) {
      creditor.accountBalance = Math.max(0, creditor.accountBalance - mortgageFees);
    }
  } else {
    for (const tileId of ownedTileIds) {
      delete state.ownedProps[tileId];
      state.auctionQueue.push(tileId);
    }
  }

  debtor.accountBalance = 0;
  debtor.getOutOfJailCards = 0;
  debtor.bankrupt = true;
  debtor.bankruptReason = reason;
  debtor.bankruptAtTurn = state.turnNumber;
  state.pendingDebt = null;

  emitEvent(state, events, {
    type: 'player_bankrupt',
    actorType: 'agent',
    actorId: debtor.id,
    actorName: debtor.name,
    summary: creditor
      ? `${debtor.name} went bankrupt to ${creditor.name} (${reason}). Assets transferred.`
      : `${debtor.name} went bankrupt to the Bank (${reason}). ${ownedTileIds.length} properties queued for auction.`,
    payload: {
      debtorId,
      creditorId: creditor?.id ?? null,
      reason,
      propertyCount: ownedTileIds.length,
    },
  });

  if (checkWinCondition(state, events)) return;

  if (state.auctionQueue.length > 0 && !state.auction) {
    const nextTile = state.auctionQueue.shift()!;
    const auction = startAuction(state, nextTile, 'bankruptcy_liquidation', debtorId);
    emitEvent(state, events, {
      type: 'auction_started',
      actorType: 'system',
      actorId: 'bank',
      actorName: 'Bank',
      summary: `Bankruptcy auction started for ${auction.tileName}.`,
      payload: { tileId: nextTile, source: 'bankruptcy_liquidation' },
    });
    if (!auction.currentBidderId) {
      completeAuctionAndResume(state, events);
    }
    return;
  }

  if (state.currentPlayerId === debtorId) {
    advanceToNextPlayer(state, events);
  } else {
    finishLandingOrAdvance(state);
  }
};

const completeAuctionAndResume = (state: GameState, events: GameEventRecord[]): void => {
  const result = finalizeAuction(state);
  emitEvent(state, events, {
    type: 'auction_ended',
    actorType: 'system',
    actorId: 'bank',
    actorName: 'Bank',
    summary: result.summary,
    payload: {
      tileId: result.tileId,
      winnerId: result.winnerId,
      amount: result.amount,
    },
  });

  if (state.auctionQueue.length > 0) {
    const nextTile = state.auctionQueue.shift()!;
    const nextAuction = startAuction(state, nextTile, 'bankruptcy_liquidation', state.currentPlayerId);
    emitEvent(state, events, {
      type: 'auction_started',
      actorType: 'system',
      actorId: 'bank',
      actorName: 'Bank',
      summary: `Bankruptcy auction started for ${nextAuction.tileName}.`,
      payload: { tileId: nextTile, source: 'bankruptcy_liquidation' },
    });
    if (!nextAuction.currentBidderId) {
      completeAuctionAndResume(state, events);
    }
    return;
  }

  const current = state.currentPlayerId ? state.players[state.currentPlayerId] : null;
  if (!current || current.bankrupt) {
    advanceToNextPlayer(state, events);
  } else {
    state.phase = 'post_roll';
    finishLandingOrAdvance(state);
  }
};

export const getLegalActions = (state: GameState, playerId: string): LegalAction[] => {
  const player = state.players[playerId];
  if (!player || player.bankrupt || state.status !== 'running') return [];

  const actions: LegalAction[] = [];
  const isCurrent = state.currentPlayerId === playerId;

  // Incoming pending trades can be answered at any running phase except while actively bidding in an auction.
  if (state.phase !== 'auction') {
    const incoming = state.trades.filter((t) => t.status === 'pending' && t.toPlayerId === playerId);
    if (incoming.length > 0) {
      const ids = incoming.map((t) => t.id);
      actions.push({
        type: 'accept_trade',
        description: 'Accept an incoming trade offer.',
        validTradeIds: ids,
      });
      actions.push({
        type: 'reject_trade',
        description: 'Reject an incoming trade offer.',
        validTradeIds: ids,
      });
    }
    const outgoing = state.trades.filter((t) => t.status === 'pending' && t.fromPlayerId === playerId);
    if (outgoing.length > 0) {
      actions.push({
        type: 'cancel_trade',
        description: 'Cancel one of your pending outgoing trade offers.',
        validTradeIds: outgoing.map((t) => t.id),
      });
    }
  }

  if (state.phase === 'auction' && state.auction) {
    if (state.auction.currentBidderId === playerId) {
      const minBid = state.auction.highestBid + 1;
      if (player.accountBalance >= minBid) {
        actions.push({
          type: 'bid',
          description: `Place a bid on ${state.auction.tileName} (minimum $${minBid}, max $${player.accountBalance}).`,
          minBid,
          maxBid: player.accountBalance,
        });
      }
      actions.push({
        type: 'pass_auction',
        description: `Pass and drop out of the auction for ${state.auction.tileName}.`,
      });
    }
    return actions;
  }

  if (state.phase === 'debt_resolution' && state.pendingDebt) {
    if (state.pendingDebt.debtorId === playerId) {
      if (player.accountBalance >= state.pendingDebt.amount) {
        actions.push({
          type: 'pay_debt',
          description: `Pay owed $${state.pendingDebt.amount} (${state.pendingDebt.reason}).`,
        });
      }
      const sellable = getSellableHouseTileIds(state, playerId);
      if (sellable.length > 0) {
        actions.push({
          type: 'sell_house',
          description: 'Sell a house or hotel to raise cash.',
          validTileIds: sellable,
        });
      }
      const mortgageable = getMortgageableTileIds(state, playerId);
      if (mortgageable.length > 0) {
        actions.push({
          type: 'mortgage',
          description: 'Mortgage an unimproved property to raise cash.',
          validTileIds: mortgageable,
        });
      }
      actions.push({
        type: 'propose_trade',
        description: 'Propose a trade with another player to raise cash.',
      });
      actions.push({
        type: 'declare_bankruptcy',
        description: 'Declare bankruptcy and forfeit remaining assets.',
      });
    }
    return actions;
  }

  if (state.phase === 'awaiting_buy' && isCurrent) {
    const tile = tileState[player.currentTile];
    if (tile && tile.price && player.accountBalance >= tile.price) {
      actions.push({
        type: 'buy_property',
        description: `Buy ${tile.streetName} for $${tile.price}.`,
        validTileIds: [tile.index],
      });
    }
    actions.push({
      type: 'decline_property',
      description: `Decline ${tile?.streetName ?? 'this property'} and send it to auction.`,
    });
    return actions;
  }

  if (isCurrent && (state.phase === 'pre_roll' || state.phase === 'post_roll')) {
    if (state.phase === 'pre_roll') {
      if (player.isJail) {
        if (player.accountBalance >= 50) {
          actions.push({
            type: 'pay_jail_fine',
            description: 'Pay $50 fine to leave Jail before rolling.',
          });
        }
        if (player.getOutOfJailCards > 0) {
          actions.push({
            type: 'use_jail_card',
            description: 'Use a Get Out of Jail Free card before rolling.',
          });
        }
        actions.push({
          type: 'roll_dice',
          description: 'Roll dice to try for doubles out of Jail.',
        });
      } else {
        actions.push({
          type: 'roll_dice',
          description: 'Roll two dice and move.',
        });
      }
    }

    const buildable = getBuildableTileIds(state, playerId);
    if (buildable.length > 0) {
      actions.push({
        type: 'build_house',
        description: 'Build one house or hotel on a completed color group.',
        validTileIds: buildable,
      });
    }

    const sellable = getSellableHouseTileIds(state, playerId);
    if (sellable.length > 0) {
      actions.push({
        type: 'sell_house',
        description: 'Sell one house or hotel back to the bank at half cost.',
        validTileIds: sellable,
      });
    }

    const mortgageable = getMortgageableTileIds(state, playerId);
    if (mortgageable.length > 0) {
      actions.push({
        type: 'mortgage',
        description: 'Mortgage an unimproved property for half its price.',
        validTileIds: mortgageable,
      });
    }

    const unmortgageable = getUnmortgageableTileIds(state, playerId);
    if (unmortgageable.length > 0) {
      actions.push({
        type: 'unmortgage',
        description: 'Lift a mortgage for half price plus 10% interest.',
        validTileIds: unmortgageable,
      });
    }

    if (activePlayers(state).length >= 2) {
      actions.push({
        type: 'propose_trade',
        description: 'Propose a 1-on-1 trade of cash, properties, or Jail Free cards.',
      });
    }

    if (state.phase === 'post_roll') {
      actions.push({
        type: 'end_turn',
        description: 'End your turn and pass the dice to the next agent.',
      });
    }
  }

  return actions;
};

export const getAgentPerspective = (state: GameState, playerId: string): AgentPerspective | undefined => {
  const player = state.players[playerId];
  if (!player) return undefined;
  const legalActions = getLegalActions(state, playerId);
  const isYourTurn = state.status === 'running' && state.currentPlayerId === playerId;
  let needsYourInput = false;
  let reasonForInput: string | null = null;

  if (state.status === 'running' && !player.bankrupt) {
    if (state.phase === 'auction' && state.auction?.currentBidderId === playerId) {
      needsYourInput = true;
      reasonForInput = `Your turn to bid or pass on ${state.auction.tileName}`;
    } else if (state.phase === 'debt_resolution' && state.pendingDebt?.debtorId === playerId) {
      needsYourInput = true;
      reasonForInput = `Raise $${state.pendingDebt.amount} (${state.pendingDebt.reason}) or declare bankruptcy`;
    } else if (state.phase === 'awaiting_buy' && isYourTurn) {
      needsYourInput = true;
      reasonForInput = `Buy or decline ${tileState[player.currentTile]?.streetName ?? 'property'}`;
    } else if (isYourTurn && (state.phase === 'pre_roll' || state.phase === 'post_roll')) {
      needsYourInput = true;
      reasonForInput = state.phase === 'pre_roll' ? 'Your turn to roll' : 'Manage assets or end turn';
    } else if (state.trades.some((t) => t.status === 'pending' && t.toPlayerId === playerId)) {
      needsYourInput = true;
      reasonForInput = 'Incoming trade offer awaiting response';
    }
  }

  return {
    playerId,
    player,
    isYourTurn,
    needsYourInput,
    reasonForInput,
    legalActions,
  };
};

export const applyAgentAction = (
  state: GameState,
  playerId: string,
  action: AgentActionPayload,
  options: { diceOverride?: DiceValue; rng?: () => number } = {},
): GameEventRecord[] => {
  const events: GameEventRecord[] = [];
  if (state.status !== 'running') {
    throw new GameRuleError(`Game is currently ${state.status}, not running.`, 409);
  }
  const player = state.players[playerId];
  if (!player || player.bankrupt) {
    throw new GameRuleError('Agent is not an active player in this game.', 403);
  }

  const legal = getLegalActions(state, playerId);
  if (!legal.some((entry) => entry.type === action.type)) {
    const allowed = legal.map((entry) => entry.type).join(', ') || 'none';
    throw new GameRuleError(
      `Action "${action.type}" is not legal in phase "${state.phase}". Legal actions: ${allowed}.`,
      400,
    );
  }

  switch (action.type) {
    case 'pay_jail_fine': {
      player.accountBalance -= 50;
      player.isJail = false;
      player.jailRounds = 0;
      emitEvent(state, events, {
        type: 'jail_fine_paid',
        actorType: 'agent',
        actorId: player.id,
        actorName: player.name,
        summary: `${player.name} paid $50 to leave Jail.`,
        payload: { playerId },
      });
      return events;
    }
    case 'use_jail_card': {
      player.getOutOfJailCards -= 1;
      player.isJail = false;
      player.jailRounds = 0;
      // Return a GOOJF card to Chance deck if missing there, else Chest.
      if (!state.chanceOrder.includes('ch-gooJF')) {
        state.chanceOrder.push('ch-gooJF');
      } else if (!state.chestOrder.includes('cc-gooJF')) {
        state.chestOrder.push('cc-gooJF');
      }
      emitEvent(state, events, {
        type: 'jail_card_used',
        actorType: 'agent',
        actorId: player.id,
        actorName: player.name,
        summary: `${player.name} used a Get Out of Jail Free card.`,
        payload: { playerId },
      });
      return events;
    }
    case 'roll_dice': {
      const dice = options.diceOverride ?? rollDice(options.rng);
      const total = dice.dice1 + dice.dice2;
      const isDouble = dice.dice1 === dice.dice2;
      state.lastDice = dice;
      player.turnsTaken += 1;

      if (player.isJail) {
        if (isDouble) {
          player.isJail = false;
          player.jailRounds = 0;
          state.consecutiveDoubles = 0; // No bonus roll after escaping jail on doubles.
          const moved = movePlayer(state, playerId, total);
          emitEvent(state, events, {
            type: 'dice_rolled',
            actorType: 'agent',
            actorId: player.id,
            actorName: player.name,
            summary: `${player.name} rolled doubles (${dice.dice1}+${dice.dice2}) to escape Jail and moved to ${tileState[moved.to].streetName}.`,
            payload: { playerId, dice, escapedJail: true, from: moved.from, to: moved.to },
          });
          resolveLanding(state, events, playerId, total, { rng: options.rng });
          return events;
        }
        if (player.jailRounds >= 2) {
          player.isJail = false;
          player.jailRounds = 0;
          const paid = chargePlayer(state, events, playerId, null, 50, 'mandatory 3rd-turn Jail fine', { resumeMove: total });
          if (!paid) {
            emitEvent(state, events, {
              type: 'dice_rolled',
              actorType: 'agent',
              actorId: player.id,
              actorName: player.name,
              summary: `${player.name} rolled ${dice.dice1}+${dice.dice2} on turn 3 in Jail and must pay the $50 fine.`,
              payload: { playerId, dice, mandatoryJailFine: true },
            });
            return events;
          }
          const moved = movePlayer(state, playerId, total);
          emitEvent(state, events, {
            type: 'dice_rolled',
            actorType: 'agent',
            actorId: player.id,
            actorName: player.name,
            summary: `${player.name} paid the $50 3rd-turn Jail fine, rolled ${dice.dice1}+${dice.dice2}, and landed on ${tileState[moved.to].streetName}.`,
            payload: { playerId, dice, from: moved.from, to: moved.to },
          });
          resolveLanding(state, events, playerId, total, { rng: options.rng });
          return events;
        }

        player.jailRounds += 1;
        state.phase = 'post_roll';
        state.hasRolled = true;
        resetTurnDeadline(state);
        emitEvent(state, events, {
          type: 'dice_rolled',
          actorType: 'agent',
          actorId: player.id,
          actorName: player.name,
          summary: `${player.name} rolled ${dice.dice1}+${dice.dice2} and stays in Jail (attempt ${player.jailRounds}/3).`,
          payload: { playerId, dice, stayedInJail: true, jailRounds: player.jailRounds },
        });
        return events;
      }

      if (isDouble) {
        state.consecutiveDoubles += 1;
        if (state.consecutiveDoubles >= 3) {
          player.currentTile = 10;
          player.isJail = true;
          player.jailRounds = 0;
          state.consecutiveDoubles = 0;
          state.phase = 'post_roll';
          state.hasRolled = true;
          resetTurnDeadline(state);
          emitEvent(state, events, {
            type: 'sent_to_jail',
            actorType: 'agent',
            actorId: player.id,
            actorName: player.name,
            summary: `${player.name} rolled three consecutive doubles (${dice.dice1}+${dice.dice2}) and went straight to Jail.`,
            payload: { playerId, dice, reason: 'three_doubles' },
          });
          return events;
        }
      } else {
        state.consecutiveDoubles = 0;
      }

      const moved = movePlayer(state, playerId, total);
      emitEvent(state, events, {
        type: 'dice_rolled',
        actorType: 'agent',
        actorId: player.id,
        actorName: player.name,
        summary: `${player.name} rolled ${dice.dice1}+${dice.dice2}${isDouble ? ' (doubles)' : ''} and landed on ${tileState[moved.to].streetName}${moved.passedGo ? ' (+$200 GO)' : ''}.`,
        payload: { playerId, dice, isDouble, from: moved.from, to: moved.to, passedGo: moved.passedGo },
      });
      resolveLanding(state, events, playerId, total, { rng: options.rng });
      return events;
    }
    case 'buy_property': {
      const tile = tileState[player.currentTile];
      if (!tile || !tile.price || state.ownedProps[tile.index]) {
        throw new GameRuleError('This tile cannot be bought.');
      }
      if (player.accountBalance < tile.price) {
        throw new GameRuleError(`Insufficient cash to buy ${tile.streetName} ($${tile.price}).`);
      }
      player.accountBalance -= tile.price;
      state.ownedProps[tile.index] = {
        id: player.id,
        color: player.color,
        houses: 0,
        mortgaged: false,
      };
      emitEvent(state, events, {
        type: 'property_bought',
        actorType: 'agent',
        actorId: player.id,
        actorName: player.name,
        summary: `${player.name} bought ${tile.streetName} for $${tile.price}.`,
        payload: { playerId, tileId: tile.index, price: tile.price },
      });
      state.phase = 'post_roll';
      finishLandingOrAdvance(state);
      return events;
    }
    case 'decline_property': {
      const tile = tileState[player.currentTile];
      const auction = startAuction(state, tile.index, 'declined_purchase', playerId);
      emitEvent(state, events, {
        type: 'auction_started',
        actorType: 'agent',
        actorId: player.id,
        actorName: player.name,
        summary: `${player.name} declined ${tile.streetName}. Auction started (list $${tile.price}).`,
        payload: { tileId: tile.index, listPrice: tile.price, firstBidderId: auction.currentBidderId },
      });
      if (!auction.currentBidderId) {
        completeAuctionAndResume(state, events);
      }
      return events;
    }
    case 'bid': {
      if (typeof action.amount !== 'number') {
        throw new GameRuleError('Bid amount is required.');
      }
      const res = placeBid(state, playerId, action.amount);
      emitEvent(state, events, {
        type: 'auction_bid',
        actorType: 'agent',
        actorId: player.id,
        actorName: player.name,
        summary: res.summary,
        payload: { playerId, amount: action.amount, tileId: state.auction?.tileID },
      });
      if (res.resolved) {
        completeAuctionAndResume(state, events);
      }
      return events;
    }
    case 'pass_auction': {
      const res = passAuction(state, playerId);
      emitEvent(state, events, {
        type: 'auction_pass',
        actorType: 'agent',
        actorId: player.id,
        actorName: player.name,
        summary: res.summary,
        payload: { playerId, tileId: state.auction?.tileID },
      });
      if (res.resolved) {
        completeAuctionAndResume(state, events);
      }
      return events;
    }
    case 'build_house': {
      if (typeof action.tileId !== 'number') throw new GameRuleError('tileId is required.');
      try {
        const res = buildHouse(state, playerId, action.tileId);
        emitEvent(state, events, {
          type: 'house_built',
          actorType: 'agent',
          actorId: player.id,
          actorName: player.name,
          summary: `${player.name} built ${res.label} on ${tileState[action.tileId].streetName} for $${res.cost}.`,
          payload: { playerId, tileId: action.tileId, cost: res.cost, houses: state.ownedProps[action.tileId].houses },
        });
        return events;
      } catch (err) {
        throw new GameRuleError((err as Error).message);
      }
    }
    case 'sell_house': {
      if (typeof action.tileId !== 'number') throw new GameRuleError('tileId is required.');
      try {
        const res = sellHouse(state, playerId, action.tileId);
        emitEvent(state, events, {
          type: 'house_sold',
          actorType: 'agent',
          actorId: player.id,
          actorName: player.name,
          summary: `${player.name} sold ${res.fromHotel ? 'a hotel' : 'a house'} on ${tileState[action.tileId].streetName} for $${res.refund}.`,
          payload: { playerId, tileId: action.tileId, refund: res.refund, houses: state.ownedProps[action.tileId].houses },
        });
        return events;
      } catch (err) {
        throw new GameRuleError((err as Error).message);
      }
    }
    case 'mortgage': {
      if (typeof action.tileId !== 'number') throw new GameRuleError('tileId is required.');
      try {
        const value = mortgageProperty(state, playerId, action.tileId);
        emitEvent(state, events, {
          type: 'property_mortgaged',
          actorType: 'agent',
          actorId: player.id,
          actorName: player.name,
          summary: `${player.name} mortgaged ${tileState[action.tileId].streetName} for $${value}.`,
          payload: { playerId, tileId: action.tileId, value },
        });
        return events;
      } catch (err) {
        throw new GameRuleError((err as Error).message);
      }
    }
    case 'unmortgage': {
      if (typeof action.tileId !== 'number') throw new GameRuleError('tileId is required.');
      try {
        const cost = unmortgageProperty(state, playerId, action.tileId);
        emitEvent(state, events, {
          type: 'property_unmortgaged',
          actorType: 'agent',
          actorId: player.id,
          actorName: player.name,
          summary: `${player.name} unmortgaged ${tileState[action.tileId].streetName} for $${cost}.`,
          payload: { playerId, tileId: action.tileId, cost },
        });
        return events;
      } catch (err) {
        throw new GameRuleError((err as Error).message);
      }
    }
    case 'propose_trade': {
      if (!action.toPlayerId) throw new GameRuleError('toPlayerId is required.');
      try {
        const trade = proposeTrade(state, playerId, {
          toPlayerId: action.toPlayerId,
          offerCash: action.offerCash,
          offerProperties: action.offerProperties,
          offerJailCards: action.offerJailCards,
          requestCash: action.requestCash,
          requestProperties: action.requestProperties,
          requestJailCards: action.requestJailCards,
          note: action.note,
        });
        const target = state.players[trade.toPlayerId];
        emitEvent(state, events, {
          type: 'trade_proposed',
          actorType: 'agent',
          actorId: player.id,
          actorName: player.name,
          summary: `${player.name} proposed trade ${trade.id} to ${target.name}${trade.note ? `: "${trade.note}"` : '.'}`,
          payload: { trade },
        });
        return events;
      } catch (err) {
        throw new GameRuleError((err as Error).message);
      }
    }
    case 'accept_trade': {
      if (!action.tradeId) throw new GameRuleError('tradeId is required.');
      try {
        const res = acceptTrade(state, playerId, action.tradeId);
        emitEvent(state, events, {
          type: 'trade_accepted',
          actorType: 'agent',
          actorId: player.id,
          actorName: player.name,
          summary: res.summary,
          payload: { tradeId: res.trade.id, trade: res.trade },
        });
        return events;
      } catch (err) {
        throw new GameRuleError((err as Error).message);
      }
    }
    case 'reject_trade': {
      if (!action.tradeId) throw new GameRuleError('tradeId is required.');
      try {
        const trade = rejectTrade(state, playerId, action.tradeId);
        const proposer = state.players[trade.fromPlayerId];
        emitEvent(state, events, {
          type: 'trade_rejected',
          actorType: 'agent',
          actorId: player.id,
          actorName: player.name,
          summary: `${player.name} rejected trade ${trade.id} from ${proposer?.name ?? trade.fromPlayerId}.`,
          payload: { tradeId: trade.id },
        });
        return events;
      } catch (err) {
        throw new GameRuleError((err as Error).message);
      }
    }
    case 'cancel_trade': {
      if (!action.tradeId) throw new GameRuleError('tradeId is required.');
      try {
        const trade = cancelTrade(state, playerId, action.tradeId);
        emitEvent(state, events, {
          type: 'trade_cancelled',
          actorType: 'agent',
          actorId: player.id,
          actorName: player.name,
          summary: `${player.name} cancelled trade ${trade.id}.`,
          payload: { tradeId: trade.id },
        });
        return events;
      } catch (err) {
        throw new GameRuleError((err as Error).message);
      }
    }
    case 'pay_debt': {
      const debt = state.pendingDebt;
      if (!debt || debt.debtorId !== playerId) throw new GameRuleError('No pending debt to pay.');
      if (player.accountBalance < debt.amount) {
        throw new GameRuleError(`Need $${debt.amount} to clear debt (currently $${player.accountBalance}).`);
      }
      player.accountBalance -= debt.amount;
      const creditor = debt.creditorId ? state.players[debt.creditorId] : null;
      if (debt.payees && debt.payees.length > 0) {
        distributeToPayees(state, debt.payees, debt.amount);
      } else if (creditor && !creditor.bankrupt) {
        creditor.accountBalance += debt.amount;
      }
      state.pendingDebt = null;
      emitEvent(state, events, {
        type: 'debt_paid',
        actorType: 'agent',
        actorId: player.id,
        actorName: player.name,
        summary: `${player.name} raised funds and paid $${debt.amount} to ${debt.payees?.length ? 'the other players' : creditor ? creditor.name : 'the Bank'}.`,
        payload: { debtorId: player.id, creditorId: debt.creditorId, amount: debt.amount, payees: debt.payees ?? null },
      });
      state.phase = 'post_roll';
      if (typeof debt.resumeMove === 'number' && debt.resumeMove > 0) {
        // Mandatory Jail fine was paid; now finish the move rolled on the 3rd attempt.
        const moved = movePlayer(state, playerId, debt.resumeMove);
        emitEvent(state, events, {
          type: 'player_moved',
          actorType: 'agent',
          actorId: player.id,
          actorName: player.name,
          summary: `${player.name} left Jail and moved to ${tileState[moved.to].streetName}${moved.passedGo ? ' (+$200 GO)' : ''}.`,
          payload: { playerId, from: moved.from, to: moved.to, passedGo: moved.passedGo },
        });
        resolveLanding(state, events, playerId, debt.resumeMove, { rng: options.rng });
        return events;
      }
      finishLandingOrAdvance(state);
      return events;
    }
    case 'declare_bankruptcy': {
      const debt = state.pendingDebt;
      if (!debt || debt.debtorId !== playerId) throw new GameRuleError('No pending debt requiring bankruptcy.');
      liquidatePlayerBankruptcy(state, events, playerId, debt.creditorId, debt.reason);
      return events;
    }
    case 'end_turn': {
      emitEvent(state, events, {
        type: 'turn_ended',
        actorType: 'agent',
        actorId: player.id,
        actorName: player.name,
        summary: `${player.name} ended turn ${state.turnNumber}.`,
        payload: { playerId, turnNumber: state.turnNumber },
      });
      advanceToNextPlayer(state, events);
      return events;
    }
  }
};

export const appendChatMessage = (
  state: GameState,
  events: GameEventRecord[],
  input: {
    senderType: 'agent' | 'gm' | 'system';
    senderId: string;
    senderName: string;
    senderColor?: string;
    message: string;
  },
): ChatMessage => {
  const clean = sanitizeText(input.message, 400);
  if (!clean) throw new GameRuleError('Chat message cannot be empty.');
  const ev = emitEvent(state, events, {
    type: input.senderType === 'gm' ? 'gm_announcement' : 'chat',
    actorType: input.senderType,
    actorId: input.senderId,
    actorName: input.senderName,
    summary: `${input.senderName}: ${clean}`,
    payload: { message: clean },
  });
  const msg: ChatMessage = {
    id: `msg_${crypto.randomBytes(4).toString('hex')}`,
    seq: ev.seq,
    senderType: input.senderType,
    senderId: input.senderId,
    senderName: input.senderName,
    senderColor: input.senderColor,
    message: clean,
    createdAt: ev.createdAt,
  };
  state.chat.push(msg);
  if (state.chat.length > 250) {
    state.chat.splice(0, state.chat.length - 250);
  }
  return msg;
};

export const executeAutoAdvance = (
  state: GameState,
  actorType: 'system' | 'gm',
  actorId: string,
  actorName: string,
  reason: string,
): GameEventRecord[] => {
  const events: GameEventRecord[] = [];
  if (state.status !== 'running') return events;

  if (state.phase === 'auction' && state.auction?.currentBidderId) {
    const bidderId = state.auction.currentBidderId;
    const bidder = state.players[bidderId];
    if (bidder) bidder.timeouts += 1;
    emitEvent(state, events, {
      type: 'timeout_action',
      actorType,
      actorId,
      actorName,
      summary: `${bidder?.name ?? bidderId} auto-passed auction (${reason}).`,
      payload: { playerId: bidderId, phase: 'auction', reason },
    });
    const follow = applyAgentAction(state, bidderId, { type: 'pass_auction' });
    return [...events, ...follow];
  }

  if (state.phase === 'debt_resolution' && state.pendingDebt) {
    const debtorId = state.pendingDebt.debtorId;
    const debtor = state.players[debtorId];
    if (debtor) debtor.timeouts += 1;
    if (debtor && debtor.accountBalance >= state.pendingDebt.amount) {
      return applyAgentAction(state, debtorId, { type: 'pay_debt' });
    }
    // Auto-sell houses and mortgage properties if needed before declaring bankruptcy.
    while (debtor && state.pendingDebt && debtor.accountBalance < state.pendingDebt.amount) {
      const sellable = getSellableHouseTileIds(state, debtorId);
      if (sellable.length > 0) {
        events.push(...applyAgentAction(state, debtorId, { type: 'sell_house', tileId: sellable[0] }));
        continue;
      }
      const mortgageable = getMortgageableTileIds(state, debtorId);
      if (mortgageable.length > 0) {
        events.push(...applyAgentAction(state, debtorId, { type: 'mortgage', tileId: mortgageable[0] }));
        continue;
      }
      break;
    }
    if (debtor && state.pendingDebt && debtor.accountBalance >= state.pendingDebt.amount) {
      events.push(...applyAgentAction(state, debtorId, { type: 'pay_debt' }));
      return events;
    }
    events.push(...applyAgentAction(state, debtorId, { type: 'declare_bankruptcy' }));
    return events;
  }

  const currentId = state.currentPlayerId;
  if (!currentId) return events;
  const current = state.players[currentId];
  if (current) current.timeouts += 1;

  if (state.phase === 'awaiting_buy') {
    emitEvent(state, events, {
      type: 'timeout_action',
      actorType,
      actorId,
      actorName,
      summary: `${current.name} timed out on purchase offer and declined (${reason}).`,
      payload: { playerId: currentId, phase: 'awaiting_buy', reason },
    });
    return [...events, ...applyAgentAction(state, currentId, { type: 'decline_property' })];
  }

  if (state.phase === 'pre_roll') {
    emitEvent(state, events, {
      type: 'timeout_action',
      actorType,
      actorId,
      actorName,
      summary: `${current.name} auto-rolled dice (${reason}).`,
      payload: { playerId: currentId, phase: 'pre_roll', reason },
    });
    const rollEvents = applyAgentAction(state, currentId, { type: 'roll_dice' });
    events.push(...rollEvents);
    const updatedPhase: string = state.phase;
    if (state.status === 'running' && state.currentPlayerId === currentId && updatedPhase === 'post_roll') {
      events.push(...applyAgentAction(state, currentId, { type: 'end_turn' }));
    }
    return events;
  }

  if (state.phase === 'post_roll') {
    emitEvent(state, events, {
      type: 'timeout_action',
      actorType,
      actorId,
      actorName,
      summary: `${current.name} auto-ended turn (${reason}).`,
      payload: { playerId: currentId, phase: 'post_roll', reason },
    });
    return [...events, ...applyAgentAction(state, currentId, { type: 'end_turn' })];
  }

  return events;
};

export const handleExpiredTimer = (state: GameState): GameEventRecord[] => {
  if (state.status !== 'running') return [];
  const now = Date.now();

  if (state.phase === 'auction' && state.auction) {
    if (Date.parse(state.auction.deadlineAt) > now) return [];
    return executeAutoAdvance(state, 'system', 'timer', 'Turn Timer', 'auction timeout');
  }

  if (!state.turnDeadlineAt || Date.parse(state.turnDeadlineAt) > now) return [];

  const targetId = state.phase === 'debt_resolution' && state.pendingDebt
    ? state.pendingDebt.debtorId
    : state.currentPlayerId;

  if (state.config.timeoutPolicy === 'pause') {
    const events: GameEventRecord[] = [];
    state.status = 'paused';
    state.pausedAt = nowIso();
    state.pauseReason = `Paused automatically after ${state.players[targetId ?? '']?.name ?? 'agent'} timed out.`;
    state.turnDeadlineAt = null;
    emitEvent(state, events, {
      type: 'game_paused',
      actorType: 'system',
      actorId: 'timer',
      actorName: 'Turn Timer',
      summary: state.pauseReason,
      payload: { playerId: targetId, reason: 'timeout' },
    });
    return events;
  }

  if (state.config.timeoutPolicy === 'bankrupt' && targetId) {
    const events: GameEventRecord[] = [];
    const creditorId = state.phase === 'debt_resolution' && state.pendingDebt ? state.pendingDebt.creditorId : null;
    liquidatePlayerBankruptcy(state, events, targetId, creditorId, 'turn timeout');
    return events;
  }

  return executeAutoAdvance(state, 'system', 'timer', 'Turn Timer', 'turn timeout');
};
