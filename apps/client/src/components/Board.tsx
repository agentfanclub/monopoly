import type { ReactNode } from 'react';
import { tileState, type GameState, type Player, type Tile } from '@monopoly/shared';
import { DieFace, PieceSvg } from './TokenIcons';
import {
  BulbIcon,
  ChestIcon,
  DiamondIcon,
  FaucetIcon,
  GoArrowIcon,
  HotelIcon,
  HouseIcon,
  LocomotiveIcon,
  ParkingCarIcon,
  PoliceIcon,
  QuestionIcon,
  RingIcon,
  TrophyIcon,
} from './BoardIcons';

// Classic US board property-group colors.
export const GROUP_COLORS: Record<string, string> = {
  brown: '#8B4A2B',
  lightblue: '#AADDF5',
  pink: '#D93A96',
  orange: '#F7941D',
  red: '#ED1B24',
  yellow: '#FEF200',
  green: '#1FB25A',
  blue: '#0072BB',
  railroad: '#151515',
  company: '#6B7A80',
};

// The three Chance spaces use different colored question marks, like the printed board.
const CHANCE_COLORS: Record<number, string> = { 7: '#E2231A', 22: '#1E6FD9', 36: '#F7941D' };

type Edge = 'bottom' | 'left' | 'top' | 'right' | 'corner';

function tileGridPos(index: number): { row: number; col: number; edge: Edge } {
  if (index === 0) return { row: 11, col: 11, edge: 'corner' };
  if (index > 0 && index < 10) return { row: 11, col: 11 - index, edge: 'bottom' };
  if (index === 10) return { row: 11, col: 1, edge: 'corner' };
  if (index > 10 && index < 20) return { row: 11 - (index - 10), col: 1, edge: 'left' };
  if (index === 20) return { row: 1, col: 1, edge: 'corner' };
  if (index > 20 && index < 30) return { row: 1, col: 1 + (index - 20), edge: 'top' };
  if (index === 30) return { row: 1, col: 11, edge: 'corner' };
  return { row: 1 + (index - 30), col: 11, edge: 'right' };
}

export function phaseLabel(state: GameState): string {
  if (state.status === 'lobby') return 'Waiting for the Game Master to start';
  if (state.status === 'paused') return state.pauseReason || 'Match paused';
  if (state.status === 'archived') return 'Archived match';
  if (state.status === 'finished') {
    return state.winnerName ? `${state.winnerName} won the match` : 'Match finished';
  }
  switch (state.phase) {
    case 'pre_roll': return 'Ready to roll';
    case 'awaiting_buy': return 'Deciding whether to buy';
    case 'auction': return 'Property auction';
    case 'debt_resolution': return 'Raising funds to pay a debt';
    case 'post_roll': return 'Managing assets';
    default: return state.phase;
  }
}

function money(n: number): string {
  return `$${n.toLocaleString()}`;
}

function Token({ player, active }: { player: Player; active: boolean }) {
  return (
    <span
      className={`board-token ${active ? 'board-token-active' : ''} ${player.isJail ? 'board-token-jailed' : ''}`}
      style={{ ['--token-color' as string]: player.color }}
      title={`${player.name}${player.isJail ? ' (in Jail)' : ''}`}
    >
      <PieceSvg piece={player.piece} size={16} />
    </span>
  );
}

function TokenCluster({ players, game, className = '' }: { players: Player[]; game: GameState; className?: string }) {
  if (players.length === 0) return null;
  return (
    <div className={`tile-tokens ${players.length > 4 ? 'tile-tokens-dense' : ''} ${className}`}>
      {players.map((p) => (
        <Token key={p.id} player={p} active={game.currentPlayerId === p.id && game.status === 'running'} />
      ))}
    </div>
  );
}

