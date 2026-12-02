import type { SVGProps } from "react";

/**
 * Placeholder mascot for the floating helper, drawn in the neutral Graphite
 * tokens so it follows light and dark with the rest of the app. Graphite
 * drops the mascot altogether in a later stage; until then it stays, quietly.
 */
export function Mascot(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 64 64" fill="none" aria-hidden="true" {...props}>
      {/* antenna */}
      <path
        d="M32 11v-4"
        stroke="var(--color-border-stronger)"
        strokeWidth="2.5"
        strokeLinecap="round"
      />
      <circle cx="32" cy="5" r="3" fill="var(--color-border-stronger)" />

      {/* head */}
      <rect
        x="10"
        y="11"
        width="44"
        height="36"
        rx="13"
        fill="var(--color-active)"
      />

      {/* visor */}
      <rect
        x="17"
        y="19"
        width="30"
        height="20"
        rx="10"
        fill="var(--color-foreground)"
      />
      <circle cx="26" cy="29" r="3.6" fill="var(--color-background)" />
      <circle cx="38" cy="29" r="3.6" fill="var(--color-background)" />

      {/* ears */}
      <rect x="4" y="24" width="5" height="12" rx="2.5" fill="var(--color-border-stronger)" />
      <rect x="55" y="24" width="5" height="12" rx="2.5" fill="var(--color-border-stronger)" />

      {/* body */}
      <path
        d="M18 47h28a10 10 0 0 1 10 10v3H8v-3a10 10 0 0 1 10-10Z"
        fill="var(--color-active)"
      />
    </svg>
  );
}
