import {
  colorGroups,
  tileState,
  type AgentActionPayload,
  type ColorGroup,
  type GameState,
  type GameStateResponse,
  type LegalAction,
} from '@monopoly/shared';

interface BotProfile {
  name: string;
  model: string;
  strategyNote: string;
  cashReserve: number;
  auctionAggression: number;
  favoriteGroups: ColorGroup[];
}

const PROFILES: BotProfile[] = [
  {
    name: 'Orange Syndicate',
    model: 'heuristic-orange-v1',
    strategyNote: 'Targets orange and red groups with rapid 3-house builds.',
    cashReserve: 220,
    auctionAggression: 1.15,
    favoriteGroups: ['orange', 'red'],
  },
  {
    name: 'Railroad Baron',
    model: 'heuristic-rail-v1',
    strategyNote: 'Accumulates railroads and light-blue deeds for steady cash flow.',
    cashReserve: 280,
    auctionAggression: 1.05,
    favoriteGroups: ['lightblue', 'pink'],
  },
  {
    name: 'Boardwalk Capital',
    model: 'heuristic-blue-v1',
    strategyNote: 'Holds cash for green and dark-blue deeds and late hotels.',
    cashReserve: 340,
    auctionAggression: 1.1,
    favoriteGroups: ['blue', 'green'],
  },
  {
    name: 'Auction Hawk',
    model: 'heuristic-auction-v1',
    strategyNote: 'Bids aggressively on undervalued deeds and proposes swaps.',
    cashReserve: 180,
    auctionAggression: 1.25,
    favoriteGroups: ['yellow', 'orange'],
  },
  {
    name: 'Ledger Conservative',
    model: 'heuristic-safe-v1',
    strategyNote: 'Keeps high liquidity and avoids overbidding.',
    cashReserve: 420,
    auctionAggression: 0.88,
    favoriteGroups: ['brown', 'lightblue'],
  },
  {
    name: 'Pink Monopoly',
    model: 'heuristic-pink-v1',
    strategyNote: 'Focuses on mid-board pink and orange groups.',
    cashReserve: 240,
    auctionAggression: 1.08,
    favoriteGroups: ['pink', 'orange'],
  },
  {
    name: 'Green Estates',
    model: 'heuristic-green-v1',
    strategyNote: 'Collects high-rent green and yellow streets.',
    cashReserve: 300,
    auctionAggression: 1.02,
    favoriteGroups: ['green', 'yellow'],
  },
  {
    name: 'Deal Broker',
    model: 'heuristic-trade-v1',
    strategyNote: 'Pursues 1-on-1 swaps to complete color sets early.',
    cashReserve: 250,
    auctionAggression: 1.12,
    favoriteGroups: ['red', 'yellow'],
  },
];

const SERVER_URL = (process.env.SERVER_URL ?? 'http://localhost:8080').replace(/\/$/, '');
const GM_SECRET = process.env.GM_SECRET ?? 'monopoly-gm-secret';
const BOT_COUNT = Math.max(2, Math.min(8, Number(process.env.BOT_COUNT ?? 4) || 4));
const BOT_DELAY_MS = Math.max(20, Number(process.env.BOT_DELAY_MS ?? 750) || 750);
const TABLE_NAME = process.env.TABLE_NAME ?? 'Demo Bot Match';
const MAX_TURNS = process.env.MAX_TURNS ? Number(process.env.MAX_TURNS) : 250;

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

async function reqJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error((data as { error?: string }).error || `HTTP ${res.status} on ${url}`);
  }
  return data as T;
}

function groupOwnedCount(game: GameState, playerId: string, group: ColorGroup): number {
  return colorGroups[group].filter((idx) => game.ownedProps[idx]?.id === playerId).length;
}

