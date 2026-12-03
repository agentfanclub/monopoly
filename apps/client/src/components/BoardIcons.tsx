// Hand-drawn SVG glyphs for board spaces. All icons use a 0 0 64 64 viewBox and scale to
// their container, so the board can size them with container-query units.

type IconProps = { className?: string };

export function LocomotiveIcon({ className }: IconProps) {
  return (
    <svg className={className} viewBox="0 0 64 64" aria-hidden="true">
      <g fill="#151515">
        <rect x="6" y="20" width="10" height="6" rx="1" />
        <rect x="8" y="12" width="6" height="9" />
        <rect x="4" y="26" width="38" height="14" rx="2" />
        <rect x="34" y="14" width="22" height="26" rx="2" />
        <rect x="31" y="10" width="28" height="5" rx="1.5" />
        <path d="M2 40h56v4H6l-4 6z" />
        <circle cx="14" cy="50" r="6" />
        <circle cx="30" cy="50" r="6" />
        <circle cx="48" cy="49" r="8" />
      </g>
      <rect x="39" y="18" width="12" height="9" rx="1" fill="#FBF8EF" />
      <g fill="#FBF8EF">
        <circle cx="14" cy="50" r="2" />
        <circle cx="30" cy="50" r="2" />
        <circle cx="48" cy="49" r="3" />
      </g>
    </svg>
  );
}

export function BulbIcon({ className }: IconProps) {
  return (
    <svg className={className} viewBox="0 0 64 64" aria-hidden="true">
      <g stroke="#151515" strokeWidth="2.5" strokeLinecap="round">
        <line x1="32" y1="2" x2="32" y2="8" />
        <line x1="12" y1="10" x2="16" y2="14" />
        <line x1="52" y1="10" x2="48" y2="14" />
        <line x1="4" y1="28" x2="10" y2="28" />
        <line x1="54" y1="28" x2="60" y2="28" />
      </g>
      <path
        d="M32 12c-9 0-16 7-16 16 0 6 3 10 6 13 2 2 3 4 3 7h14c0-3 1-5 3-7 3-3 6-7 6-13 0-9-7-16-16-16z"
        fill="#FFE14D"
        stroke="#151515"
        strokeWidth="2.5"
      />
      <path d="M27 40c0-6 2-10 5-14 3 4 5 8 5 14" fill="none" stroke="#151515" strokeWidth="1.8" />
      <rect x="24" y="48" width="16" height="5" rx="1.5" fill="#9AA3A8" stroke="#151515" strokeWidth="2" />
      <rect x="25" y="53" width="14" height="5" rx="1.5" fill="#9AA3A8" stroke="#151515" strokeWidth="2" />
      <rect x="28" y="58" width="8" height="4" rx="2" fill="#151515" />
    </svg>
  );
}

export function FaucetIcon({ className }: IconProps) {
  return (
    <svg className={className} viewBox="0 0 64 64" aria-hidden="true">
      <rect x="22" y="6" width="20" height="5" rx="2.5" fill="#151515" />
      <rect x="30" y="10" width="4" height="8" fill="#151515" />
      <path d="M4 20h34c8 0 12 5 12 12v4H40v-4c0-1-1-2-2-2H4z" fill="#151515" />
      <rect x="2" y="17" width="6" height="16" rx="1" fill="#151515" />
      <path d="M45 42c0 0-5 7-5 11a5 5 0 0 0 10 0c0-4-5-11-5-11z" fill="#2E8FD8" stroke="#151515" strokeWidth="1.5" />
      <path d="M45 58c-1.5 0-3-1-3-3" stroke="#FFFFFF" strokeWidth="1.5" fill="none" strokeLinecap="round" />
    </svg>
  );
}

export function ChestIcon({ className }: IconProps) {
  return (
    <svg className={className} viewBox="0 0 64 64" aria-hidden="true">
      <path d="M8 26c0-10 10-16 24-16s24 6 24 16z" fill="#3D8ED8" stroke="#151515" strokeWidth="2.5" />
      <rect x="8" y="26" width="48" height="28" rx="2" fill="#5FB0F0" stroke="#151515" strokeWidth="2.5" />
      <rect x="8" y="26" width="48" height="6" fill="#2D6FAE" stroke="#151515" strokeWidth="2.5" />
      <rect x="15" y="14" width="5" height="40" fill="#C8A040" stroke="#151515" strokeWidth="1.5" />
      <rect x="44" y="14" width="5" height="40" fill="#C8A040" stroke="#151515" strokeWidth="1.5" />
      <rect x="27" y="29" width="10" height="11" rx="1.5" fill="#E8C35A" stroke="#151515" strokeWidth="2" />
      <circle cx="32" cy="34" r="1.8" fill="#151515" />
      <path d="M22 10l4-6 4 5 4-6 4 6 4-5 2 6" fill="#F2D15C" stroke="#151515" strokeWidth="1.5" strokeLinejoin="round" />
    </svg>
  );
}

export function QuestionIcon({ className, color = '#E2231A' }: IconProps & { color?: string }) {
  const d = 'M17 21C17 11 24 6 32.5 6S48 11.5 48 19.5c0 7.5-5 10.5-9.5 13.5C35.5 35 34 37 34 41.5V44';
  return (
    <svg className={className} viewBox="0 0 64 64" aria-hidden="true">
      <path d={d} fill="none" stroke="#151515" strokeWidth="13" strokeLinecap="round" strokeLinejoin="round" />
      <path d={d} fill="none" stroke={color} strokeWidth="8" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx="34" cy="55" r="6.5" fill="#151515" />
      <circle cx="34" cy="55" r="4" fill={color} />
    </svg>
  );
}

