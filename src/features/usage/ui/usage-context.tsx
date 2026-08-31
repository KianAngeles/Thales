"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { usePathname } from "next/navigation";
import type { UsageSnapshot } from "@/src/features/usage/domain/types";

// The server decides what the number is; this only decides when to go and
// look again. Three triggers cover every way the allowance can move:
//
//   - the chat stream hands back a fresh snapshot when a turn settles, so
//     sending a message costs no extra round trip;
//   - generating a summary, deck, or quiz ends in a redirect, so a changed
//     pathname means something may have been spent;
//   - a tab left open in the background can be overtaken by another tab or
//     another device, so becoming visible again is worth a refetch.
//
// Polling is deliberately absent. A stale bar in a hidden tab costs nothing,
// and the server refuses over-limit requests whatever the bar happens to say.

type UsageContextValue = {
  usage: UsageSnapshot | null;
  /** Applied when the chat stream reports what a turn actually cost. */
  applyUsage: (usage: UsageSnapshot) => void;
  refetch: () => void;
};

const UsageContext = createContext<UsageContextValue>({
  usage: null,
  applyUsage: () => {},
  refetch: () => {},
});

export function useUsage() {
  return useContext(UsageContext);
}

export function UsageProvider({
  initialUsage,
  children,
}: {
  /** Rendered on the server, so the bar is correct on first paint. */
  initialUsage: UsageSnapshot | null;
  children: ReactNode;
}) {
  const [usage, setUsage] = useState(initialUsage);
  const pathname = usePathname();
  const signedIn = initialUsage !== null;

  // Server data just refreshed — take it over the live value. Adjusted
  // during render rather than in an effect, matching how the sidebar
  // resets its optimistic overrides, so no frame shows the stale number.
  const [prevInitial, setPrevInitial] = useState(initialUsage);

  if (initialUsage !== prevInitial) {
    setPrevInitial(initialUsage);
    setUsage(initialUsage);
  }

  const refetch = useCallback(() => {
    if (!signedIn) {
      return;
    }

    void fetch("/api/usage", { cache: "no-store" })
      .then((response) => (response.ok ? response.json() : null))
      .then((next: UsageSnapshot | null) => {
        if (next) {
          setUsage(next);
        }
      })
      // A meter that failed to refresh is not worth surfacing: the next
      // trigger will try again, and the limit is enforced server side.
      .catch(() => {});
  }, [signedIn]);

  // Every AI generation action ends in a redirect, so a changed route is
  // the signal that one may have completed. The first render is skipped:
  // the snapshot it was given is already current.
  const [prevPathname, setPrevPathname] = useState(pathname);

  if (pathname !== prevPathname) {
    setPrevPathname(pathname);
  }

  // Skips the first run: the snapshot the server rendered with is already
  // current, and refetching it on every page load would be pure noise.
  const navigatedRef = useRef(false);

  useEffect(() => {
    if (!navigatedRef.current) {
      navigatedRef.current = true;
      return;
    }

    refetch();
  }, [prevPathname, refetch]);

  useEffect(() => {
    if (!signedIn) {
      return;
    }

    function handleVisibilityChange() {
      if (document.visibilityState === "visible") {
        refetch();
      }
    }

    document.addEventListener("visibilitychange", handleVisibilityChange);

    return () => {
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, [refetch, signedIn]);

  return (
    <UsageContext.Provider value={{ usage, applyUsage: setUsage, refetch }}>
      {children}
    </UsageContext.Provider>
  );
}
