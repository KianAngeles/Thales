// The Thales symbol, "The column", for 20 to 40 px. Same drawing as
// docs/brand/thales-logo/svg/symbol-small-on-dark.svg; a test compares the two.
//
// Colours are attributes rather than classes because the global error page
// draws this without globals.css. Whoever renders it sets --brand-ribbon.
const scroll =
  "M100 62C89 44 70 38 43 38C35.57 38.13 28.62 42.17 24.24 47.63C19.87 53.1 18.08 60.16 19.02 66.5C19.95 72.85 23.55 78.39 28.3 81.65C33.05 84.92 38.85 85.89 43.79 84.76C48.73 83.63 52.74 80.46 54.85 76.67C56.97 72.88 57.19 68.56 55.97 65.18";
const line = { strokeWidth: 16, strokeLinecap: "round", strokeLinejoin: "round", fill: "none" } as const;

export function BrandSymbol({ className }: { className?: string }) {
  return (
    <svg viewBox="10 24.500 180 180" width="22" height="22" aria-hidden="true" className={className}>
      <path d={scroll} stroke="currentColor" {...line} />
      <g transform="matrix(-1 0 0 1 200 0)">
        <path d={scroll} stroke="currentColor" {...line} />
      </g>
      <rect x="56.5" y="96" width="19" height="90" rx="9.5" fill="currentColor" />
      <rect x="124.5" y="96" width="19" height="90" rx="9.5" fill="currentColor" />
      <path d="M88 88H112V198L100 187L88 198Z" fill="var(--brand-ribbon)" />
    </svg>
  );
}
