import Link from "next/link";

// Defaults into the app rather than to "/", which now redirects to the
// dashboard — the marketing header passes /about so its own logo does not
// throw visitors into the product mid-read.
export function SiteMark({ href = "/dashboard", className }: { href?: string; className?: string }) {
  return (
    <Link href={href} className={["inline-flex items-center gap-3", className].filter(Boolean).join(" ")}>
      <span className="flex size-11 items-center justify-center rounded-2xl border border-primary/20 bg-primary/10 font-serif text-xl font-semibold text-primary">
        T
      </span>
      <span className="flex flex-col">
        <span className="text-sm font-semibold uppercase tracking-[0.2em] text-muted">
          Thales
        </span>
        <span className="text-sm text-foreground">AI Study Assistant</span>
      </span>
    </Link>
  );
}
