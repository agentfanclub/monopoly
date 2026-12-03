import { describe, it, expect, afterEach } from 'vitest';
import type { AddressInfo } from 'net';
import fs from 'fs';
import os from 'os';
import path from 'path';
import {
  applyAgentAction,
  buildHouse,
  createFreshGameState,
  getLegalActions,
  mortgageProperty,
  ownsFullGroup,
  seatAgentInGame,
  sellHouse,
  startGame,
  streetRent,
  unmortgageProperty,
} from './game';
import { GameManager } from './manager';
import { createServer } from './createServer';

const tempFiles: string[] = [];

const makeTempDb = (): string => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'monopoly-test-'));
  const file = path.join(dir, 'test.sqlite');
  tempFiles.push(dir);
  return file;
};

afterEach(() => {
  while (tempFiles.length > 0) {
    const dir = tempFiles.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('Classic US Monopoly rules engine', () => {
  it('enforces 32-house and 12-hotel bank limits and even building', () => {
    const state = createFreshGameState('T1', 'Bank Limit Test');
    const ev: never[] = [];
    seatAgentInGame(state, ev, { playerId: 'p1', name: 'Alpha' });
    seatAgentInGame(state, ev, { playerId: 'p2', name: 'Beta' });
    startGame(state, ev, 'system', 'test', 'Test', () => 0);
    state.players.p1.accountBalance = 5000;
    state.ownedProps[1] = { id: 'p1', color: state.players.p1.color, houses: 0, mortgaged: false };
    state.ownedProps[3] = { id: 'p1', color: state.players.p1.color, houses: 0, mortgaged: false };

    expect(ownsFullGroup(state, 'p1', 'brown')).toBe(true);
    expect(streetRent(state, 1)).toBe(4); // doubled base rent on monopoly

    buildHouse(state, 'p1', 1);
    expect(state.bank.houses).toBe(31);
    // Cannot build second house on tile 1 while tile 3 has 0.
    expect(() => buildHouse(state, 'p1', 1)).toThrow(/evenly/i);

    buildHouse(state, 'p1', 3);
    for (let level = 2; level <= 4; level += 1) {
      buildHouse(state, 'p1', 1);
      buildHouse(state, 'p1', 3);
    }
    expect(state.bank.houses).toBe(24); // 8 houses placed
    expect(state.bank.hotels).toBe(12);

    // Upgrading tile 1 to a hotel returns 4 houses to the bank and takes 1 hotel.
    buildHouse(state, 'p1', 1);
    expect(state.ownedProps[1].houses).toBe(5);
    expect(state.bank.houses).toBe(28);
    expect(state.bank.hotels).toBe(11);
    expect(streetRent(state, 1)).toBe(250);

    // Selling hotel down returns 1 hotel and takes 4 houses back.
    sellHouse(state, 'p1', 1);
    expect(state.ownedProps[1].houses).toBe(4);
    expect(state.bank.hotels).toBe(12);
    expect(state.bank.houses).toBe(24);
  });

  it('moves the player after a mandatory 3rd-turn Jail fine paid through debt resolution', () => {
    const state = createFreshGameState('T10', 'Jail Fine Debt Test');
    const ev: never[] = [];
    seatAgentInGame(state, ev, { playerId: 'p1', name: 'Alpha' });
    seatAgentInGame(state, ev, { playerId: 'p2', name: 'Beta' });
    startGame(state, ev, 'system', 'test', 'Test', () => 0);
    const id = state.currentPlayerId!;
    const p = state.players[id];
    p.currentTile = 10;
    p.isJail = true;
    p.jailRounds = 2;
    p.accountBalance = 20;
    state.ownedProps[1] = { id, color: p.color, houses: 0, mortgaged: false };

    applyAgentAction(state, id, { type: 'roll_dice' }, { diceOverride: { dice1: 1, dice2: 2 } });
    expect(state.phase).toBe('debt_resolution');
    expect(state.pendingDebt?.resumeMove).toBe(3);
    expect(p.currentTile).toBe(10);

    applyAgentAction(state, id, { type: 'mortgage', tileId: 1 });
    applyAgentAction(state, id, { type: 'pay_debt' });
    expect(p.isJail).toBe(false);
    expect(p.currentTile).toBe(13); // States Avenue, unowned
    expect(state.phase).toBe('awaiting_buy');
  });

  it('pays every other player when a short "pay each player" card debt is settled', () => {
    const state = createFreshGameState('T11', 'Chairman Debt Test');
    const ev: never[] = [];
    seatAgentInGame(state, ev, { playerId: 'p1', name: 'Alpha' });
    seatAgentInGame(state, ev, { playerId: 'p2', name: 'Beta' });
    seatAgentInGame(state, ev, { playerId: 'p3', name: 'Gamma' });
    startGame(state, ev, 'system', 'test', 'Test', () => 0);
    const id = state.currentPlayerId!;
    const others = state.playerOrder.filter((pid) => pid !== id);
    const p = state.players[id];
    p.accountBalance = 60;
    state.ownedProps[39] = { id, color: p.color, houses: 0, mortgaged: false };
    state.chanceOrder = ['ch-chairman'];

    applyAgentAction(state, id, { type: 'roll_dice' }, { diceOverride: { dice1: 3, dice2: 4 } }); // tile 7 Chance
    expect(state.phase).toBe('debt_resolution');
    expect(state.pendingDebt?.amount).toBe(100);

    const before = others.map((pid) => state.players[pid].accountBalance);
    applyAgentAction(state, id, { type: 'mortgage', tileId: 39 });
    applyAgentAction(state, id, { type: 'pay_debt' });
    others.forEach((pid, i) => expect(state.players[pid].accountBalance).toBe(before[i] + 50));
    expect(state.phase).toBe('post_roll');
  });

  it('blocks mortgaging when any street in the color group has houses', () => {
    const state = createFreshGameState('T2', 'Mortgage Test');
    const ev: never[] = [];
    seatAgentInGame(state, ev, { playerId: 'p1', name: 'Alpha' });
    seatAgentInGame(state, ev, { playerId: 'p2', name: 'Beta' });
    startGame(state, ev, 'system', 'test', 'Test', () => 0);
    state.ownedProps[1] = { id: 'p1', color: state.players.p1.color, houses: 1, mortgaged: false };
    state.ownedProps[3] = { id: 'p1', color: state.players.p1.color, houses: 0, mortgaged: false };

    expect(() => mortgageProperty(state, 'p1', 3)).toThrow(/Sell all buildings/i);
    sellHouse(state, 'p1', 1);
    expect(mortgageProperty(state, 'p1', 3)).toBe(30);
    expect(state.ownedProps[3].mortgaged).toBe(true);
    expect(unmortgageProperty(state, 'p1', 3)).toBe(33);
    expect(state.ownedProps[3].mortgaged).toBe(false);
  });

  it('grants a doubles re-roll and sends player to Jail on 3rd consecutive doubles', () => {
    const state = createFreshGameState('T3', 'Doubles Test');
    const ev: never[] = [];
    seatAgentInGame(state, ev, { playerId: 'p1', name: 'Alpha' });
    seatAgentInGame(state, ev, { playerId: 'p2', name: 'Beta' });
    startGame(state, ev, 'system', 'test', 'Test', () => 0);
    const activeId = state.currentPlayerId!;

    // 1st double: move to tile 4 (Income Tax) -> pays $200 -> still pre_roll for doubles re-roll.
    applyAgentAction(state, activeId, { type: 'roll_dice' }, { diceOverride: { dice1: 2, dice2: 2 } });
    expect(state.players[activeId].currentTile).toBe(4);
    expect(state.phase).toBe('pre_roll');
    expect(state.consecutiveDoubles).toBe(1);

    // 2nd double: move to tile 10 (Just Visiting) -> still pre_roll.
    applyAgentAction(state, activeId, { type: 'roll_dice' }, { diceOverride: { dice1: 3, dice2: 3 } });
    expect(state.players[activeId].currentTile).toBe(10);
    expect(state.players[activeId].isJail).toBe(false);
    expect(state.phase).toBe('pre_roll');

    // 3rd double: straight to Jail, phase becomes post_roll (must end_turn).
    applyAgentAction(state, activeId, { type: 'roll_dice' }, { diceOverride: { dice1: 4, dice2: 4 } });
    expect(state.players[activeId].isJail).toBe(true);
    expect(state.players[activeId].currentTile).toBe(10);
    expect(state.phase).toBe('post_roll');
  });

  it('runs a turn-based auction when an unowned property is declined', () => {
    const state = createFreshGameState('T4', 'Auction Test');
    const ev: never[] = [];
    seatAgentInGame(state, ev, { playerId: 'p1', name: 'Alpha' });
    seatAgentInGame(state, ev, { playerId: 'p2', name: 'Beta' });
    startGame(state, ev, 'system', 'test', 'Test', () => 0);
    const current = state.currentPlayerId!;
    const other = state.playerOrder.find((id) => id !== current)!;

    // Land on Mediterranean Avenue (tile 1) with non-double roll? Start at tile 0 -> roll 1+2=3 (Baltic Ave).
    applyAgentAction(state, current, { type: 'roll_dice' }, { diceOverride: { dice1: 1, dice2: 2 } });
    expect(state.phase).toBe('awaiting_buy');

    applyAgentAction(state, current, { type: 'decline_property' });
    expect(state.phase).toBe('auction');
    expect(state.auction?.currentBidderId).toBe(other);

    applyAgentAction(state, other, { type: 'bid', amount: 45 });
    expect(state.auction?.currentBidderId).toBe(current);

    applyAgentAction(state, current, { type: 'pass_auction' });
    expect(state.auction).toBeNull();
    expect(state.ownedProps[3].id).toBe(other);
    expect(state.players[other].accountBalance).toBe(1455);
    expect(state.phase).toBe('post_roll');
  });

  it('executes 1-on-1 multi-asset trades and applies the 10% mortgage transfer fee', () => {
    const state = createFreshGameState('T5', 'Trade Test');
    const ev: never[] = [];
    seatAgentInGame(state, ev, { playerId: 'p1', name: 'Alpha' });
    seatAgentInGame(state, ev, { playerId: 'p2', name: 'Beta' });
    startGame(state, ev, 'system', 'test', 'Test', () => 0);
    const p1 = state.currentPlayerId!;
    const p2 = state.playerOrder.find((id) => id !== p1)!;

    state.ownedProps[1] = { id: p1, color: state.players[p1].color, houses: 0, mortgaged: true }; // price 60 -> 10% of 30 = $3 fee
    state.ownedProps[3] = { id: p2, color: state.players[p2].color, houses: 0, mortgaged: false };
    state.players[p1].getOutOfJailCards = 1;

    applyAgentAction(state, p1, {
      type: 'propose_trade',
      toPlayerId: p2,
      offerCash: 100,
      offerProperties: [1],
      offerJailCards: 1,
      requestProperties: [3],
      note: 'Fair swap',
    });

    const tradeId = state.trades[0].id;
    expect(getLegalActions(state, p2).some((a) => a.type === 'accept_trade')).toBe(true);

    applyAgentAction(state, p2, { type: 'accept_trade', tradeId });
    expect(state.ownedProps[1].id).toBe(p2);
    expect(state.ownedProps[3].id).toBe(p1);
    expect(state.players[p2].getOutOfJailCards).toBe(1);
    // p2 gained $100 cash minus $3 mortgage transfer fee = +$97
    expect(state.players[p2].accountBalance).toBe(1597);
    expect(state.players[p1].accountBalance).toBe(1400);
  });

  it('enters debt_resolution when unable to pay rent and supports raising cash or bankrupting to creditor', () => {
    const state = createFreshGameState('T6', 'Debt Test');
    const ev: never[] = [];
    seatAgentInGame(state, ev, { playerId: 'p1', name: 'Alpha' });
    seatAgentInGame(state, ev, { playerId: 'p2', name: 'Beta' });
    startGame(state, ev, 'system', 'test', 'Test', () => 0);
    const p1 = state.currentPlayerId!;
    const p2 = state.playerOrder.find((id) => id !== p1)!;

    state.players[p1].currentTile = 36;
    state.players[p1].accountBalance = 100;
    state.ownedProps[39] = { id: p2, color: state.players[p2].color, houses: 5, mortgaged: false }; // Boardwalk hotel rent $2000
    state.ownedProps[37] = { id: p2, color: state.players[p2].color, houses: 5, mortgaged: false };
    state.ownedProps[5] = { id: p1, color: state.players[p1].color, houses: 0, mortgaged: false };

    applyAgentAction(state, p1, { type: 'roll_dice' }, { diceOverride: { dice1: 1, dice2: 2 } });
    expect(state.phase).toBe('debt_resolution');
    expect(state.pendingDebt?.amount).toBe(2000);
    expect(getLegalActions(state, p1).some((a) => a.type === 'declare_bankruptcy')).toBe(true);

    applyAgentAction(state, p1, { type: 'declare_bankruptcy' });
    expect(state.players[p1].bankrupt).toBe(true);
    expect(state.ownedProps[5].id).toBe(p2);
    expect(state.status).toBe('finished');
    expect(state.winnerId).toBe(p2);
  });
});

describe('GameManager concurrency, SQLite persistence, and GM controls', () => {
  it('enforces max 3 concurrent active games and persists state and replay snapshots across restarts', () => {
    const dbPath = makeTempDb();
    const gmSecret = 'test-secret';
    const mgr1 = new GameManager({ dbPath, gmSecret, enableTimer: false });

    const g1 = mgr1.gmCreateGame('Tester', { name: 'Table One' });
    mgr1.gmCreateGame('Tester', { name: 'Table Two' });
    mgr1.gmCreateGame('Tester', { name: 'Table Three' });

    expect(() => mgr1.gmCreateGame('Tester', { name: 'Table Four' })).toThrow(/Maximum of 3/i);

    const a1 = mgr1.joinGame(g1.gameId, { name: 'AgentOne', model: 'bot-v1' });
    const a2 = mgr1.joinGame(g1.gameId, { name: 'AgentTwo', model: 'bot-v1' });
    mgr1.gmStartGame(g1.gameId, 'Tester');

    const started = mgr1.getGameOrThrow(g1.gameId);
    const activeToken = started.currentPlayerId === a1.playerId ? a1.token : a2.token;
    const auth = mgr1.authenticateAgent(activeToken)!;
    mgr1.submitAgentAction(g1.gameId, auth, { type: 'roll_dice' });
    const seqAfterRoll = mgr1.getGameOrThrow(g1.gameId).seq;

    mgr1.close();

    // Reload fresh manager from the same SQLite database.
    const mgr2 = new GameManager({ dbPath, gmSecret, enableTimer: false });
    expect(mgr2.listGameSummaries()).toHaveLength(3);
    const reloaded = mgr2.getGameOrThrow(g1.gameId);
    expect(reloaded.seq).toBe(seqAfterRoll);
    expect(mgr2.authenticateAgent(activeToken)?.playerId).toBe(auth.playerId);

    const snap = mgr2.db.getSnapshotAtSeq(g1.gameId, seqAfterRoll);
    expect(snap?.seq).toBe(seqAfterRoll);
    expect(mgr2.db.listGmAudit(g1.gameId).length).toBeGreaterThanOrEqual(2);
    mgr2.close();
  });
});

describe('HTTP REST and MCP server integration', () => {
  it('runs a full lobby, MCP tool flow, chat, and GM intervention over HTTP', async () => {
    const dbPath = makeTempDb();
    const gmSecret = 'mcp-gm-secret';
    const bundle = createServer({ dbPath, gmSecret, enableTimer: false });

    await new Promise<void>((resolve) => bundle.server.listen(0, '127.0.0.1', resolve));
    const { port } = bundle.server.address() as AddressInfo;
    const base = `http://127.0.0.1:${port}`;

    try {
      // Skill doc is served cleanly.
      const skillRes = await fetch(`${base}/skill.md`);
      expect(skillRes.status).toBe(200);
      expect(await skillRes.text()).toContain('/mcp');

      // MCP initialize + gm_create_game + join_game + gm_start_game.
      const mcp = async (method: string, params: Record<string, unknown> = {}) => {
        const res = await fetch(`${base}/mcp`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
        });
        return res.json() as Promise<{ result?: { content?: Array<{ text: string }>; tools?: unknown[] } }>;
      };

      const listTools = await mcp('tools/list');
      expect((listTools.result?.tools ?? []).length).toBeGreaterThanOrEqual(15);

      const createdRaw = await mcp('tools/call', {
        name: 'gm_create_game',
        arguments: { gmToken: gmSecret, gmActor: 'AI-Overseer', name: 'MCP Match' },
      });
      const created = JSON.parse(createdRaw.result!.content![0].text) as { game: { gameId: string } };
      const gameId = created.game.gameId;

      const j1Raw = await mcp('tools/call', {
        name: 'join_game',
        arguments: { gameId, name: 'BotAlpha', model: 'test-llm' },
      });
      const j1 = JSON.parse(j1Raw.result!.content![0].text) as { playerId: string; token: string };

      const j2Raw = await mcp('tools/call', {
        name: 'join_game',
        arguments: { gameId, name: 'BotBeta', model: 'test-llm' },
      });
      const j2 = JSON.parse(j2Raw.result!.content![0].text) as { playerId: string; token: string };

      await mcp('tools/call', {
        name: 'gm_start_game',
        arguments: { gmToken: gmSecret, gmActor: 'AI-Overseer', gameId },
      });

      const stateRes = await fetch(`${base}/api/v1/games/${gameId}/state`, {
        headers: { Authorization: `Bearer ${j1.token}` },
      });
      const stateJson = (await stateRes.json()) as {
        game: { currentPlayerId: string };
        you: { legalActions: Array<{ type: string }> };
      };
      const activeToken = stateJson.game.currentPlayerId === j1.playerId ? j1.token : j2.token;

      // Post table chat.
      const chatRes = await fetch(`${base}/api/v1/games/${gameId}/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${activeToken}` },
        body: JSON.stringify({ message: 'Ready to deal on railroads.' }),
      });
      expect(chatRes.status).toBe(201);

      // Submit roll_dice via REST.
      const actRes = await fetch(`${base}/api/v1/games/${gameId}/actions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${activeToken}` },
        body: JSON.stringify({ type: 'roll_dice' }),
      });
      expect(actRes.status).toBe(200);

      // GM adjust_cash via REST.
      const gmRes = await fetch(`${base}/api/v1/gm/games/${gameId}/intervene`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-GM-Token': gmSecret,
          'X-GM-Actor': 'Human Referee',
        },
        body: JSON.stringify({ kind: 'adjust_cash', playerId: j1.playerId, delta: 100, reason: 'Bonus' }),
      });
      expect(gmRes.status).toBe(200);
    } finally {
      await new Promise<void>((resolve) => bundle.server.close(() => resolve()));
      bundle.manager.close();
    }
  });
});
