import { tileState, type Auction, type GameState } from '@monopoly/shared';
import { nowIso } from './text';

const activePlayerIds = (state: GameState): string[] => (
  state.playerOrder.filter((id) => state.players[id] && !state.players[id].bankrupt)
);

const nextEligibleBidder = (
  state: GameState,
  auction: Auction,
  afterPlayerId: string | null,
): string | null => {
  const remaining = auction.eligible.filter(
    (id) => !auction.passed.includes(id) && state.players[id] && !state.players[id].bankrupt,
  );
  if (remaining.length === 0) return null;
  if (remaining.length === 1 && auction.highestBidder === remaining[0]) return null;
  if (remaining.length === 1 && auction.highestBidder === null) return remaining[0];

  const startIdx = afterPlayerId ? auction.eligible.indexOf(afterPlayerId) : -1;
  for (let offset = 1; offset <= auction.eligible.length; offset += 1) {
    const candidate = auction.eligible[(startIdx + offset) % auction.eligible.length];
    if (!remaining.includes(candidate)) continue;
    if (candidate === auction.highestBidder) continue;
    return candidate;
  }
  return null;
};

export const autoPassUnaffordableBidders = (state: GameState): void => {
  const auction = state.auction;
  if (!auction) return;
  const minBid = auction.highestBid + 1;
  for (const id of auction.eligible) {
    if (auction.passed.includes(id) || id === auction.highestBidder) continue;
    const player = state.players[id];
    if (!player || player.bankrupt || player.accountBalance < minBid) {
      auction.passed.push(id);
    }
  }
};

export const startAuction = (
  state: GameState,
  tileId: number,
  source: Auction['source'],
  startingAfterId?: string | null,
): Auction => {
  const tile = tileState[tileId];
  const eligible = activePlayerIds(state);
  const started = new Date();
  const deadline = new Date(started.getTime() + state.config.auctionTimeoutSeconds * 1000);

  const auction: Auction = {
    tileID: tileId,
    tileName: tile.streetName,
    listPrice: tile.price ?? 0,
    highestBid: 0,
    highestBidder: null,
    highestBidderName: null,
    eligible,
    passed: [],
    currentBidderId: null,
    startedAt: started.toISOString(),
    deadlineAt: deadline.toISOString(),
    source,
  };

  state.auction = auction;
  state.phase = 'auction';
  autoPassUnaffordableBidders(state);
  auction.currentBidderId = nextEligibleBidder(state, auction, startingAfterId ?? state.currentPlayerId);
  return auction;
};

export const placeBid = (
  state: GameState,
  playerId: string,
  amount: number,
): { resolved: boolean; summary: string } => {
  const auction = state.auction;
  if (!auction) throw new Error('No active auction.');
  if (auction.currentBidderId !== playerId) {
    throw new Error('It is not your turn to bid in this auction.');
  }
  const player = state.players[playerId];
  if (!player || player.bankrupt) throw new Error('Player is not active.');
  if (!Number.isInteger(amount) || amount <= auction.highestBid) {
    throw new Error(`Bid must be a whole number above $${auction.highestBid}.`);
  }
  if (amount > player.accountBalance) {
    throw new Error(`Insufficient cash to bid $${amount} (balance $${player.accountBalance}).`);
  }

  auction.highestBid = amount;
  auction.highestBidder = playerId;
  auction.highestBidderName = player.name;
  const deadline = new Date(Date.now() + state.config.auctionTimeoutSeconds * 1000);
  auction.deadlineAt = deadline.toISOString();

  autoPassUnaffordableBidders(state);
  const next = nextEligibleBidder(state, auction, playerId);
  auction.currentBidderId = next;
  return {
    resolved: next === null,
    summary: `${player.name} bid $${amount} on ${auction.tileName}.`,
  };
};

export const passAuction = (
  state: GameState,
  playerId: string,
): { resolved: boolean; summary: string } => {
  const auction = state.auction;
  if (!auction) throw new Error('No active auction.');
  if (auction.currentBidderId !== playerId) {
    throw new Error('It is not your turn to act in this auction.');
  }
  const player = state.players[playerId];
  if (!auction.passed.includes(playerId)) {
    auction.passed.push(playerId);
  }
  const deadline = new Date(Date.now() + state.config.auctionTimeoutSeconds * 1000);
  auction.deadlineAt = deadline.toISOString();

  const next = nextEligibleBidder(state, auction, playerId);
  auction.currentBidderId = next;
  return {
    resolved: next === null,
    summary: `${player?.name ?? playerId} passed on ${auction.tileName}.`,
  };
};

export const finalizeAuction = (state: GameState): { summary: string; winnerId: string | null; amount: number; tileId: number } => {
  const auction = state.auction;
  if (!auction) {
    throw new Error('No active auction to finalize.');
  }
  const { tileID, tileName, highestBidder, highestBid, highestBidderName } = auction;
  let summary: string;

  if (highestBidder && highestBid > 0 && state.players[highestBidder] && !state.players[highestBidder].bankrupt) {
    const winner = state.players[highestBidder];
    winner.accountBalance -= highestBid;
    state.ownedProps[tileID] = {
      id: highestBidder,
      color: winner.color,
      houses: 0,
      mortgaged: false,
    };
    summary = `${highestBidderName} won the auction for ${tileName} at $${highestBid}.`;
  } else {
    summary = `No bids for ${tileName}. It stays unowned.`;
  }

  state.auction = null;
  state.updatedAt = nowIso();
  return {
    summary,
    winnerId: highestBidder && highestBid > 0 ? highestBidder : null,
    amount: highestBid,
    tileId: tileID,
  };
};
