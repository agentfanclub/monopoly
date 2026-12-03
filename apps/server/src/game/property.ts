import {
  tileState,
  colorGroups,
  RAILROAD_TILES,
  UTILITY_TILES,
  type ColorGroup,
  type GameState,
} from '@monopoly/shared';

export const isColorGroup = (color: string | undefined): color is ColorGroup => (
  Boolean(color && Object.prototype.hasOwnProperty.call(colorGroups, color))
);

export const ownsGroup = (state: GameState, ownerId: string, color: string | undefined): boolean => {
  if (!isColorGroup(color)) return false;
  return colorGroups[color].every((tileIndex) => state.ownedProps[tileIndex]?.id === ownerId);
};

export const groupHasBuildings = (state: GameState, color: string | undefined): boolean => {
  if (!isColorGroup(color)) return false;
  return colorGroups[color].some((tileIndex) => (state.ownedProps[tileIndex]?.houses ?? 0) > 0);
};

export const groupHasMortgaged = (state: GameState, color: string | undefined): boolean => {
  if (!isColorGroup(color)) return false;
  return colorGroups[color].some((tileIndex) => Boolean(state.ownedProps[tileIndex]?.mortgaged));
};

export const streetRent = (state: GameState, tileIndex: number): number => {
  const owned = state.ownedProps[tileIndex];
  const tile = tileState[tileIndex];
  if (!owned || !tile || owned.mortgaged) return 0;
  const base = tile.rent ?? 0;
  if (owned.houses > 0 && tile.rentTiers) {
    return tile.rentTiers[owned.houses - 1] ?? base;
  }
  if (ownsGroup(state, owned.id, tile.color)) {
    return base * 2;
  }
  return base;
};

export const railroadRent = (state: GameState, tileIndex: number, multiplier = 1): number => {
  const owned = state.ownedProps[tileIndex];
  if (!owned || owned.mortgaged) return 0;
  let count = 0;
  for (const idx of RAILROAD_TILES) {
    if (state.ownedProps[idx]?.id === owned.id && !state.ownedProps[idx]?.mortgaged) {
      count += 1;
    }
  }
  if (count === 0) return 0;
  return 25 * (2 ** (count - 1)) * multiplier;
};

export const utilityRent = (
  state: GameState,
  tileIndex: number,
  diceTotal: number,
  multiplierOverride?: number,
): number => {
  const owned = state.ownedProps[tileIndex];
  if (!owned || owned.mortgaged) return 0;
  if (multiplierOverride) {
    return diceTotal * multiplierOverride;
  }
  const ownedCount = UTILITY_TILES.filter(
    (idx) => state.ownedProps[idx]?.id === owned.id && !state.ownedProps[idx]?.mortgaged,
  ).length;
  return diceTotal * (ownedCount >= 2 ? 10 : 4);
};

export const unmortgageCost = (tileIndex: number): number => {
  const price = tileState[tileIndex]?.price ?? 0;
  return Math.ceil((price / 2) * 1.1);
};

export const mortgageTransferFee = (tileIndex: number): number => {
  const price = tileState[tileIndex]?.price ?? 0;
  return Math.ceil((price / 2) * 0.1);
};

