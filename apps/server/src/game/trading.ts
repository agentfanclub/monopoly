import crypto from 'crypto';
import { tileState, type GameState, type TradeOffer } from '@monopoly/shared';
import { groupHasBuildings, mortgageTransferFee } from './property';
import { nowIso, sanitizeText } from './text';

export interface ProposeTradeInput {
  toPlayerId: string;
  offerCash?: number;
  offerProperties?: number[];
  offerJailCards?: number;
  requestCash?: number;
  requestProperties?: number[];
  requestJailCards?: number;
  note?: string;
}

const dedupeTileIds = (ids: number[] | undefined): number[] => (
  Array.from(new Set((ids ?? []).filter((n) => Number.isInteger(n) && n >= 0 && n < 40)))
);

const validatePropertyTransferable = (state: GameState, ownerId: string, tileIds: number[]): void => {
  for (const tileId of tileIds) {
    const owned = state.ownedProps[tileId];
    const tile = tileState[tileId];
    if (!owned || owned.id !== ownerId) {
      throw new Error(`Player does not own ${tile?.streetName ?? `tile ${tileId}`}.`);
    }
    if (owned.houses > 0 || groupHasBuildings(state, tile?.color)) {
      throw new Error(`Sell all buildings in ${tile?.streetName ?? `tile ${tileId}`}'s color group before trading it.`);
    }
  }
};

export const proposeTrade = (
  state: GameState,
  fromPlayerId: string,
  input: ProposeTradeInput,
): TradeOffer => {
  const from = state.players[fromPlayerId];
  const to = state.players[input.toPlayerId];
  if (!from || from.bankrupt) throw new Error('Proposer is not active.');
  if (!to || to.bankrupt) throw new Error('Target player is not active.');
  if (fromPlayerId === input.toPlayerId) throw new Error('Cannot trade with yourself.');

  const pendingOutgoing = state.trades.filter(
    (t) => t.status === 'pending' && t.fromPlayerId === fromPlayerId,
  );
  if (pendingOutgoing.length >= 3) {
    throw new Error('Maximum of 3 pending outgoing trades at once.');
  }

  const offerCash = Math.max(0, Math.floor(input.offerCash ?? 0));
  const requestCash = Math.max(0, Math.floor(input.requestCash ?? 0));
  const offerJailCards = Math.max(0, Math.floor(input.offerJailCards ?? 0));
  const requestJailCards = Math.max(0, Math.floor(input.requestJailCards ?? 0));
  const offerProperties = dedupeTileIds(input.offerProperties);
  const requestProperties = dedupeTileIds(input.requestProperties);

  const nothingOffered = offerCash === 0 && offerProperties.length === 0 && offerJailCards === 0;
  const nothingRequested = requestCash === 0 && requestProperties.length === 0 && requestJailCards === 0;
  if (nothingOffered && nothingRequested) {
    throw new Error('Trade must include at least one asset.');
  }

  if (offerCash > from.accountBalance) {
    throw new Error(`Cannot offer $${offerCash} with only $${from.accountBalance} cash.`);
  }
  if (offerJailCards > from.getOutOfJailCards) {
    throw new Error('Not enough Get Out of Jail Free cards to offer.');
  }
  if (requestJailCards > to.getOutOfJailCards) {
    throw new Error('Target player does not hold that many Get Out of Jail Free cards.');
  }

  validatePropertyTransferable(state, fromPlayerId, offerProperties);
  validatePropertyTransferable(state, input.toPlayerId, requestProperties);

  const trade: TradeOffer = {
    id: `tr_${crypto.randomBytes(4).toString('hex')}`,
    fromPlayerId,
    toPlayerId: input.toPlayerId,
    offerCash,
    offerProperties,
    offerJailCards,
    requestCash,
    requestProperties,
    requestJailCards,
    note: input.note ? sanitizeText(input.note, 200) : undefined,
    status: 'pending',
    createdAt: nowIso(),
  };

  state.trades.push(trade);
  return trade;
};