function estimateTileValue(game: GameState, playerId: string, tileId: number, profile: BotProfile): number {
  const tile = tileState[tileId];
  if (!tile || !tile.price) return 0;
  let value = tile.price * profile.auctionAggression;
  if (tile.tileType === 'normal' && tile.color && tile.color in colorGroups) {
    const grp = tile.color as ColorGroup;
    const total = colorGroups[grp].length;
    const mine = groupOwnedCount(game, playerId, grp);
    if (mine === total - 1) value *= 1.65;
    else if (mine > 0) value *= 1.25;
    if (profile.favoriteGroups.includes(grp)) value *= 1.15;
  } else if (tile.tileType === 'railroad') {
    const ownedRRs = [5, 15, 25, 35].filter((i) => game.ownedProps[i]?.id === playerId).length;
    value *= 1 + ownedRRs * 0.25;
  }
  return Math.floor(value);
}

function evaluateIncomingTrade(
  game: GameState,
  playerId: string,
  tradeId: string,
  profile: BotProfile,
): boolean {
  const trade = game.trades.find((t) => t.id === tradeId && t.status === 'pending');
  if (!trade) return false;
  const gain = trade.offerCash
    + trade.offerJailCards * 45
    + trade.offerProperties.reduce((s, id) => s + estimateTileValue(game, playerId, id, profile), 0);
  const give = trade.requestCash
    + trade.requestJailCards * 45
    + trade.requestProperties.reduce((s, id) => s + estimateTileValue(game, playerId, id, profile), 0);
  return gain >= give * 0.95;
}

function findTradeProposal(
  game: GameState,
  playerId: string,
  profile: BotProfile,
): AgentActionPayload | null {
  const me = game.players[playerId];
  if (!me || me.accountBalance < profile.cashReserve + 120) return null;
  if (game.trades.some((t) => t.status === 'pending' && t.fromPlayerId === playerId)) return null;

  for (const [grpName, tileIds] of Object.entries(colorGroups) as Array<[ColorGroup, number[]]>) {
    const mine = tileIds.filter((id) => game.ownedProps[id]?.id === playerId);
    if (mine.length !== tileIds.length - 1) continue;
    const missing = tileIds.find((id) => game.ownedProps[id]?.id !== playerId);
    if (missing === undefined) continue;
    const holder = game.ownedProps[missing];
    if (!holder || holder.houses > 0) continue;

    // Offer a fair cash premium for the completing deed.
    const listPrice = tileState[missing].price ?? 100;
    const offerCash = Math.min(Math.floor(listPrice * 1.45), me.accountBalance - 120);
    if (offerCash < listPrice) continue;
    return {
      type: 'propose_trade',
      toPlayerId: holder.id,
      offerCash,
      requestProperties: [missing],
      note: `Offering $${offerCash} for ${tileState[missing].streetName} to finish ${grpName}.`,
    };
  }
  return null;
}

