"use client";

import {
  useEffect,
  useId,
  useRef,
  useState,
  type ReactNode,
} from "react";

// The overflow menu this app kept not having: every "more actions" affordance
// so far has been a row of visible buttons, which stops working once a header
// carries five of them.
//
// Same focus discipline as Dialog next door — focus moves into the menu on
// open, arrows rove within it, and it returns to the trigger on close.

type MenuProps = {
  /** Rendered inside the trigger button. */
  trigger: ReactNode;
  triggerLabel: string;
  triggerClassName?: string;
  children: ReactNode;
  /** Which edge the panel is pinned to. */
  align?: "start" | "end";
};

export function Menu({
  trigger,
  triggerLabel,
  triggerClassName,
  children,
  align = "end",
}: MenuProps) {
  const [open, setOpen] = useState(false);
  const wrapperRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const menuId = useId();

  useEffect(() => {
    if (!open) {
      return;
    }

    panelRef.current?.querySelector<HTMLButtonElement>("[role='menuitem']")?.focus();

    function handlePointerDown(event: MouseEvent) {
      if (!wrapperRef.current?.contains(event.target as Node)) {
        setOpen(false);
      }
    }

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.stopPropagation();
        setOpen(false);
        triggerRef.current?.focus();
        return;
      }

      const step =
        event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;

      if (step === 0 || !panelRef.current) {
        return;
      }

      event.preventDefault();

      const items = Array.from(
        panelRef.current.querySelectorAll<HTMLElement>("[role='menuitem']"),
      );
      const currentIndex = items.indexOf(document.activeElement as HTMLElement);
      const nextIndex =
        (currentIndex + step + items.length) % Math.max(items.length, 1);

      items[nextIndex]?.focus();
    }

    document.addEventListener("mousedown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);

    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [open]);

  return (
    <div ref={wrapperRef} className="relative">
      <button
        ref={triggerRef}
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        aria-label={triggerLabel}
        onClick={() => setOpen((previous) => !previous)}
        className={triggerClassName}
      >
        {trigger}
      </button>

      {open ? (
        <div
          ref={panelRef}
          id={menuId}
          role="menu"
          aria-label={triggerLabel}
          // Click anything inside and the menu has done its job.
          onClick={() => setOpen(false)}
          className={[
            "absolute top-[calc(100%+8px)] z-40 w-60 rounded-2xl border border-border bg-surface p-1.5 shadow-[var(--shadow)]",
            align === "end" ? "right-0" : "left-0",
          ].join(" ")}
        >
          {children}
        </div>
      ) : null}
    </div>
  );
}

type MenuItemProps = {
  children: ReactNode;
  onSelect: () => void;
  tone?: "default" | "danger";
};

export function MenuItem({ children, onSelect, tone = "default" }: MenuItemProps) {
  return (
    <button
      type="button"
      role="menuitem"
      onClick={onSelect}
      className={[
        "flex w-full items-center gap-2.5 rounded-xl px-3 py-2.5 text-left text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
        tone === "danger"
          ? "text-error hover:bg-error/10"
          : "text-foreground hover:bg-surface-strong",
      ].join(" ")}
    >
      {children}
    </button>
  );
}

/** An item that navigates rather than acting — a download, a new tab. */
export function MenuLinkItem({
  children,
  href,
  download,
}: {
  children: ReactNode;
  href: string;
  download?: boolean;
}) {
  return (
    <a
      role="menuitem"
      href={href}
      {...(download ? { download: "" } : {})}
      className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2.5 text-left text-sm font-medium text-foreground transition-colors hover:bg-surface-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      {children}
    </a>
  );
}

export function MenuSeparator() {
  return <div role="separator" className="mx-1.5 my-1 h-px bg-border" />;
}
