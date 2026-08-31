import type { SVGProps } from "react";

/**
 * Placeholder mascot for the floating helper. Drawn inline in the app's
 * own palette so it does not look borrowed from another product, and kept
 * in its own file so swapping in real artwork is a one-file change.
 */
export function Mascot(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 64 64" fill="none" aria-hidden="true" {...props}>
      {/* antenna */}
      <path
        d="M32 11v-4"
        stroke="var(--color-primary-strong)"
        strokeWidth="2.5"
        strokeLinecap="round"
      />
      <circle cx="32" cy="5" r="3" fill="var(--color-primary-strong)" />

      {/* head */}
      <rect
        x="10"
        y="11"
        width="44"
        height="36"
        rx="13"
        fill="var(--color-primary)"
      />

      {/* visor */}
      <rect
        x="17"
        y="19"
        width="30"
        height="20"
        rx="10"
        fill="var(--color-primary-strong)"
      />
      <circle cx="26" cy="29" r="3.6" fill="#ffffff" />
      <circle cx="38" cy="29" r="3.6" fill="#ffffff" />

      {/* ears */}
      <rect x="4" y="24" width="5" height="12" rx="2.5" fill="var(--color-primary-strong)" />
      <rect x="55" y="24" width="5" height="12" rx="2.5" fill="var(--color-primary-strong)" />

      {/* body */}
      <path
        d="M18 47h28a10 10 0 0 1 10 10v3H8v-3a10 10 0 0 1 10-10Z"
        fill="var(--color-primary)"
      />
    </svg>
  );
}