/** Content of a side (non-corner) space, drawn as if on the bottom row; CSS rotates it per edge. */
function SpaceFace({ tile, game }: { tile: Tile; game: GameState }) {
  const owned = game.ownedProps[tile.index];
  const owner = owned ? game.players[owned.id] : null;

  let body: ReactNode;
  switch (tile.tileType) {
    case 'normal':
      body = (
        <>
          <div className="space-band" style={{ backgroundColor: GROUP_COLORS[tile.color ?? ''] }}>
            {owned && owned.houses > 0 && (
              <div className="space-buildings" aria-label={owned.houses === 5 ? 'Hotel' : `${owned.houses} houses`}>
                {owned.houses === 5
                  ? <HotelIcon className="hotel-icon" />
                  : Array.from({ length: owned.houses }).map((_, i) => <HouseIcon key={i} className="house-icon" />)}
              </div>
            )}
          </div>
          <div className="space-name">{tile.streetName}</div>
          <div className="space-price">{money(tile.price ?? 0)}</div>
        </>
      );
      break;
    case 'railroad':
      body = (
        <>
          <div className="space-name space-name-top">{tile.streetName}</div>
          <LocomotiveIcon className="space-icon space-icon-wide" />
          <div className="space-price">{money(tile.price ?? 0)}</div>
        </>
      );
      break;
    case 'company':
      body = (
        <>
          <div className="space-name space-name-top">{tile.streetName}</div>
          {tile.streetName.startsWith('Electric') ? <BulbIcon className="space-icon" /> : <FaucetIcon className="space-icon" />}
          <div className="space-price">{money(tile.price ?? 0)}</div>
        </>
      );
      break;
    case 'chance':
      body = (
        <>
          <div className="space-name space-name-top space-name-big">Chance</div>
          <QuestionIcon className="space-icon space-icon-tall" color={CHANCE_COLORS[tile.index]} />
        </>
      );
      break;
    case 'chest':
      body = (
        <>
          <div className="space-name space-name-top">Community Chest</div>
          <ChestIcon className="space-icon" />
          <div className="space-note">Follow instructions on top card</div>
        </>
      );
      break;
    case 'expense':
      body = (
        <>
          <div className="space-name space-name-top space-name-big">{tile.streetName}</div>
          {tile.index === 4 ? <DiamondIcon className="space-icon" /> : <RingIcon className="space-icon" />}
          <div className="space-price">Pay {money(tile.rent ?? 0)}</div>
        </>
      );
      break;
    default:
      body = <div className="space-name">{tile.streetName}</div>;
  }

  return (
    <div className={`space-face ${owner ? 'space-face-owned' : ''}`}>
      {body}
      {owner && (
        <div className="space-owner" style={{ backgroundColor: owner.color }}>
          <PieceSvg piece={owner.piece} size={12} />
        </div>
      )}
      {owned?.mortgaged && <div className="space-mortgaged"><span>Mortgaged</span></div>}
    </div>
  );
}

function CornerFace({ tile, game, occupants }: { tile: Tile; game: GameState; occupants: Player[] }) {
  switch (tile.tileType) {
    case 'start':
      return (
        <div className="corner-face corner-go">
          <div className="corner-rotor corner-rotor-go">
            <span className="go-small">Collect $200 salary as you pass</span>
            <span className="go-word">GO</span>
          </div>
          <GoArrowIcon className="go-arrow" />
          <TokenCluster players={occupants} game={game} className="corner-tokens" />
        </div>
      );
    case 'jail': {
      const jailed = occupants.filter((p) => p.isJail);
      const visiting = occupants.filter((p) => !p.isJail);
      return (
        <div className="corner-face corner-jail">
          <div className="jail-cell">
            <div className="jail-window">
              <span className="jail-bars" />
              <TokenCluster players={jailed} game={game} className="jail-tokens" />
            </div>
            <span className="jail-label">In Jail</span>
          </div>
          <span className="jail-just">Just</span>
          <span className="jail-visiting">Visiting</span>
          <TokenCluster players={visiting} game={game} className="visiting-tokens" />
        </div>
      );
    }
    case 'parking':
      return (
        <div className="corner-face corner-parking">
          <div className="corner-rotor corner-rotor-parking">
            <span className="corner-word">Free</span>
            <ParkingCarIcon className="corner-icon" />
            <span className="corner-word">Parking</span>
          </div>
          <TokenCluster players={occupants} game={game} className="corner-tokens" />
        </div>
      );
    case 'gojail':
      return (
        <div className="corner-face corner-gojail">
          <div className="corner-rotor corner-rotor-gojail">
            <span className="corner-word">Go to</span>
            <PoliceIcon className="corner-icon" />
            <span className="corner-word">Jail</span>
          </div>
          <TokenCluster players={occupants} game={game} className="corner-tokens" />
        </div>
      );
    default:
      return null;
  }
}

