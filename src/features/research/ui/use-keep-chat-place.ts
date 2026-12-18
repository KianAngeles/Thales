"use client";

import { useCallback, useEffect, useRef, type MouseEvent } from "react";

type Place = { control: Element; item: Element; controlTop: number; itemTop: number };

const topOf = (element: Element) => element.getBoundingClientRect().top;

/**
 * Keeps the chat card a student just clicked where it was on screen.
 *
 * A click in a card can move it without any scrolling: opening the panel
 * narrows the chat, so the text above wraps onto more lines, and creating the
 * outline makes an earlier card taller. The browser's own scroll anchoring
 * does not cover either (Safari has none, and Chrome drops it here). So the
 * last clicked message is remembered, and whatever it moves by when the list
 * is laid out again is scrolled back before the frame is painted.
 *
 * Put `ref` and `onClickCapture` on the list whose children are the messages.
 */
export function useKeepChatPlace() {
  const place = useRef<Place | null>(null);

  const measure = useCallback(() => {
    const held = place.current;
    if (held) place.current = { ...held, controlTop: topOf(held.control), itemTop: topOf(held.item) };
  }, []);

  // The student's own scrolling moves the place too.
  useEffect(() => {
    window.addEventListener("scroll", measure, { passive: true });
    return () => window.removeEventListener("scroll", measure);
  }, [measure]);

  const ref = useCallback((list: HTMLElement | null) => {
    if (!list || typeof ResizeObserver === "undefined") return;
    let width = list.getBoundingClientRect().width;
    const observer = new ResizeObserver(() => {
      const before = width;
      width = list.getBoundingClientRect().width;
      const held = place.current;
      if (!held || !held.item.isConnected) return;
      const { top, height } = held.item.getBoundingClientRect();
      const wasVisible = held.itemTop < window.innerHeight && held.itemTop + height > 0;
      // Narrowing rewraps the card itself, so hold the control that was
      // clicked. Otherwise hold the card: rows it adds above the control
      // ("Show more") are what the student asked to see.
      const moved = before !== width && held.control.isConnected
        ? topOf(held.control) - held.controlTop
        : top - held.itemTop;
      if (wasVisible && Math.abs(moved) >= 1) window.scrollBy({ top: moved, behavior: "instant" });
      measure();
    });
    observer.observe(list);
    return () => observer.disconnect();
  }, [measure]);

  const onClickCapture = useCallback((event: MouseEvent<HTMLElement>) => {
    const target = event.target as Element;
    const item = [...event.currentTarget.children].find((child) => child.contains(target));
    if (!item) return;
    const control = target.closest("a, button, input, label, select") ?? target;
    place.current = { control, item, controlTop: topOf(control), itemTop: topOf(item) };
  }, []);

  return { ref, onClickCapture };
}
