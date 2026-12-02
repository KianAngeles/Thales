import Link from "next/link";

function hrefWithCursor(path: string, param: string, cursor?: string | null) {
  return cursor ? `${path}?${param}=${encodeURIComponent(cursor)}` : path;
}

export function CursorPagination({
  path,
  currentCursor,
  nextCursor,
  param = "cursor",
  label = "Library pages",
}: {
  path: string;
  currentCursor?: string | null;
  nextCursor?: string | null;
  /**
   * The query key the cursor travels in. Study lists decks and quizzes on one
   * page, so each list needs its own key or "Next page" on one would page
   * through the other.
   */
  param?: string;
  /** Distinguishes two pagers on one page for screen readers. */
  label?: string;
}) {
  if (!currentCursor && !nextCursor) {
    return null;
  }

  const linkClass =
    "inline-flex h-9 items-center justify-center rounded-control border border-border-strong px-4 text-ui font-medium text-foreground transition hover:border-border-stronger hover:bg-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

  return (
    <nav aria-label={label} className="flex items-center justify-center gap-3">
      {currentCursor ? (
        <Link href={path} className={linkClass}>
          First page
        </Link>
      ) : null}
      {nextCursor ? (
        <Link href={hrefWithCursor(path, param, nextCursor)} className={linkClass}>
          Next page
        </Link>
      ) : null}
    </nav>
  );
}
