"use client";

import { useSyncExternalStore } from "react";

// The sources a card-reading batch on this page is reading right now (the
// results card's "Read papers", a section card's "Read it"). Nothing on the
// server says a paper is being read: the batch is a loop in the page
// (actions/source-cards.ts), so this is the one honest place to ask. A paper
// counts as reading from the moment its batch starts until it ends.

const counts = new Map<string, number>();
const listeners = new Set<() => void>();
const EMPTY: ReadonlySet<string> = new Set();
let snapshot: ReadonlySet<string> = EMPTY;

function publish() {
  snapshot = counts.size > 0 ? new Set(counts.keys()) : EMPTY;
  for (const listener of listeners) listener();
}

/** A batch starts reading these sources. Pair every call with `stopReading`. */
export function startReading(ids: readonly string[]) {
  for (const id of ids) counts.set(id, (counts.get(id) ?? 0) + 1);
  publish();
}

/** A batch has ended for these sources, however it ended. */
export function stopReading(ids: readonly string[]) {
  for (const id of ids) {
    const left = (counts.get(id) ?? 0) - 1;
    if (left > 0) counts.set(id, left); else counts.delete(id);
  }
  publish();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function useReadingSourceIds(): ReadonlySet<string> {
  return useSyncExternalStore(subscribe, () => snapshot, () => EMPTY);
}