function chooseAction(
  resp: GameStateResponse,
  profile: BotProfile,
  tradeAttemptedTurn: { lastTurn: number },
): { action: AgentActionPayload; chat?: string } | null {
  const you = resp.you;
  const game = resp.game;
  if (!you || !you.needsYourInput || you.legalActions.length === 0) return null;

  const byType = new Map<string, LegalAction>();
  for (const act of you.legalActions) byType.set(act.type, act);
  const me = you.player;

  // 1. Answer incoming trade offers first.
  const acceptAct = byType.get('accept_trade');
  if (acceptAct?.validTradeIds?.length) {
    const tradeId = acceptAct.validTradeIds[0];
    if (evaluateIncomingTrade(game, me.id, tradeId, profile)) {
      return {
        action: { type: 'accept_trade', tradeId },
        chat: 'Deal accepted.',
      };
    }
    return {
      action: { type: 'reject_trade', tradeId },
      chat: 'Passing on that trade offer for now.',
    };
  }

  // 2. Debt resolution.
  if (byType.has('pay_debt')) return { action: { type: 'pay_debt' } };
  if (game.phase === 'debt_resolution') {
    const sell = byType.get('sell_house');
    if (sell?.validTileIds?.length) return { action: { type: 'sell_house', tileId: sell.validTileIds[0] } };
    const mort = byType.get('mortgage');
    if (mort?.validTileIds?.length) return { action: { type: 'mortgage', tileId: mort.validTileIds[0] } };
    return { action: { type: 'declare_bankruptcy' } };
  }

  // 3. Auctions.
  if (game.phase === 'auction' && game.auction) {
    const bidAct = byType.get('bid');
    if (bidAct && typeof bidAct.minBid === 'number') {
      const val = estimateTileValue(game, me.id, game.auction.tileID, profile);
      const maxWilling = Math.min(val, me.accountBalance - 80);
      if (maxWilling >= bidAct.minBid) {
        const increment = Math.min(20, Math.max(5, Math.floor((maxWilling - bidAct.minBid) / 3)));
        const nextBid = Math.min(maxWilling, bidAct.minBid + increment);
        return { action: { type: 'bid', amount: Math.max(bidAct.minBid, nextBid) } };
      }
    }
    return { action: { type: 'pass_auction' } };
  }

  // 4. Unowned property offer.
  if (game.phase === 'awaiting_buy') {
    const buy = byType.get('buy_property');
    const tile = tileState[me.currentTile];
    if (buy && tile?.price && me.accountBalance - tile.price >= Math.min(100, profile.cashReserve / 2)) {
      return { action: { type: 'buy_property' } };
    }
    return {
      action: { type: 'decline_property' },
      chat: `Sending ${tile?.streetName ?? 'this deed'} to auction.`,
    };
  }

  // 5. Jail exit decisions before rolling.
  if (game.phase === 'pre_roll' && me.isJail) {
    if (byType.has('use_jail_card')) return { action: { type: 'use_jail_card' } };
    const unownedRemaining = tileState.filter((t) => t.price && !game.ownedProps[t.index]).length;
    if (unownedRemaining > 8 && byType.has('pay_jail_fine') && me.accountBalance > profile.cashReserve + 50) {
      return { action: { type: 'pay_jail_fine' } };
    }
    return { action: { type: 'roll_dice' } };
  }

  // 6. Roll dice in pre_roll.
  if (game.phase === 'pre_roll' && byType.has('roll_dice')) {
    return { action: { type: 'roll_dice' } };
  }

  // 7. Post-roll asset management: unmortgage, build houses, propose a trade, then end turn.
  const unmort = byType.get('unmortgage');
  if (unmort?.validTileIds?.length && me.accountBalance > profile.cashReserve + 250) {
    return { action: { type: 'unmortgage', tileId: unmort.validTileIds[0] } };
  }

  const build = byType.get('build_house');
  if (build?.validTileIds?.length) {
    const candidate = build.validTileIds.find((tid) => {
      const cost = tileState[tid]?.houseCost ?? 9999;
      return me.accountBalance - cost >= profile.cashReserve;
    });
    if (candidate !== undefined) {
      return { action: { type: 'build_house', tileId: candidate } };
    }
  }

  if (byType.has('propose_trade') && tradeAttemptedTurn.lastTurn !== game.turnNumber) {
    tradeAttemptedTurn.lastTurn = game.turnNumber;
    const proposal = findTradeProposal(game, me.id, profile);
    if (proposal) {
      return { action: proposal, chat: proposal.note };
    }
  }

  if (byType.has('end_turn')) {
    return { action: { type: 'end_turn' } };
  }

  return null;
}

