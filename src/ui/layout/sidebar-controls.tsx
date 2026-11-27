"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

export const sidebarFocus =
  "focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary motion-reduce:transition-none!";

export const sidebarHover = "hover:bg-surface-strong hover:text-foreground";

export const sidebarMenuItems =
  "[&_[role=menuitem]]:min-h-11 [&_[role=menuitem]]:focus-visible:ring-inset [&_[role=menuitem]]:focus-visible:ring-primary [&_[role=menuitem]]:motion-reduce:transition-none!";

/** Icon-only controls keep their own accessible names. The tooltip is outside
 * the scroll container so it can appear alongside even a short rail. */
export function SidebarTooltip({ label, children }: { label?: string; children: ReactNode }) {
  const anchor = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState<{ left: number; top: number } | null>(null);
  const visible = Boolean(label && position);

  function show() {
    const box = anchor.current?.getBoundingClientRect();
    if (label && box) setPosition({ left: box.right + 8, top: box.top + box.height / 2 });
  }

  useEffect(() => {
    if (!visible) return;
    function close() { setPosition(null); }
    window.addEventListener("scroll", close, true);
    window.addEventListener("resize", close);
    return () => {
      window.removeEventListener("scroll", close, true);
      window.removeEventListener("resize", close);
    };
  }, [visible]);

  return (
    <div ref={anchor} className={label ? "w-fit" : "min-w-0"}
      onMouseEnter={show}
      onMouseLeave={(event) => {
        if (!event.currentTarget.querySelector(":focus-visible")) setPosition(null);
      }}
      onFocus={show}
      onBlur={() => setPosition(null)}
      onClick={() => setPosition(null)}
      onKeyDown={(event) => { if (event.key === "Escape") setPosition(null); }}
    >
      {children}
      {label && position && createPortal(
        <span role="tooltip" style={position}
          className="pointer-events-none fixed z-50 -translate-y-1/2 whitespace-nowrap rounded-lg border border-border bg-surface px-2.5 py-1.5 text-xs font-medium text-foreground shadow-[var(--shadow-soft)]">
          {label}
        </span>,
        document.body,
      )}
    </div>
  );
}