export const acceptTrade = (state: GameState, playerId: string, tradeId: string): { trade: TradeOffer; summary: string } => {
  const trade = state.trades.find((t) => t.id === tradeId && t.status === 'pending');
  if (!trade) throw new Error('Pending trade not found.');
  if (trade.toPlayerId !== playerId) throw new Error('Only the recipient can accept this trade.');

  const from = state.players[trade.fromPlayerId];
  const to = state.players[trade.toPlayerId];
  if (!from || from.bankrupt || !to || to.bankrupt) {
    trade.status = 'expired';
    trade.resolvedAt = nowIso();
    throw new Error('One of the players in this trade is no longer active.');
  }

  // Re-validate assets at acceptance time.
  validatePropertyTransferable(state, trade.fromPlayerId, trade.offerProperties);
  validatePropertyTransferable(state, trade.toPlayerId, trade.requestProperties);

  if (trade.offerCash > from.accountBalance) {
    throw new Error(`${from.name} no longer has $${trade.offerCash} cash.`);
  }
  if (trade.requestCash > to.accountBalance) {
    throw new Error(`You need $${trade.requestCash} cash to accept this trade.`);
  }
  if (trade.offerJailCards > from.getOutOfJailCards) {
    throw new Error(`${from.name} no longer holds the offered Get Out of Jail Free card.`);
  }
  if (trade.requestJailCards > to.getOutOfJailCards) {
    throw new Error('You no longer hold the requested Get Out of Jail Free card.');
  }

  // Classic 10% mortgage transfer fee paid to the bank by the receiver of each mortgaged property.
  const toMortgageFee = trade.offerProperties.reduce(
    (sum, tileId) => sum + (state.ownedProps[tileId]?.mortgaged ? mortgageTransferFee(tileId) : 0),
    0,
  );
  const fromMortgageFee = trade.requestProperties.reduce(
    (sum, tileId) => sum + (state.ownedProps[tileId]?.mortgaged ? mortgageTransferFee(tileId) : 0),
    0,
  );

  const fromAfterCash = from.accountBalance - trade.offerCash + trade.requestCash - fromMortgageFee;
  const toAfterCash = to.accountBalance - trade.requestCash + trade.offerCash - toMortgageFee;
  if (fromAfterCash < 0) {
    throw new Error(`${from.name} cannot cover the 10% mortgage transfer fee ($${fromMortgageFee}).`);
  }
  if (toAfterCash < 0) {
    throw new Error(`You cannot cover the 10% mortgage transfer fee ($${toMortgageFee}).`);
  }

  from.accountBalance = fromAfterCash;
  to.accountBalance = toAfterCash;
  from.getOutOfJailCards = from.getOutOfJailCards - trade.offerJailCards + trade.requestJailCards;
  to.getOutOfJailCards = to.getOutOfJailCards - trade.requestJailCards + trade.offerJailCards;

  for (const tileId of trade.offerProperties) {
    state.ownedProps[tileId].id = to.id;
    state.ownedProps[tileId].color = to.color;
  }
  for (const tileId of trade.requestProperties) {
    state.ownedProps[tileId].id = from.id;
    state.ownedProps[tileId].color = from.color;
  }

  trade.status = 'accepted';
  trade.resolvedAt = nowIso();

  // Expire conflicting pending trades referencing any transferred tile.
  const touched = new Set([...trade.offerProperties, ...trade.requestProperties]);
  for (const other of state.trades) {
    if (other.id === trade.id || other.status !== 'pending') continue;
    const conflict = other.offerProperties.some((id) => touched.has(id))
      || other.requestProperties.some((id) => touched.has(id));
    if (conflict) {
      other.status = 'expired';
      other.resolvedAt = nowIso();
    }
  }

  const offerDesc = formatBundle(trade.offerCash, trade.offerProperties, trade.offerJailCards);
  const reqDesc = formatBundle(trade.requestCash, trade.requestProperties, trade.requestJailCards);
  return {
    trade,
    summary: `${to.name} accepted ${from.name}'s trade (${offerDesc} for ${reqDesc}).`,
  };
};

export const rejectTrade = (state: GameState, playerId: string, tradeId: string): TradeOffer => {
  const trade = state.trades.find((t) => t.id === tradeId && t.status === 'pending');
  if (!trade) throw new Error('Pending trade not found.');
  if (trade.toPlayerId !== playerId) throw new Error('Only the recipient can reject this trade.');
  trade.status = 'rejected';
  trade.resolvedAt = nowIso();
  return trade;
};

export const cancelTrade = (state: GameState, playerId: string, tradeId: string): TradeOffer => {
  const trade = state.trades.find((t) => t.id === tradeId && t.status === 'pending');
  if (!trade) throw new Error('Pending trade not found.');
  if (trade.fromPlayerId !== playerId) throw new Error('Only the proposer can cancel this trade.');
  trade.status = 'cancelled';
  trade.resolvedAt = nowIso();
  return trade;
};

export const expireTradesForPlayer = (state: GameState, playerId: string): void => {
  const ts = nowIso();
  for (const trade of state.trades) {
    if (trade.status === 'pending' && (trade.fromPlayerId === playerId || trade.toPlayerId === playerId)) {
      trade.status = 'expired';
      trade.resolvedAt = ts;
    }
  }
};

export const formatBundle = (cash: number, propIds: number[], jailCards: number): string => {
  const parts: string[] = [];
  if (cash > 0) parts.push(`$${cash}`);
  if (propIds.length > 0) {
    parts.push(propIds.map((id) => tileState[id]?.streetName ?? `#${id}`).join(', '));
  }
  if (jailCards > 0) parts.push(`${jailCards} Jail Free card${jailCards > 1 ? 's' : ''}`);
  return parts.length > 0 ? parts.join(' + ') : 'nothing';
};
