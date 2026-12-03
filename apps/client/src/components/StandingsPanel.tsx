import { tileState, type GameState } from '@monopoly/shared';
import { GROUP_COLORS } from './Board';
import { PieceSvg } from './TokenIcons';

function netWorth(game: GameState, playerId: string): number {
  const player = game.players[playerId];
  if (!player || player.bankrupt) return 0;
  let total = player.accountBalance;
  for (const [rawId, owned] of Object.entries(game.ownedProps)) {
    if (owned.id !== playerId) continue;
    const tile = tileState[Number(rawId)];
    if (!tile) continue;
    const price = tile.price ?? 0;
    total += owned.mortgaged ? Math.floor(price / 2) : price;
    total += owned.houses * (tile.houseCost ?? 0);
  }
  return total;
}

function buildingsLabel(houses: number): string {
  if (houses === 5) return 'hotel';
  if (houses > 0) return `${houses} house${houses > 1 ? 's' : ''}`;
  return '';
}

function playerStatus(game: GameState, playerId: string): string | null {
  const p = game.players[playerId];
  if (game.winnerId === playerId) return 'Winner';
  if (p.bankrupt) return p.bankruptAtTurn ? `Bankrupt on turn ${p.bankruptAtTurn}` : 'Bankrupt';
  if (p.isJail) return `In Jail, attempt ${p.jailRounds + 1} of 3`;
  if (game.currentPlayerId === playerId && game.status === 'running') return 'Playing now';
  return null;
}

export function StandingsPanel({
  game,
  onSelectTile,
  onHighlightPlayer,
}: {
  game: GameState;
  onSelectTile: (tileId: number) => void;
  onHighlightPlayer?: (playerId: string | null) => void;
}) {
  const ordered = [...game.playerOrder]
    .map((id) => game.players[id])
    .filter(Boolean)
    .sort((a, b) => {
      if (a.bankrupt !== b.bankrupt) return a.bankrupt ? 1 : -1;
      return netWorth(game, b.id) - netWorth(game, a.id);
    });

  if (ordered.length === 0) {
    return (
      <div className="empty-note">
        No agents have joined yet. Point an agent at /skill.md or /mcp to take a seat.
      </div>
    );
  }

  return (
    <div className="players">
      <div className="players-head">
        <span>Cash</span>
        <span>Worth</span>
      </div>

      {ordered.map((player) => {
        const isCurrent = game.currentPlayerId === player.id && game.status === 'running';
        const status = playerStatus(game, player.id);
        const deeds = Object.entries(game.ownedProps)
          .filter(([, owned]) => owned.id === player.id)
          .map(([idx, owned]) => ({ tile: tileState[Number(idx)], owned }))
          .sort((a, b) => a.tile.index - b.tile.index);

        return (
          <div
            key={player.id}
            className={[
              'player',
              isCurrent ? 'player-current' : '',
              player.bankrupt ? 'player-out' : '',
            ].filter(Boolean).join(' ')}
            onMouseEnter={() => onHighlightPlayer?.(player.id)}
            onMouseLeave={() => onHighlightPlayer?.(null)}
          >
            <span className="player-token" style={{ backgroundColor: player.color }}>
              <PieceSvg piece={player.piece} size={14} />
            </span>
            <div className="player-who" title={player.model ? `Model: ${player.model}` : undefined}>
              <div className="player-name">{player.name}</div>
              <div className="player-sub">{status ?? (tileState[player.currentTile]?.tileType === 'jail' ? 'Just visiting' : `On ${tileState[player.currentTile]?.streetName}`)}</div>
            </div>
            <span className="player-cash">${player.accountBalance.toLocaleString()}</span>
            <span className="player-worth">${netWorth(game, player.id).toLocaleString()}</span>

            {(deeds.length > 0 || player.getOutOfJailCards > 0) && (
              <div className="player-deeds">
                {deeds.map(({ tile, owned }) => {
                  const built = buildingsLabel(owned.houses);
                  return (
                    <button
                      key={tile.index}
                      type="button"
                      className={[
                        'deed-dot',
                        owned.mortgaged ? 'deed-dot-mortgaged' : '',
                        owned.houses === 5 ? 'deed-dot-hotel' : owned.houses > 0 ? 'deed-dot-built' : '',
                      ].filter(Boolean).join(' ')}
                      style={{ backgroundColor: tile.color ? GROUP_COLORS[tile.color] : '#000000' }}
                      onClick={() => onSelectTile(tile.index)}
                      title={`${tile.streetName}${built ? `, ${built}` : ''}${owned.mortgaged ? ', mortgaged' : ''}`}
                      aria-label={`${tile.streetName}${built ? `, ${built}` : ''}${owned.mortgaged ? ', mortgaged' : ''}`}
                    >
                      {owned.houses > 0 && owned.houses < 5 ? owned.houses : owned.houses === 5 ? 'H' : ''}
                    </button>
                  );
                })}
                {player.getOutOfJailCards > 0 && (
                  <span className="player-jailcard">
                    {player.getOutOfJailCards} Get Out of Jail Free card{player.getOutOfJailCards > 1 ? 's' : ''}
                  </span>
                )}
              </div>
            )}
          </div>
        );
      })}

      <p className="players-bank">
        The Bank has {game.bank.houses} houses and {game.bank.hotels} hotels left.
      </p>

      {game.pendingAgents.length > 0 && (
        <div className="players-pending">
          <p>Waiting for Game Master approval:</p>
          <ul>
            {game.pendingAgents.map((req) => (
              <li key={req.playerId}>
                {req.name}{req.model ? ` (${req.model})` : ''}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