export const canBuildHouse = (
  state: GameState,
  playerId: string,
  tileId: number,
): { ok: true; cost: number; isHotel: boolean } | { ok: false; reason: string } => {
  const player = state.players[playerId];
  const owned = state.ownedProps[tileId];
  const tile = tileState[tileId];
  if (!player || player.bankrupt) return { ok: false, reason: 'Player is not active.' };
  if (!tile || tile.tileType !== 'normal' || !tile.houseCost || !tile.rentTiers || !isColorGroup(tile.color)) {
    return { ok: false, reason: 'Tile cannot be improved.' };
  }
  if (!owned || owned.id !== playerId) return { ok: false, reason: 'You do not own this property.' };
  if (!ownsGroup(state, playerId, tile.color)) return { ok: false, reason: 'You must own the full color group to build.' };
  if (groupHasMortgaged(state, tile.color)) {
    return { ok: false, reason: 'Cannot build while any property in this color group is mortgaged.' };
  }
  if (owned.houses >= 5) return { ok: false, reason: 'Property already has a hotel.' };
  const group = colorGroups[tile.color];
  const minHouses = Math.min(...group.map((idx) => state.ownedProps[idx]?.houses ?? 0));
  if (owned.houses !== minHouses) {
    return { ok: false, reason: 'Buildings must be placed evenly across the color group.' };
  }
  const isHotel = owned.houses === 4;
  if (isHotel && state.bank.hotels < 1) {
    return { ok: false, reason: 'No hotels left in the bank.' };
  }
  if (!isHotel && state.bank.houses < 1) {
    return { ok: false, reason: 'No houses left in the bank.' };
  }
  if (player.accountBalance < tile.houseCost) {
    return { ok: false, reason: `Need $${tile.houseCost} to build on ${tile.streetName}.` };
  }
  return { ok: true, cost: tile.houseCost, isHotel };
};

export const buildHouse = (state: GameState, playerId: string, tileId: number): { label: string; cost: number } => {
  const check = canBuildHouse(state, playerId, tileId);
  if (!check.ok) throw new Error(check.reason);
  const player = state.players[playerId];
  const owned = state.ownedProps[tileId];
  player.accountBalance -= check.cost;
  if (check.isHotel) {
    state.bank.hotels -= 1;
    state.bank.houses += 4;
  } else {
    state.bank.houses -= 1;
  }
  owned.houses += 1;
  return {
    label: check.isHotel ? 'a hotel' : `house #${owned.houses}`,
    cost: check.cost,
  };
};

export const canSellHouse = (
  state: GameState,
  playerId: string,
  tileId: number,
): { ok: true; refund: number; fromHotel: boolean; targetHouses: number } | { ok: false; reason: string } => {
  const player = state.players[playerId];
  const owned = state.ownedProps[tileId];
  const tile = tileState[tileId];
  if (!player || player.bankrupt) return { ok: false, reason: 'Player is not active.' };
  if (!tile || !tile.houseCost || !isColorGroup(tile.color)) {
    return { ok: false, reason: 'Tile has no buildings.' };
  }
  if (!owned || owned.id !== playerId) return { ok: false, reason: 'You do not own this property.' };
  if (owned.houses <= 0) return { ok: false, reason: 'Property has no houses or hotels.' };
  const group = colorGroups[tile.color];
  const maxHouses = Math.max(...group.map((idx) => state.ownedProps[idx]?.houses ?? 0));
  if (owned.houses !== maxHouses) {
    return { ok: false, reason: 'Buildings must be sold evenly from the highest level in the group.' };
  }
  const fromHotel = owned.houses === 5;
  if (fromHotel) {
    // Classic rule prefers replacing hotel with 4 houses; if bank lacks 4 houses,
    // downgrade to available bank houses so an agent in debt cannot deadlock.
    const replacements = Math.min(4, state.bank.houses);
    const levelsLost = 5 - replacements;
    const refund = Math.floor(tile.houseCost / 2) * levelsLost;
    return { ok: true, refund, fromHotel: true, targetHouses: replacements };
  }
  return {
    ok: true,
    refund: Math.floor(tile.houseCost / 2),
    fromHotel: false,
    targetHouses: owned.houses - 1,
  };
};

export const sellHouse = (state: GameState, playerId: string, tileId: number): { refund: number; fromHotel: boolean } => {
  const check = canSellHouse(state, playerId, tileId);
  if (!check.ok) throw new Error(check.reason);
  const player = state.players[playerId];
  const owned = state.ownedProps[tileId];
  if (check.fromHotel) {
    state.bank.hotels += 1;
    state.bank.houses -= check.targetHouses;
  } else {
    state.bank.houses += 1;
  }
  owned.houses = check.targetHouses;
  player.accountBalance += check.refund;
  return { refund: check.refund, fromHotel: check.fromHotel };
};

