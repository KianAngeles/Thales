"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useId, useState, useSyncExternalStore } from "react";
import { buttonVariants } from "@/src/ui/button";
import { suggestForMissingPath } from "@/src/ui/app/not-found-suggestion";
import { requestSidebarSearch } from "@/src/ui/layout/sidebar-controls";

function subscribeToNothing() {
  return () => {};
}

/**
 * The 404 inside the app shell: the address that was tried, one guess at what
 * was meant, a search, and the three ways back.
 *
 * The search hands its text to the sidebar's chat search (the same one ⌘K
 * opens) rather than being a second search with different reach. Chats are
 * what that search covers today, and the placeholder says so.
 */
export function NotFoundView() {
  const pathname = usePathname() ?? "/";
  const host = useSyncExternalStore(subscribeToNothing, () => window.location.host, () => "");
  const apple = useSyncExternalStore(
    subscribeToNothing,
    () => /Mac|iPhone|iPad|iPod/.test(navigator.platform),
    () => true,
  );
  const suggestion = suggestForMissingPath(pathname);
  const [query, setQuery] = useState("");
  const searchId = useId();
  const headingId = useId();

  return (
    <div className="flex min-h-[calc(100dvh-4rem)] items-center justify-center">
      <div className="flex w-full max-w-[520px] flex-col gap-6">
        <div className="flex flex-col gap-2.5">
          <span className="font-mono text-meta text-faint">404</span>
          <h1 className="text-[28px] leading-tight font-semibold tracking-[-0.02em] text-foreground">
            This page doesn&apos;t exist
          </h1>
          <p className="text-reading text-muted">
            The address may be mistyped, or the page was moved or deleted.
            Nothing of yours was lost.
          </p>
          <p
            className="flex h-[34px] max-w-full items-center self-start rounded-control border border-border-strong bg-surface px-3 font-mono text-meta"
          >
            <span className="sr-only">Address you tried: </span>
            {host ? <span className="shrink-0 text-faint">{host}</span> : null}
            <span className="truncate text-foreground">{pathname}</span>
          </p>
        </div>

        <section aria-labelledby={headingId} className="flex flex-col gap-2">
          <h2 id={headingId} className="text-meta font-medium text-faint">
            Were you looking for
          </h2>
          <Link
            href={suggestion.href}
            className="flex items-center gap-3 rounded-panel border border-border-stronger bg-surface px-3.5 py-3 transition-colors hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <span className="flex flex-1 flex-col">
              <span className="font-medium text-foreground">{suggestion.label}</span>
              <span className="text-meta text-faint">{suggestion.description}</span>
            </span>
            <svg
              aria-hidden="true"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              className="size-3.5 shrink-0 text-muted"
            >
              <path d="M5 12h14M13 6l6 6-6 6" />
            </svg>
          </Link>
        </section>

        <form
          role="search"
          className="flex flex-col gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            requestSidebarSearch(query.trim());
          }}
        >
          <label htmlFor={searchId} className="text-meta font-medium text-faint">
            Or search for it
          </label>
          <div className="flex h-[38px] items-center gap-2 rounded-control border border-border-strong bg-surface px-3 focus-within:border-border-stronger focus-within:ring-2 focus-within:ring-ring">
            <svg
              aria-hidden="true"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              className="size-3.5 shrink-0 text-faint"
            >
              <circle cx="11" cy="11" r="7" />
              <path d="m20 20-3.5-3.5" />
            </svg>
            <input
              id={searchId}
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search your chats"
              enterKeyHint="search"
              className="h-full min-w-0 flex-1 bg-transparent text-ui text-foreground placeholder:text-faint focus:outline-none"
            />
            <kbd className="rounded-[4px] border border-border-strong px-1 font-mono text-label text-faint">
              {apple ? "⌘K" : "Ctrl K"}
            </kbd>
          </div>
        </form>

        <div className="flex flex-wrap items-center gap-2 pt-1">
          <Link href="/home" className={buttonVariants()}>
            Go to Home
          </Link>
          <Link href="/library" className={buttonVariants({ variant: "secondary" })}>
            Library
          </Link>
          <Link href="/research" className={buttonVariants({ variant: "secondary" })}>
            Research
          </Link>
        </div>
      </div>
    </div>
  );
}