export function DiamondIcon({ className }: IconProps) {
  return (
    <svg className={className} viewBox="0 0 64 64" aria-hidden="true">
      <path d="M32 6l20 26-20 26-20-26z" fill="#151515" />
      <path d="M32 14l14 18-14 18-14-18z" fill="none" stroke="#FBF8EF" strokeWidth="1.6" />
    </svg>
  );
}

export function RingIcon({ className }: IconProps) {
  return (
    <svg className={className} viewBox="0 0 64 64" aria-hidden="true">
      <circle cx="32" cy="40" r="17" fill="none" stroke="#C99A2E" strokeWidth="6" />
      <circle cx="32" cy="40" r="17" fill="none" stroke="#151515" strokeWidth="1.5" />
      <circle cx="32" cy="40" r="11" fill="none" stroke="#151515" strokeWidth="1.5" />
      <path d="M22 14h20l6 7-16 12-16-12z" fill="#BFE6F5" stroke="#151515" strokeWidth="2" strokeLinejoin="round" />
      <path d="M22 14l10 19 10-19M16 21h32" fill="none" stroke="#151515" strokeWidth="1.2" />
    </svg>
  );
}

export function ParkingCarIcon({ className }: IconProps) {
  return (
    <svg className={className} viewBox="0 0 64 64" aria-hidden="true">
      <path
        d="M4 38c0-4 2-6 6-7l8-9c2-2 4-3 7-3h14c3 0 5 1 7 3l7 8c5 1 7 3 7 7v6c0 2-1 3-3 3H7c-2 0-3-1-3-3z"
        fill="#E2231A"
        stroke="#151515"
        strokeWidth="2.5"
        strokeLinejoin="round"
      />
      <path d="M20 30l5-6c1-1 2-1 3-1h6v7zM38 23h3c1 0 2 0 3 1l5 6H38z" fill="#BFE6F5" stroke="#151515" strokeWidth="1.8" />
      <circle cx="17" cy="46" r="7" fill="#151515" />
      <circle cx="47" cy="46" r="7" fill="#151515" />
      <circle cx="17" cy="46" r="3" fill="#C9CED2" />
      <circle cx="47" cy="46" r="3" fill="#C9CED2" />
      <rect x="56" y="35" width="5" height="3" rx="1" fill="#FFE14D" stroke="#151515" strokeWidth="1" />
    </svg>
  );
}

export function PoliceIcon({ className }: IconProps) {
  // A police officer's cap above a pointing arrow: "Go to Jail".
  return (
    <svg className={className} viewBox="0 0 64 64" aria-hidden="true">
      <path d="M10 26c0-9 10-16 22-16s22 7 22 16z" fill="#1F3F8F" stroke="#151515" strokeWidth="2.5" />
      <rect x="10" y="26" width="44" height="8" fill="#14295E" stroke="#151515" strokeWidth="2.5" />
      <path d="M8 34h48l-6 7H14z" fill="#151515" />
      <path d="M32 13l5 4-2 6h-6l-2-6z" fill="#F2D15C" stroke="#151515" strokeWidth="1.5" />
      <path d="M14 52h28v-6l12 9-12 9v-6H14z" fill="#E2231A" stroke="#151515" strokeWidth="2" strokeLinejoin="round" />
    </svg>
  );
}

export function GoArrowIcon({ className }: IconProps) {
  return (
    <svg className={className} viewBox="0 0 120 30" aria-hidden="true" preserveAspectRatio="none">
      <path d="M118 11H30V2L2 15l28 13v-9h88z" fill="#E2231A" stroke="#151515" strokeWidth="2" strokeLinejoin="round" />
    </svg>
  );
}

export function HouseIcon({ className }: IconProps) {
  return (
    <svg className={className} viewBox="0 0 20 20" aria-hidden="true">
      <path d="M2 9L10 2l8 7v9H2z" fill="#1FA34F" stroke="#0B3D1C" strokeWidth="1.6" strokeLinejoin="round" />
    </svg>
  );
}

export function HotelIcon({ className }: IconProps) {
  return (
    <svg className={className} viewBox="0 0 40 20" aria-hidden="true">
      <path d="M2 8L20 2l18 6v10H2z" fill="#E2231A" stroke="#5A0A07" strokeWidth="1.6" strokeLinejoin="round" />
    </svg>
  );
}

export function TrophyIcon({ className }: IconProps) {
  return (
    <svg className={className} viewBox="0 0 64 64" aria-hidden="true">
      <path d="M18 6h28v14c0 9-6 16-14 16s-14-7-14-16z" fill="#F2C23A" stroke="#151515" strokeWidth="2.5" />
      <path d="M18 12H8c0 9 4 14 11 15M46 12h10c0 9-4 14-11 15" fill="none" stroke="#151515" strokeWidth="2.5" />
      <rect x="28" y="36" width="8" height="10" fill="#C99A2E" stroke="#151515" strokeWidth="2" />
      <rect x="18" y="46" width="28" height="10" rx="2" fill="#151515" />
    </svg>
  );
}
