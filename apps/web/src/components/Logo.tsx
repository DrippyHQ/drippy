/** The "Fill-up drop": an ink-outlined drop, filled 60% with the accent. */
export function Logo({ size = 24, withName = false }: { size?: number; withName?: boolean }) {
  const stroke = size >= 56 ? 6 : size >= 36 ? 7 : 8;
  return (
    <span className="logo">
      <svg width={size} height={Math.round(size * 1.1)} viewBox="0 0 100 110" aria-hidden>
        <path d="M24.80,65.48 A25.6,25.6 0 1,0 75.20,65.48 Z" fill="var(--accent)" />
        <path
          d="M50,6 C60,22 82,42 82,70 A32,32 0 1,1 18,70 C18,42 40,22 50,6 Z"
          fill="none"
          stroke="var(--ink)"
          strokeWidth={stroke}
          strokeLinejoin="round"
        />
      </svg>
      {withName && <span className="logo-name">drippy</span>}
    </span>
  );
}
