"use client";

import { useRef, type KeyboardEvent, type PointerEvent } from "react";
import { PANEL_STEP } from "@/src/features/research/domain/panel-width";

// The drag handle on the side panel's left edge. The panel sits on the right,
// so moving the edge left widens it. Dragging reports every move through
// `onChange` and saves once, on release, through `onCommit`; each key press
// does both. It takes no width of its own: the handle overhangs the panel's
// border so the chat keeps every pixel it was promised.

export function PanelResizer({ width, min, max, onChange, onCommit, onReset, onEscape }: {
  width: number;
  min: number;
  max: number;
  onChange: (width: number) => void;
  onCommit?: (width: number) => void;
  onReset: () => void;
  /** Escape here closes the panel, as it does anywhere inside it. */
  onEscape?: () => void;
}) {
  const drag = useRef<{ pointerId: number; startX: number; startWidth: number; last: number } | null>(null);
  const clamp = (value: number) => Math.min(max, Math.max(min, Math.round(value)));

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === "Escape" && onEscape) {
      event.preventDefault();
      onEscape();
      return;
    }
    const next = event.key === "ArrowLeft" ? width + PANEL_STEP
      : event.key === "ArrowRight" ? width - PANEL_STEP
      : event.key === "Home" ? min
      : event.key === "End" ? max
      : null;
    if (next === null) return;
    event.preventDefault();
    const value = clamp(next);
    onChange(value);
    onCommit?.(value);
  }

  function onPointerDown(event: PointerEvent<HTMLDivElement>) {
    if (event.button !== 0) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture?.(event.pointerId);
    drag.current = { pointerId: event.pointerId, startX: event.clientX, startWidth: width, last: width };
  }

  function onPointerMove(event: PointerEvent<HTMLDivElement>) {
    const current = drag.current;
    if (!current || current.pointerId !== event.pointerId) return;
    current.last = clamp(current.startWidth + current.startX - event.clientX);
    onChange(current.last);
  }

  function endDrag(event: PointerEvent<HTMLDivElement>) {
    const current = drag.current;
    if (!current || current.pointerId !== event.pointerId) return;
    drag.current = null;
    event.currentTarget.releasePointerCapture?.(event.pointerId);
    onCommit?.(current.last);
  }

  return (
    <div data-panel-resizer="" className="relative z-20 w-0 shrink-0">
      <div role="separator" tabIndex={0} aria-label="Resize panel" aria-orientation="vertical"
        aria-valuenow={width} aria-valuemin={min} aria-valuemax={max}
        title="Drag to resize. Double-click to reset."
        onKeyDown={onKeyDown} onPointerDown={onPointerDown} onPointerMove={onPointerMove}
        onPointerUp={endDrag} onPointerCancel={endDrag} onDoubleClick={onReset}
        className="group absolute inset-y-0 -left-1 flex w-2 cursor-col-resize touch-none select-none justify-center focus-visible:outline-none">
        <span aria-hidden="true"
          className="h-full w-px bg-transparent transition-colors group-hover:bg-border-stronger group-focus-visible:w-0.5 group-focus-visible:bg-ring group-active:bg-foreground" />
      </div>
    </div>
  );
}
