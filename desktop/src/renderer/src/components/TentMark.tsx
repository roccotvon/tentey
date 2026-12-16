/** The Tentey tent, the same path as the phone app's mark: two bowed sides, the door cut up the middle. */
const PATH =
  'M47.6 1.7C48.8 0.3 51.2 0.3 52.4 1.7Q77 30 99.6 60.7C100.3 61.7 99.9 63 98.8 63.4L64.6 79.3C63.8 79.7 62.9 79.3 62.7 78.4L50 26L37.3 78.4C37.1 79.3 36.2 79.7 35.4 79.3L1.2 63.4C0.1 63 -0.3 61.7 0.4 60.7Q23 30 47.6 1.7Z';

/**
 * Drawn with a round-joined outline in the same colour, so every corner is softened the way the
 * app icon's are, at any size.
 */
export function TentMark({ size = 24, color = 'currentColor' }: { size?: number; color?: string }) {
  return (
    <svg width={size} height={(size * 80) / 100} viewBox="-3 -3 106 86" role="img" aria-label="Tentey">
      <path d={PATH} fill={color} stroke={color} strokeWidth={3.5} strokeLinejoin="round" />
    </svg>
  );
}

/** The mark on a rounded tile, the app icon in miniature. */
export function TentTile({ size = 40 }: { size?: number }) {
  return (
    <span className="tent-tile" style={{ width: size, height: size, borderRadius: size * 0.3 }}>
      <TentMark size={size * 0.56} color="#fff" />
    </span>
  );
}

/**
 * The mark as an icon beside the outline icons (Ask in the sidebar, search and Home): the same
 * box and props as a lucide icon, drawn a touch smaller so its solid shape weighs the same.
 */
export function TentIcon({ size = 24, color = 'currentColor' }: { size?: number | string; strokeWidth?: number | string; color?: string }) {
  const n = Number(size) || 24;
  return (
    <svg width={n} height={n} viewBox="-12 -16 124 124" aria-hidden className="tent-icon">
      <path d={PATH} fill={color} stroke={color} strokeWidth={4} strokeLinejoin="round" />
    </svg>
  );
}
