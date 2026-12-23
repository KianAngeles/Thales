import Link from "next/link";
import { BrandSymbol } from "@/src/ui/layout/brand-symbol";

// Links into the app rather than to "/", the public home page, which would only
// send a signed-in student on to Home.
export function SiteMark({ className }: { className?: string }) {
  return (
    <Link
      href="/home"
      className={["touch-target inline-flex h-8 items-center gap-2", className].filter(Boolean).join(" ")}
    >
      {/* The logo in the text colour. Its ribbon is the one place Graphite
          allows a colour that is not a warning. */}
      <BrandSymbol className="shrink-0 text-foreground" />
      <span className="text-[14px] font-semibold tracking-[-0.01em] text-foreground">Thales</span>
    </Link>
  );
}
