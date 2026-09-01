import Link from "next/link";

function hrefWithCursor(path: string, cursor?: string | null) {
  return cursor ? `${path}?cursor=${encodeURIComponent(cursor)}` : path;
}

export function CursorPagination({
  path,
  currentCursor,
  nextCursor,
}: {
  path: string;
  currentCursor?: string | null;
  nextCursor?: string | null;
}) {
  if (!currentCursor && !nextCursor) {
    return null;
  }

  const linkClass =
    "inline-flex h-11 items-center justify-center rounded-full border border-border bg-surface px-5 text-sm font-semibold text-foreground transition hover:bg-surface-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

  return (
    <nav aria-label="Library pages" className="flex items-center justify-center gap-3">
      {currentCursor ? (
        <Link href={path} className={linkClass}>
          First page
        </Link>
      ) : null}
      {nextCursor ? (
        <Link href={hrefWithCursor(path, nextCursor)} className={linkClass}>
          Next page
        </Link>
      ) : null}
    </nav>
  );
}