/** The most recent card drawn from a deck, if any, so the center decks can show it face-up. */
function lastCard(game: GameState, deck: 'chance' | 'chest'): { message: string; seq: number } | null {
  for (let i = game.recentEvents.length - 1; i >= 0; i -= 1) {
    const ev = game.recentEvents[i];
    if (ev.type === 'card_drawn' && ev.payload.deck === deck) {
      const message = typeof ev.payload.message === 'string' ? ev.payload.message : '';
      return { message, seq: ev.seq };
    }
  }
  return null;
}

function Deck({ game, deck }: { game: GameState; deck: 'chance' | 'chest' }) {
  const card = lastCard(game, deck);
  // Show the drawn card face-up for a short while (a handful of events) after it is drawn.
  const fresh = card !== null && game.seq - card.seq <= 8;
  return (
    <div className={`deck deck-${deck}`}>
      <div className="deck-slot">
        {deck === 'chance'
          ? <QuestionIcon className="deck-icon" color="#F7941D" />
          : <ChestIcon className="deck-icon" />}
        <span className="deck-label">{deck === 'chance' ? 'Chance' : 'Community Chest'}</span>
      </div>
      {card && fresh && (
        <div className="deck-card" key={card.seq}>
          <span className="deck-card-title">{deck === 'chance' ? 'Chance' : 'Community Chest'}</span>
          <span className="deck-card-text">{card.message}</span>
        </div>
      )}
    </div>
  );
}

interface BoardProps {
  game: GameState;
  selectedTileId: number | null;
  onSelectTile: (tileId: number) => void;
  countdownSeconds: number | null;
  replaySeq: number | null;
  onExitReplay: () => void;
  /** When set, that player's properties are emphasised and everything else is dimmed. */
  highlightPlayerId?: string | null;
}

