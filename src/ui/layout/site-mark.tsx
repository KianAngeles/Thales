import Link from "next/link";

// Defaults into the app rather than to "/", which redirects to Home anyway —
// the marketing header passes /about so its own logo does not throw visitors
// into the product mid-read.
export function SiteMark({ href = "/home", className }: { href?: string; className?: string }) {
  return (
    <Link
      href={href}
      className={["touch-target inline-flex h-8 items-center gap-2", className].filter(Boolean).join(" ")}
    >
      {/* A plain square in the text colour: the one mark Graphite allows. */}
      <span aria-hidden="true" className="size-[18px] shrink-0 rounded-[5px] bg-foreground" />
      <span className="text-[14px] font-semibold tracking-[-0.01em] text-foreground">Thales</span>
    </Link>
  );
}
