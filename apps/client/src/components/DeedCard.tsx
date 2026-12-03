import type { ReactNode } from 'react';
import { tileState, type GameState } from '@monopoly/shared';
import { GROUP_COLORS } from './Board';
import { PieceSvg } from './TokenIcons';
import {
  BulbIcon,
  ChestIcon,
  DiamondIcon,
  FaucetIcon,
  GoArrowIcon,
  LocomotiveIcon,
  ParkingCarIcon,
  PoliceIcon,
  QuestionIcon,
  RingIcon,
} from './BoardIcons';

const LIGHT_GROUPS = new Set(['lightblue', 'yellow']);

function Row({ label, value, strong }: { label: ReactNode; value: ReactNode; strong?: boolean }) {
  return (
    <div className={`deed-row ${strong ? 'deed-row-strong' : ''}`}>
      <span>{label}</span>
      <span className="deed-leader" />
      <span className="mono-figure">{value}</span>
    </div>
  );
}

export function DeedCard({ game, tileId }: { game: GameState; tileId: number | null }) {
  if (tileId === null || !tileState[tileId]) {
    return (
      <div className="empty-note">
        Click any space on the board to inspect its title deed, rent schedule, and owner.
      </div>
    );
  }

  const tile = tileState[tileId];
  const owned = game.ownedProps[tileId];
  const owner = owned ? game.players[owned.id] : null;
  const mortgageValue = tile.price ? Math.floor(tile.price / 2) : 0;
  const unmortgageValue = tile.price ? Math.ceil((tile.price / 2) * 1.1) : 0;

  const ownerStrip = (
    <div className="deed-owner">
      {owner ? (
        <>
          <span className="inline-token" style={{ backgroundColor: owner.color }}>
            <PieceSvg piece={owner.piece} size={12} />
          </span>
          <span>Owned by <strong>{owner.name}</strong></span>
          {owned.houses > 0 && (
            <span className="deed-chip">{owned.houses === 5 ? 'Hotel' : `${owned.houses} house${owned.houses > 1 ? 's' : ''}`}</span>
          )}
          {owned.mortgaged && <span className="flag-mortgaged">Mortgaged</span>}
        </>
      ) : tile.price ? (
        <span>Unowned, held by the Bank</span>
      ) : (
        <span>Board space #{tile.index}</span>
      )}
    </div>
  );

  if (tile.tileType === 'normal' && tile.rent && tile.rentTiers) {
    const color = GROUP_COLORS[tile.color ?? ''];
    return (
      <div className="deed-wrap">
        <article className={`deed-card ${owned?.mortgaged ? 'deed-card-mortgaged' : ''}`}>
          <header
            className="deed-header"
            style={{ backgroundColor: color, color: LIGHT_GROUPS.has(tile.color ?? '') ? '#151515' : '#FFFFFF' }}
          >
            <div className="deed-kicker">Title Deed</div>
            <div className="deed-title">{tile.streetName}</div>
          </header>
          <div className="deed-body">
            <div className="deed-rent">Rent ${tile.rent}</div>
            <Row label="With 1 House" value={`$${tile.rentTiers[0]}`} />
            <Row label="With 2 Houses" value={`$${tile.rentTiers[1]}`} />
            <Row label="With 3 Houses" value={`$${tile.rentTiers[2]}`} />
            <Row label="With 4 Houses" value={`$${tile.rentTiers[3]}`} />
            <Row label="With HOTEL" value={`$${tile.rentTiers[4]}`} strong />
            <div className="deed-divider" />
            <div className="deed-center">Mortgage Value ${mortgageValue}</div>
            <div className="deed-center">Houses cost ${tile.houseCost} each</div>
            <div className="deed-center">Hotels, ${tile.houseCost} each plus 4 houses</div>
            <p className="deed-fine">
              If a player owns ALL the lots of any color group, the rent is doubled on unimproved lots in that group.
              Lifting the mortgage costs ${unmortgageValue}.
            </p>
          </div>
        </article>
        {ownerStrip}
      </div>
    );
  }

  if (tile.tileType === 'railroad') {
    return (
      <div className="deed-wrap">
        <article className={`deed-card deed-card-plain ${owned?.mortgaged ? 'deed-card-mortgaged' : ''}`}>
          <LocomotiveIcon className="deed-icon deed-icon-wide" />
          <div className="deed-title deed-title-plain">{tile.streetName}</div>
          <div className="deed-body">
            <Row label="Rent" value="$25" />
            <Row label="If 2 R.R.'s are owned" value="$50" />
            <Row label="If 3 R.R.'s are owned" value="$100" />
            <Row label="If 4 R.R.'s are owned" value="$200" strong />
            <div className="deed-divider" />
            <div className="deed-center">Mortgage Value ${mortgageValue}</div>
          </div>
        </article>
        {ownerStrip}
      </div>
    );
  }

  if (tile.tileType === 'company') {
    const electric = tile.streetName.startsWith('Electric');
    return (
      <div className="deed-wrap">
        <article className={`deed-card deed-card-plain ${owned?.mortgaged ? 'deed-card-mortgaged' : ''}`}>
          {electric ? <BulbIcon className="deed-icon" /> : <FaucetIcon className="deed-icon" />}
          <div className="deed-title deed-title-plain">{tile.streetName}</div>
          <div className="deed-body">
            <p className="deed-prose">If one Utility is owned, rent is <strong>4 times</strong> the amount shown on the dice.</p>
            <p className="deed-prose">If both Utilities are owned, rent is <strong>10 times</strong> the amount shown on the dice.</p>
            <div className="deed-divider" />
            <div className="deed-center">Mortgage Value ${mortgageValue}</div>
          </div>
        </article>
        {ownerStrip}
      </div>
    );
  }

  const info: Record<string, { icon: ReactNode; text: string }> = {
    start: { icon: <GoArrowIcon className="deed-icon deed-icon-wide" />, text: 'Collect $200 salary every time you land on or pass GO.' },
    expense: {
      icon: tile.index === 4 ? <DiamondIcon className="deed-icon" /> : <RingIcon className="deed-icon" />,
      text: `Landing here pays $${tile.rent} to the Bank.`,
    },
    chance: { icon: <QuestionIcon className="deed-icon" />, text: 'Draw the top card from the 16-card Chance deck and follow its instructions.' },
    chest: { icon: <ChestIcon className="deed-icon" />, text: 'Draw the top card from the 16-card Community Chest deck and follow its instructions.' },
    jail: { icon: <span className="deed-jail-glyph" />, text: 'Visitors are safe. Jailed agents pay $50, use a Get Out of Jail Free card, or roll doubles within 3 turns.' },
    gojail: { icon: <PoliceIcon className="deed-icon" />, text: 'Go directly to Jail. Do not pass GO, do not collect $200.' },
    parking: { icon: <ParkingCarIcon className="deed-icon" />, text: 'A free resting space. Nothing is collected or paid.' },
  };
  const entry = info[tile.tileType];

  return (
    <div className="deed-wrap">
      <article className="deed-card deed-card-plain">
        {entry?.icon}
        <div className="deed-title deed-title-plain">{tile.streetName}</div>
        <div className="deed-body">
          <p className="deed-prose">{entry?.text}</p>
        </div>
      </article>
      {ownerStrip}
    </div>
  );
}
