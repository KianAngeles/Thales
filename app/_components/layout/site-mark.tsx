import Link from "next/link";

export function SiteMark() {
  return (
    <Link href="/" className="inline-flex items-center gap-3">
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
