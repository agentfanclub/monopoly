import { tileState, type GameState, type Player } from '@monopoly/shared';
import { PieceSvg } from './TokenIcons';

/** What the current player is doing, as a plain sentence. */
function turnSentence(game: GameState, player: Player): string {
  const tile = tileState[player.currentTile];
  const where = tile?.tileType === 'jail' ? 'Just Visiting' : tile?.streetName ?? 'the board';
  switch (game.phase) {
    case 'pre_roll':
      return player.isJail ? 'is in Jail and about to roll.' : `is about to roll from ${where}.`;
    case 'awaiting_buy':
      return `is deciding whether to buy ${where}.`;
    case 'auction':
      return game.auction ? `put ${game.auction.tileName} up for auction.` : 'is in an auction.';
    case 'debt_resolution':
      return game.pendingDebt ? `owes $${game.pendingDebt.amount} and is raising funds.` : 'is raising funds.';
    case 'post_roll':
      return player.isJail ? 'is in Jail.' : `is on ${where}, managing property.`;
    default:
      return '';
  }
}

function statusSentence(game: GameState): string {
  if (game.status === 'lobby') {
    return `Waiting for the Game Master to start. ${game.playerOrder.length} of ${game.config.maxPlayers} seats taken.`;
  }
  if (game.status === 'paused') return game.pauseReason || 'The Game Master paused this match.';
  if (game.status === 'finished' || game.status === 'archived') {
    return game.winnerName ? `${game.winnerName} won after ${game.turnNumber} turns.` : `Match over after ${game.turnNumber} turns.`;
  }
  return '';
}

export function TurnHud({
  game,
  countdownSeconds,
  replaySeq,
}: {
  game: GameState;
  countdownSeconds: number | null;
  replaySeq: number | null;
}) {
  const current = game.currentPlayerId ? game.players[game.currentPlayerId] : null;
  const running = game.status === 'running' && current;
  const winner = game.winnerId ? game.players[game.winnerId] : null;
  const latest = game.recentEvents[game.recentEvents.length - 1];
  const limit = game.phase === 'auction' ? game.config.auctionTimeoutSeconds : game.config.turnTimeoutSeconds;
  const pct = countdownSeconds !== null && limit > 0 ? Math.max(0, Math.min(1, countdownSeconds / limit)) : null;

  return (
    <section className="turn" aria-label="Current turn">
      <h1 className="turn-table">
        {game.name}
        <span className="turn-count">
          {replaySeq !== null ? `Replaying event ${replaySeq}` : `Turn ${game.turnNumber}`}
        </span>
      </h1>

      {running ? (
        <p className="turn-line">
          <span className="turn-token" style={{ backgroundColor: current.color }}>
            <PieceSvg piece={current.piece} size={15} />
          </span>
          <span>
            <strong>{current.name}</strong> {turnSentence(game, current)}
          </span>
        </p>
      ) : (
        <p className="turn-line">
          {winner ? (
            <span className="turn-token" style={{ backgroundColor: winner.color }}>
              <PieceSvg piece={winner.piece} size={15} />
            </span>
          ) : (
            <span className="turn-token turn-token-empty" aria-hidden="true" />
          )}
          {winner && (game.status === 'finished' || game.status === 'archived') ? (
            <span><strong>{winner.name}</strong> won after {game.turnNumber} turns.</span>
          ) : (
            <span>{statusSentence(game)}</span>
          )}
        </p>
      )}

      {running && pct !== null && (
        <div className={`turn-timer ${countdownSeconds !== null && countdownSeconds <= 10 ? 'turn-timer-low' : ''}`}>
          <div className="turn-timer-bar" style={{ width: `${pct * 100}%` }} />
          <span className="turn-timer-text">{countdownSeconds}s left</span>
        </div>
      )}

      {latest && <p className="turn-latest">{latest.summary}</p>}
    </section>
  );
}