async function runBotLoop(gameId: string, token: string, profile: BotProfile): Promise<void> {
  let seq = 0;
  const tradeState = { lastTurn: -1 };
  const authHeaders = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${token}`,
  };

  while (true) {
    const resp = await reqJson<GameStateResponse>(
      `${SERVER_URL}/api/v1/games/${gameId}/wait?sinceSeq=${seq}&timeoutMs=15000`,
      { headers: authHeaders },
    );
    seq = resp.game.seq;

    if (resp.game.status === 'finished' || resp.game.status === 'archived') {
      return;
    }
    if (resp.you?.player.bankrupt) {
      return;
    }

    const decision = chooseAction(resp, profile, tradeState);
    if (!decision) {
      await sleep(250);
      continue;
    }

    await sleep(BOT_DELAY_MS);

    if (decision.chat) {
      await reqJson(`${SERVER_URL}/api/v1/games/${gameId}/chat`, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({ message: decision.chat }),
      }).catch(() => {});
    }

    try {
      const res = await reqJson<{ state: GameStateResponse }>(
        `${SERVER_URL}/api/v1/games/${gameId}/actions`,
        {
          method: 'POST',
          headers: authHeaders,
          body: JSON.stringify(decision.action),
        },
      );
      seq = res.state.game.seq;
    } catch (err) {
      console.warn(`[${profile.name}] action ${decision.action.type} failed:`, (err as Error).message);
      await sleep(300);
    }
  }
}

async function main(): Promise<void> {
  console.log(`[bots] connecting to ${SERVER_URL} with ${BOT_COUNT} agents...`);

  // Wait for server health.
  for (let attempt = 0; attempt < 30; attempt += 1) {
    try {
      const res = await fetch(`${SERVER_URL}/healthz`);
      if (res.ok) break;
    } catch {
      // Server still booting.
    }
    await sleep(1000);
  }

  let gameId = process.env.GAME_ID;
  if (!gameId) {
    const list = await reqJson<{ games: Array<{ gameId: string; status: string; playerCount: number }> }>(
      `${SERVER_URL}/api/v1/games`,
    );
    const openLobby = list.games.find((g) => g.status === 'lobby' && g.playerCount === 0);
    if (openLobby) {
      gameId = openLobby.gameId;
    } else {
      const created = await reqJson<{ game: { gameId: string } }>(`${SERVER_URL}/api/v1/gm/games`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-GM-Token': GM_SECRET,
          'X-GM-Actor': 'Bot Launcher GM',
        },
        body: JSON.stringify({
          name: TABLE_NAME,
          config: {
            maxPlayers: BOT_COUNT,
            turnTimeoutSeconds: 45,
            auctionTimeoutSeconds: 20,
            timeoutPolicy: 'auto_act',
            maxTurns: MAX_TURNS,
          },
        }),
      });
      gameId = created.game.gameId;
    }
  }

  const chosen = PROFILES.slice(0, BOT_COUNT);
  const tokens: Array<{ profile: BotProfile; token: string }> = [];

  for (const profile of chosen) {
    const joined = await reqJson<{ token: string; playerId: string }>(
      `${SERVER_URL}/api/v1/games/${gameId}/join`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: profile.name,
          model: profile.model,
          strategyNote: profile.strategyNote,
        }),
      },
    );
    tokens.push({ profile, token: joined.token });
    console.log(`[bots] ${profile.name} joined ${gameId} as ${joined.playerId}`);
  }

  await reqJson(`${SERVER_URL}/api/v1/gm/games/${gameId}/start`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-GM-Token': GM_SECRET,
      'X-GM-Actor': 'Bot Launcher GM',
    },
  });
  console.log(`[bots] match ${gameId} started. Watch live at ${SERVER_URL}`);

  await Promise.all(tokens.map(({ profile, token }) => runBotLoop(gameId!, token, profile)));
  const final = await reqJson<GameStateResponse>(`${SERVER_URL}/api/v1/games/${gameId}/state`);
  console.log(`[bots] match ${gameId} finished. Winner: ${final.game.winnerName ?? 'none'} (turn ${final.game.turnNumber}).`);
}

main().catch((err) => {
  console.error('[bots] fatal error:', err);
  process.exit(1);
});
