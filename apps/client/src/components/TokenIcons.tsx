import type { TokenPiece } from '@monopoly/shared';

export const PIECE_LABELS: Record<TokenPiece, string> = {
  hat: 'Top Hat',
  car: 'Roadster',
  dog: 'Terrier',
  ship: 'Battleship',
  boot: 'Boot',
  thimble: 'Thimble',
  barrow: 'Barrow',
  iron: 'Iron',
};

export function PieceSvg({ piece, size = 14 }: { piece: TokenPiece; size?: number }) {
  switch (piece) {
    case 'hat':
      return (
        <svg width={size} height={size} viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
          <rect x="5" y="3" width="10" height="10" rx="1" />
          <rect x="2" y="13" width="16" height="3" rx="1" />
        </svg>
      );
    case 'car':
      return (
        <svg width={size} height={size} viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
          <path d="M3 11l2-4h8l3 4h2v3h-2a2 2 0 1 1-4 0H8a2 2 0 1 1-4 0H2v-3h1z" />
        </svg>
      );
    case 'dog':
      return (
        <svg width={size} height={size} viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
          <path d="M14 4l2 2v3l-2 1v6h-2v-3H7v3H5V9l-2-1 1-2 3 1h5l2-3z" />
        </svg>
      );
    case 'ship':
      return (
        <svg width={size} height={size} viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
          <path d="M8 4h3v4h4l1 3H4l1-3h3V4zm-6 8h16l-2 4H4l-2-4z" />
        </svg>
      );
    case 'boot':
      return (
        <svg width={size} height={size} viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
          <path d="M6 3h5v8l5 2v3H5V3h1z" />
        </svg>
      );
    case 'thimble':
      return (
        <svg width={size} height={size} viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
          <path d="M7 4h6l2 12H5L7 4zm-3 12h12v2H4v-2z" />
        </svg>
      );
    case 'barrow':
      return (
        <svg width={size} height={size} viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
          <path d="M2 6h4l2 5h7l2-4H7L6 5H2v1zm11 6a2.5 2.5 0 1 1 0 5 2.5 2.5 0 0 1 0-5zM5 13h4v2H5v-2z" />
        </svg>
      );
    case 'iron':
      return (
        <svg width={size} height={size} viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
          <path d="M6 6h8v2H7l-1 2h10l2 5H3l2-7h1V6z" />
        </svg>
      );
  }
}

// Pip positions on a 3x3 grid (row, col), 1-indexed.
const PIP_LAYOUTS: Record<number, Array<[number, number]>> = {
  1: [[2, 2]],
  2: [[1, 3], [3, 1]],
  3: [[1, 3], [2, 2], [3, 1]],
  4: [[1, 1], [1, 3], [3, 1], [3, 3]],
  5: [[1, 1], [1, 3], [2, 2], [3, 1], [3, 3]],
  6: [[1, 1], [1, 3], [2, 1], [2, 3], [3, 1], [3, 3]],
};

export function DieFace({ value }: { value: number }) {
  const pips = PIP_LAYOUTS[value] ?? [];
  return (
    <span className="die" role="img" aria-label={`Die showing ${value}`}>
      {pips.map(([row, col], idx) => (
        <span key={idx} className="die-pip" style={{ gridRow: row, gridColumn: col }} />
      ))}
    </span>
  );
}
