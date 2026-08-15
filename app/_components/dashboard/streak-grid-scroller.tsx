"use client";

import { useEffect, useRef, type ReactNode } from "react";

export function StreakGridScroller({ children }: { children: ReactNode }) {
  const scrollerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const scroller = scrollerRef.current;

    if (!scroller) {
      return;
    }

    // Open on this week, not on last August. A no-op on wide screens, where
    // the whole year already fits.
    scroller.scrollLeft = scroller.scrollWidth;
  }, []);

  return (
    // overflow-y-hidden is deliberate: setting overflow-x alone promotes
    // overflow-y from visible to auto, and the horizontal scrollbar then eats
    // enough height to trip a stray vertical scrollbar inside the card.
    <div
      ref={scrollerRef}
      className="streak-scroller flex min-w-0 flex-1 justify-end overflow-x-auto overflow-y-hidden pb-2"
    >
      {children}
    </div>
  );
}
