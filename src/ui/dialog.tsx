"use client";

import { useEffect, useRef, type ReactNode } from "react";

// A modal that actually manages focus, which the hand-rolled dialogs in this
// app never did: focus moves in on open, is trapped while open, and returns to
// whatever opened it on close.

const FOCUSABLE =
  'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';

type DialogProps = {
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
};

const panelWidths = {
  md: "max-w-lg",
  lg: "max-w-2xl",
  xl: "max-w-4xl",
} as const;

export function Dialog({
  open,
  onClose,
  title,
  description,
  children,
  keepMounted = false,
  size = "md",
}: DialogProps) {
  const panelRef = useRef<HTMLDivElement>(null);
  const restoreFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!open) {
      return;
    }

    restoreFocusRef.current = document.activeElement as HTMLElement | null;

    const panel = panelRef.current;
    const first = panel?.querySelector<HTMLElement>(FOCUSABLE);

    // Focus the panel itself when it holds nothing focusable, so the reader
    // lands inside the dialog either way.
    (first ?? panel)?.focus();

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        onClose();
        return;
      }

      if (event.key !== "Tab" || !panelRef.current) {
        return;
      }

      const focusable = Array.from(
        panelRef.current.querySelectorAll<HTMLElement>(FOCUSABLE),
      ).filter((element) => element.offsetParent !== null);

      if (focusable.length === 0) {
        return;
      }

      const firstElement = focusable[0];
      const lastElement = focusable[focusable.length - 1];
      const active = document.activeElement;

      if (event.shiftKey && active === firstElement) {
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
      restoreFocusRef.current?.focus();
    };
  }, [open, onClose]);

  if (!open && !keepMounted) {
    return null;
  }

  return (
    <>
      {open ? (
        <button
          type="button"
          aria-label="Close"
          tabIndex={-1}
          onClick={onClose}
          className="fixed inset-0 z-50 cursor-default bg-foreground/25 backdrop-blur-sm"
        />
      ) : null}

      <div
        ref={panelRef}
        tabIndex={-1}
        // Kept out of the accessibility tree entirely while closed — a
        // permanently-present `role="dialog"` would otherwise be announced on
        // every page that mounts one.
        {...(open
          ? { role: "dialog", "aria-modal": true, "aria-label": title }
          : { inert: "" as unknown as boolean, "aria-hidden": true })}
        className={
          open
            ? "fixed inset-0 z-50 flex items-start justify-center overflow-y-auto p-4 sm:p-8"
            : "hidden"
        }
      >
        <div
          className={[
            "relative my-auto w-full rounded-[28px] border border-border bg-surface p-6 shadow-[var(--shadow)]",
            panelWidths[size],
          ].join(" ")}
        >
          <h2 className="font-serif text-2xl text-foreground">{title}</h2>
          {description ? (
            <p className="mt-2 text-sm leading-7 text-muted">{description}</p>
          ) : null}
          <div className="mt-5">{children}</div>
        </div>
      </div>
    </>
  );
}
