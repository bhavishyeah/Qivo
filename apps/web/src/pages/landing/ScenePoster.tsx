import { PALETTE as C, SOFT } from "./scene/palette";

/**
 * Static stand-in for the 3D scene: a fan of form cards, a rupee coin and a tick badge, drawn in SVG.
 * It paints with the first HTML and keeps the slot's size, so the canvas can fade in over it with no layout shift.
 */
export default function ScenePoster() {
  return (
    <div className="l-poster" aria-hidden="true">
      <svg viewBox="0 0 320 340" focusable="false">
        <g transform="rotate(-9 110 190)">
          <rect x="30" y="60" width="150" height="200" rx="14" fill={C.cherry} />
          <rect x="34" y="62" width="142" height="196" rx="12" fill={C.alabaster} />
          <rect x="52" y="86" width="70" height="10" rx="5" fill={C.cherry} />
          <rect x="52" y="116" width="106" height="12" rx="6" fill={C.sand} />
          <rect x="52" y="142" width="106" height="12" rx="6" fill={C.sand} />
          <rect x="52" y="168" width="80" height="12" rx="6" fill={C.sand} />
        </g>
        <g transform="rotate(7 220 170)">
          <rect x="146" y="40" width="150" height="200" rx="14" fill={C.forest} />
          <rect x="150" y="42" width="142" height="196" rx="12" fill={C.milk} />
          <rect x="168" y="66" width="60" height="10" rx="5" fill={C.forest} />
          <rect x="168" y="96" width="106" height="30" rx="8" fill={C.leaf} />
          <rect x="168" y="138" width="106" height="12" rx="6" fill={C.vanilla} />
          <rect x="168" y="164" width="72" height="12" rx="6" fill={C.vanilla} />
        </g>
        <circle cx="86" cy="278" r="38" fill={SOFT.forest} />
        <circle cx="86" cy="278" r="30" fill={C.leaf} stroke={C.forest} strokeWidth="4" />
        <text
          x="86"
          y="291"
          textAnchor="middle"
          fontSize="36"
          fontWeight="800"
          fill={C.forest}
          fontFamily="Inter, system-ui, sans-serif"
        >
          {"\u20B9"}
        </text>
        <circle cx="250" cy="284" r="34" fill={SOFT.forest} />
        <path
          d="M233 284 l12 12 l22 -24"
          fill="none"
          stroke={C.leaf}
          strokeWidth="9"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <rect x="132" y="262" width="62" height="62" rx="10" fill={SOFT.midnight} />
        <rect x="140" y="270" width="46" height="46" rx="6" fill={C.vanilla} />
        <rect x="146" y="276" width="14" height="14" fill={C.plum} />
        <rect x="166" y="276" width="14" height="14" fill={C.plum} />
        <rect x="146" y="296" width="14" height="14" fill={C.plum} />
        <rect x="168" y="298" width="8" height="8" fill={C.cherry} />
      </svg>
    </div>
  );
}
