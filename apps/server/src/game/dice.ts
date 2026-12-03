import type { DiceValue, GameState } from '@monopoly/shared';

export const rollDice = (rng: () => number = Math.random): DiceValue => {
  const rollOne = (): number => Math.floor(rng() * 6) + 1;
  return { dice1: rollOne(), dice2: rollOne() };
};

export interface MoveResult {
  from: number;
  to: number;
  passedGo: boolean;
}

export const movePlayer = (state: GameState, playerId: string, steps: number): MoveResult => {
  const player = state.players[playerId];
  if (!player) return { from: 0, to: 0, passedGo: false };
  const from = player.currentTile;
  const raw = from + steps;
  let passedGo = false;
  let to: number;
  if (steps >= 0 && raw >= 40) {
    to = raw % 40;
    passedGo = true;
    player.accountBalance += 200;
  } else {
    to = ((raw % 40) + 40) % 40;
  }
  player.currentTile = to;
  return { from, to, passedGo };
};

export const movePlayerToTile = (
  state: GameState,
  playerId: string,
  targetTile: number,
  collectGoOnPass: boolean,
): MoveResult => {
  const player = state.players[playerId];
  if (!player) return { from: 0, to: targetTile, passedGo: false };
  const from = player.currentTile;
  const passedGo = collectGoOnPass && (targetTile === 0 || targetTile < from);
  player.currentTile = targetTile;
  if (passedGo) {
    player.accountBalance += 200;
  }
  return { from, to: targetTile, passedGo };
};