export const canMortgage = (
  state: GameState,
  playerId: string,
  tileId: number,
): { ok: true; value: number } | { ok: false; reason: string } => {
  const player = state.players[playerId];
  const owned = state.ownedProps[tileId];
  const tile = tileState[tileId];
  if (!player || player.bankrupt) return { ok: false, reason: 'Player is not active.' };
  if (!tile || !owned || owned.id !== playerId) return { ok: false, reason: 'You do not own this property.' };
  if (owned.mortgaged) return { ok: false, reason: 'Property is already mortgaged.' };
  if (owned.houses > 0 || groupHasBuildings(state, tile.color)) {
    return { ok: false, reason: 'Sell all buildings in this color group before mortgaging.' };
  }
  const value = Math.floor((tile.price ?? 0) / 2);
  if (value <= 0) return { ok: false, reason: 'Tile cannot be mortgaged.' };
  return { ok: true, value };
};

export const mortgageProperty = (state: GameState, playerId: string, tileId: number): number => {
  const check = canMortgage(state, playerId, tileId);
  if (!check.ok) throw new Error(check.reason);
  state.ownedProps[tileId].mortgaged = true;
  state.players[playerId].accountBalance += check.value;
  return check.value;
};

export const canUnmortgage = (
  state: GameState,
  playerId: string,
  tileId: number,
): { ok: true; cost: number } | { ok: false; reason: string } => {
  const player = state.players[playerId];
  const owned = state.ownedProps[tileId];
  const tile = tileState[tileId];
  if (!player || player.bankrupt) return { ok: false, reason: 'Player is not active.' };
  if (!tile || !owned || owned.id !== playerId) return { ok: false, reason: 'You do not own this property.' };
  if (!owned.mortgaged) return { ok: false, reason: 'Property is not mortgaged.' };
  const cost = unmortgageCost(tileId);
  if (player.accountBalance < cost) {
    return { ok: false, reason: `Need $${cost} to unmortgage ${tile.streetName}.` };
  }
  return { ok: true, cost };
};

export const unmortgageProperty = (state: GameState, playerId: string, tileId: number): number => {
  const check = canUnmortgage(state, playerId, tileId);
  if (!check.ok) throw new Error(check.reason);
  state.ownedProps[tileId].mortgaged = false;
  state.players[playerId].accountBalance -= check.cost;
  return check.cost;
};

export const getBuildableTileIds = (state: GameState, playerId: string): number[] => (
  Object.keys(state.ownedProps)
    .map(Number)
    .filter((tileId) => canBuildHouse(state, playerId, tileId).ok)
);

export const getSellableHouseTileIds = (state: GameState, playerId: string): number[] => (
  Object.keys(state.ownedProps)
    .map(Number)
    .filter((tileId) => canSellHouse(state, playerId, tileId).ok)
);

export const getMortgageableTileIds = (state: GameState, playerId: string): number[] => (
  Object.keys(state.ownedProps)
    .map(Number)
    .filter((tileId) => canMortgage(state, playerId, tileId).ok)
);

export const getUnmortgageableTileIds = (state: GameState, playerId: string): number[] => (
  Object.keys(state.ownedProps)
    .map(Number)
    .filter((tileId) => canUnmortgage(state, playerId, tileId).ok)
);

export const computeNetWorth = (state: GameState, playerId: string): number => {
  const player = state.players[playerId];
  if (!player || player.bankrupt) return 0;
  let total = player.accountBalance;
  for (const [rawId, owned] of Object.entries(state.ownedProps)) {
    if (owned.id !== playerId) continue;
    const tile = tileState[Number(rawId)];
    if (!tile) continue;
    const price = tile.price ?? 0;
    total += owned.mortgaged ? Math.floor(price / 2) : price;
    total += owned.houses * (tile.houseCost ?? 0);
  }
  return total;
};

// Keep exported name compatible with upstream callers.
export { ownsGroup as ownsFullGroup };
