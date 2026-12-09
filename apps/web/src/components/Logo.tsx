export function Logo({ size = 24, withName = false }: { size?: number; withName?: boolean }) {
  return (
    <span className="logo">
      <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden>
        <path d="M16 3c4.8 6.2 9 11 9 16a9 9 0 0 1-18 0c0-5 4.2-9.8 9-16z" fill="var(--accent)" />
        <path d="M12.5 19.5a3.5 3.5 0 0 0 3.5 3.5" stroke="#fff" strokeWidth="2" strokeLinecap="round" fill="none" />
      </svg>
      {withName && <span className="logo-name">drippy</span>}
    </span>
  );
}
