import Link from "next/link";
import { BrandSymbol } from "@/src/ui/layout/brand-symbol";

// Defaults into the app rather than to "/", which redirects to Home anyway —
// the marketing header passes /about so its own logo does not throw visitors
// into the product mid-read.
export function SiteMark({ href = "/home", className }: { href?: string; className?: string }) {
  return (
    <Link
      href={href}
      className={["touch-target inline-flex h-8 items-center gap-2", className].filter(Boolean).join(" ")}
    >
      {/* The logo in the text colour. Its ribbon is the one place Graphite
          allows a colour that is not a warning. */}
      <BrandSymbol className="shrink-0 text-foreground" />
      <span className="text-[14px] font-semibold tracking-[-0.01em] text-foreground">Thales</span>
    </Link>
  );
}
