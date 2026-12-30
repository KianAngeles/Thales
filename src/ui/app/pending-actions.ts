"use client";

import { useLayoutEffect } from "react";

// Which server actions this tab is waiting for, and changes to the address that
// the router can only hear about once there are none.
//
// Next keeps one queue for the whole tab. Telling its router about an address
// (replaceState without Next's own mark) while an action runs drops the action's
// answer: its message, its new page and its redirect. It also lets the next
// action start before the first is done. test/server-action-queue.test.ts shows
// both with Next's own queue.

/** Changes the address it is given. Run again later, on what the address is then. */
type AddressChange = (url: URL) => void;

let running = 0;
/** Written in the address bar, but not known to the router yet. By who asked. */
const owed = new Map<string, { pathname: string; changes: AddressChange[] }>();

export const isActionPending = () => running > 0;

function begin() {
  running += 1;
  let ended = false;

  return () => {
    if (ended) return;
    ended = true;
    running -= 1;
    // Later, so that Next has taken the answer in, and a page the action
    // redirected away from is gone and has forgotten its change.
    if (owed.size > 0) setTimeout(tellRouter);
  };
}

function isRedirect(error: unknown) {
  return String((error as { digest?: unknown } | null)?.digest).startsWith("NEXT_REDIRECT");
}

/** Counts a server action until it answers, and gives back the same promise. */
export function trackAction<T>(action: Promise<T>): Promise<T> {
  const end = begin();

  action.then(end, (error) => {
    // Next is on its way to another address, which must stay as it is.
    if (isRedirect(error)) owed.clear();
    end();
  });

  return action;
}

/**
 * Counts a form's action, from React's own `pending`. When the action redirects,
 * that lasts until the page has been drawn again.
 */
export function useReportPending(pending: boolean) {
  useLayoutEffect(() => (pending ? begin() : undefined), [pending]);
}

/** Tells the router about every change it missed. Nothing while an action runs. */
export function tellRouter() {
  if (running > 0 || owed.size === 0) {
    return;
  }

  const url = new URL(window.location.href);

  for (const { pathname, changes } of owed.values()) {
    // The student may be on another page by now.
    if (pathname === url.pathname) changes.forEach((change) => change(url));
  }

  const missed = [...owed.values()].some(({ pathname }) => pathname === url.pathname);
  owed.clear();
  if (missed) window.history.replaceState(null, "", url);
}

/**
 * Changes the address without loading anything. `key` is who asks: see
 * `forgetAddress`.
 */
export function replaceAddress(key: string, change: AddressChange) {
  const url = new URL(window.location.href);
  change(url);

  if (running === 0) {
    // Null, not the current state: that carries Next's own mark, and a call with
    // it is hidden from the router, whose next refresh puts the old address back.
    window.history.replaceState(null, "", url);
    // An older change still owed would undo this one.
    owed.delete(key);
    return;
  }

  const changes = owed.get(key)?.changes ?? [];
  owed.set(key, { pathname: url.pathname, changes: [...changes, change] });
  window.history.replaceState(window.history.state, "", url);
}

/** For a page that goes away before the router heard of its change. */
export function forgetAddress(key: string) {
  owed.delete(key);
}
