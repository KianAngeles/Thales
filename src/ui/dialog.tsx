"use client";

import { useEffect, useId, useRef, type ReactNode } from "react";

// A modal that actually manages focus, which the hand-rolled dialogs in this
// app never did: focus moves in on open, is trapped while open, and returns to
// whatever opened it on close.

const FOCUSABLE =
  'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';
const openDialogs: HTMLElement[] = [];

type DialogProps = {
  id?: string;
  variant?: "modal" | "drawer";
  /** End-aligned drawers become bottom sheets below md. */
  drawerPlacement?: "start" | "end";
  open: boolean;
  onClose: () => void;
  title: string;
  description?: string;
  children: ReactNode;
  /**
   * Render the panel even while closed, hidden with `hidden`.
   *
   * Only for dialogs whose subtree registers something the page depends on
   * while shut — the add-document dialog registers the drag-and-drop drop
   * target from inside its own form, so unmounting it breaks dropping a file
   * anywhere on the documents page. Everything else should stay unmounted, so
   * a closed dialog is not sitting in the accessibility tree.
   */
  keepMounted?: boolean;
  /**
   * Panel width. `md` suits a prompt with a sentence and two buttons; `lg` is
   * for a dialog carrying real content, where the default would force a
   * meter or a grid into a column too narrow to read.
   */
  size?: "md" | "lg" | "xl";
  /**
   * `bare` hands the whole panel to the caller: no padding, a visually hidden
   * title (it still names the dialog), and a fixed 960×720 frame that fills
   * the screen on a phone. For a dialog that is a layout of its own, such as
   * settings with its section rail.
   */
  layout?: "default" | "bare";
};

const panelWidths = {
  md: "max-w-lg",
  lg: "max-w-2xl",
  xl: "max-w-4xl",
} as const;

function focusableElements(panel: HTMLElement) {
  return Array.from(panel.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
    (element) =>
      element.tabIndex >= 0 &&
      !element.closest('[hidden], [inert], [aria-hidden="true"]'),
  );
}

export function Dialog({
  id,
  variant = "modal",
  drawerPlacement = "start",
  open,
  onClose,
  title,
  description,
  children,
  keepMounted = false,
  size = "md",
  layout = "default",
}: DialogProps) {
  const panelRef = useRef<HTMLDivElement>(null);
  const restoreFocusRef = useRef<HTMLElement | null>(null);
  const onCloseRef = useRef(onClose);
  const titleId = useId();
  const descriptionId = useId();
  const endDrawer = variant === "drawer" && drawerPlacement === "end";
  const bare = variant === "modal" && layout === "bare";

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    if (!open) {
      return;
    }

    restoreFocusRef.current = document.activeElement as HTMLElement | null;

    const panel = panelRef.current;
    if (!panel) return;
    openDialogs.push(panel);
    const first = focusableElements(panel)[0];

    // Focus the panel itself when it holds nothing focusable, so the reader
    // lands inside the dialog either way.
    (first ?? panel)?.focus();

    function handleKeyDown(event: KeyboardEvent) {
      if (openDialogs.at(-1) !== panel) return;
      if (event.key === "Escape") {
        event.preventDefault();
        onCloseRef.current();
        return;
      }

      if (event.key !== "Tab" || !panelRef.current) {
        return;
      }

      const focusable = focusableElements(panelRef.current);

      if (focusable.length === 0) {
        event.preventDefault();
        panelRef.current.focus();
        return;
      }

      const firstElement = focusable[0];
      const lastElement = focusable[focusable.length - 1];
      const active = document.activeElement;

      if (!active || !panelRef.current.contains(active)) {
        event.preventDefault();
        (event.shiftKey ? lastElement : firstElement).focus();
      } else if (event.shiftKey && active === firstElement) {
        event.preventDefault();
        lastElement.focus();
      } else if (!event.shiftKey && active === lastElement) {
        event.preventDefault();
        firstElement.focus();
      }
    }

    document.addEventListener("keydown", handleKeyDown);

    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      openDialogs.splice(openDialogs.lastIndexOf(panel), 1);
      restoreFocusRef.current?.focus();
    };
  }, [open]);

  if (!open && !keepMounted) {
    return null;
  }

  return (
    <div
      {...(!open
        ? { inert: true, "aria-hidden": true }
        : {})}
      className={
        open
          ? variant === "drawer"
            ? endDrawer
              ? "fixed inset-0 z-50 flex items-end justify-end md:items-stretch"
              : "fixed inset-0 z-50 flex items-stretch"
            : bare
              ? "fixed inset-0 z-50 flex items-center justify-center sm:p-8"
              : "fixed inset-0 z-50 flex items-start justify-center overflow-y-auto p-4 sm:p-8"
          : "hidden"
      }
    >
      {open ? (
        // Fixed, not absolute: the wrapper above is the scroll container for a
        // panel taller than the viewport, and an absolutely positioned child
        // is sized to that container's own box and scrolls away with its
        // contents. Scrolled down, the strip beside the panel then lost both
        // the dimming and the click-to-close. Fixed pins it to the viewport at
        // every scroll offset. No ancestor sets transform, filter, or contain,
        // so nothing here turns it into a containing block and reintroduces
        // the bug.
        <div
          aria-hidden="true"
          data-dialog-backdrop=""
          onClick={() => onCloseRef.current()}
          className="fixed inset-0 cursor-default bg-scrim"
        />
      ) : null}

      <div
        id={id}
        ref={panelRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={description ? descriptionId : undefined}
        className={variant === "drawer"
          ? endDrawer
            ? "relative z-10 max-h-[85dvh] w-full overflow-y-auto overscroll-contain rounded-t-dialog border-t border-border-strong bg-background pb-[env(safe-area-inset-bottom)] shadow-[var(--shadow)] md:max-h-dvh md:max-w-sm md:rounded-none md:border-l md:border-t-0"
            : "relative z-10 w-full max-w-[min(22rem,calc(100vw_-_2rem))] overflow-y-auto overscroll-contain border-r border-border-strong bg-sidebar p-4 shadow-[var(--shadow)]"
          : bare
            ? "relative z-10 flex h-dvh w-full overflow-hidden bg-background shadow-[var(--shadow)] sm:h-[min(720px,calc(100dvh_-_4rem))] sm:max-w-[960px] sm:rounded-dialog sm:border sm:border-border-strong"
            : "relative z-10 my-auto w-full rounded-dialog border border-border-strong bg-background p-6 shadow-[var(--shadow)] " + panelWidths[size]}
      >
        <h2 id={titleId} className={variant === "drawer" || bare ? "sr-only" : "text-title font-semibold text-foreground"}>
          {title}
        </h2>
        {description ? (
          <p id={descriptionId} className="mt-1.5 text-ui leading-6 text-muted">
            {description}
          </p>
        ) : null}
        {variant === "drawer" || bare ? children : <div className="mt-5">{children}</div>}
      </div>
    </div>
  );
}