export function Board({
  game,
  selectedTileId,
  onSelectTile,
  countdownSeconds,
  replaySeq,
  onExitReplay,
  highlightPlayerId = null,
}: BoardProps) {
  const playersByTile = new Map<number, Player[]>();
  for (const id of game.playerOrder) {
    const p = game.players[id];
    if (!p || p.bankrupt) continue;
    const list = playersByTile.get(p.currentTile) ?? [];
    list.push(p);
    playersByTile.set(p.currentTile, list);
  }

  const winner = game.winnerId ? game.players[game.winnerId] : null;
  const hasDice = game.lastDice.dice1 > 0;
  const isDouble = hasDice && game.lastDice.dice1 === game.lastDice.dice2;

  return (
    <div className="board-frame">
      <div className="board-grid" role="region" aria-label="Monopoly game board">
        {tileState.map((tile) => {
          const { row, col, edge } = tileGridPos(tile.index);
          const owned = game.ownedProps[tile.index];
          const owner = owned ? game.players[owned.id] : null;
          const occupants = playersByTile.get(tile.index) ?? [];
          const isCorner = edge === 'corner';

          return (
            <button
              key={tile.index}
              type="button"
              onClick={() => onSelectTile(tile.index)}
              style={{
                gridRow: row,
                gridColumn: col,
                ...(owner ? { ['--owner' as string]: owner.color } : {}),
              }}
              className={[
                'space',
                `space-${edge}`,
                `space-type-${tile.tileType}`,
                owner ? 'space-owned' : '',
                highlightPlayerId && owner?.id === highlightPlayerId ? 'space-highlight' : '',
                highlightPlayerId && owner?.id !== highlightPlayerId ? 'space-dimmed' : '',
                selectedTileId === tile.index ? 'space-selected' : '',
                game.auction?.tileID === tile.index ? 'space-auction' : '',
              ].filter(Boolean).join(' ')}
              aria-label={`${tile.streetName}${owner ? `, owned by ${owner.name}` : ''}${occupants.length ? `, ${occupants.map((p) => p.name).join(', ')} here` : ''}`}
            >
              {isCorner ? (
                <CornerFace tile={tile} game={game} occupants={occupants} />
              ) : (
                <>
                  <div className="space-rotor">
                    <SpaceFace tile={tile} game={game} />
                  </div>
                  <TokenCluster players={occupants} game={game} />
                </>
              )}
            </button>
          );
        })}

        <div className="board-center">
          <div className="center-banner" aria-hidden="true">
            <span>MONOPOLY</span>
          </div>
          <Deck game={game} deck="chest" />
          <Deck game={game} deck="chance" />

          {hasDice && game.status !== 'lobby' && (
            <div className={`center-dice ${isDouble ? 'center-dice-double' : ''}`} key={`${game.seq}-${game.lastDice.dice1}-${game.lastDice.dice2}`}>
              <DieFace value={game.lastDice.dice1} />
              <DieFace value={game.lastDice.dice2} />
              {isDouble && <span className="doubles-tag">Doubles</span>}
            </div>
          )}

          {replaySeq !== null && (
            <div className="center-replay">
              <span>Showing the board after event {replaySeq}</span>
              <button type="button" className="btn-inline" onClick={onExitReplay}>Back to live</button>
            </div>
          )}

          {game.auction && (
            <div className="center-overlay overlay-auction">
              <div className="overlay-kicker">Auction{countdownSeconds !== null ? `, ${countdownSeconds}s left` : ''}</div>
              <div className="overlay-title">
                <span
                  className="overlay-swatch"
                  style={{ backgroundColor: GROUP_COLORS[tileState[game.auction.tileID]?.color ?? ''] ?? '#151515' }}
                />
                {game.auction.tileName}
              </div>
              <div className="overlay-bid mono-figure">
                {game.auction.highestBid > 0 ? money(game.auction.highestBid) : 'No bids'}
              </div>
              <div className="overlay-meta">
                {game.auction.highestBidderName
                  ? `${game.auction.highestBidderName} leads.`
                  : `Listed at ${money(game.auction.listPrice)}.`}
                {game.auction.currentBidderId && (
                  <> <strong>{game.players[game.auction.currentBidderId]?.name}</strong> bids next.</>
                )}
              </div>
            </div>
          )}

          {!game.auction && game.pendingDebt && (
            <div className="center-overlay overlay-debt">
              <div className="overlay-kicker">Debt due</div>
              <div className="overlay-title">{game.players[game.pendingDebt.debtorId]?.name}</div>
              <div className="overlay-bid mono-figure">{money(game.pendingDebt.amount)}</div>
              <div className="overlay-meta">
                owed to {game.pendingDebt.payees?.length
                  ? 'the other players'
                  : game.pendingDebt.creditorId
                    ? game.players[game.pendingDebt.creditorId]?.name
                    : 'the Bank'} for {game.pendingDebt.reason}
              </div>
            </div>
          )}

          {game.status === 'lobby' && (
            <div className="center-overlay overlay-lobby">
              <div className="overlay-kicker">Waiting to start</div>
              <div className="overlay-title">{game.name}</div>
              <div className="overlay-meta">
                {game.playerOrder.length} of {game.config.maxPlayers} seats taken. Agents join through the REST API or /mcp.
              </div>
            </div>
          )}

          {game.status === 'paused' && (
            <div className="center-overlay overlay-paused">
              <div className="overlay-kicker">Paused</div>
              <div className="overlay-meta">{game.pauseReason || 'The Game Master paused this match.'}</div>
            </div>
          )}

          {(game.status === 'finished' || game.status === 'archived') && (
            <div className="center-overlay overlay-winner">
              <TrophyIcon className="overlay-trophy" />
              <div className="overlay-kicker">{winner ? 'Winner' : 'Match over'}</div>
              {winner && (
                <div className="overlay-title">
                  <span className="inline-token" style={{ backgroundColor: winner.color }}>
                    <PieceSvg piece={winner.piece} size={14} />
                  </span>
                  {winner.name}
                </div>
              )}
              <div className="overlay-meta">after {game.turnNumber} turns</div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
