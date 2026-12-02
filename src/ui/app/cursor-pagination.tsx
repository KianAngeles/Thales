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
    "inline-flex h-9 items-center justify-center rounded-control border border-border-strong px-4 text-ui font-medium text-foreground transition hover:border-border-stronger hover:bg-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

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
