"use client";

import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import Link from "next/link";

const VIEWPORT_MARGIN = 8;

/** A base (unprefixed) Tailwind position utility, which the caller then owns. */
const POSITION_UTILITY = /(?:^|\s)(?:static|relative|absolute|fixed|sticky)(?=\s|$)/;

export function hasPositionUtility(className: string | undefined): boolean {
  return POSITION_UTILITY.test(className ?? "");
}

const subscribeToHydration = () => () => undefined;
const getClientSnapshot = () => true;
const getServerSnapshot = () => false;

type MenuProps = {
  /** Rendered inside the trigger button. */
  trigger: ReactNode;
  triggerLabel: string;
  triggerTitle?: string;
  triggerClassName?: string;
  wrapperClassName?: string;
  panelClassName?: string;
  children: ReactNode;
  /** Non-menu context rendered above the actual menu, such as account usage. */
  header?: ReactNode;
  /** Which edge the panel is pinned to. */
  align?: "start" | "end";
  side?: "top" | "bottom";
  /** Portals the panel and positions it against the trigger near viewport edges. */
  portal?: boolean;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
};

function enabledItems(panel: HTMLElement) {
  return Array.from(
    panel.querySelectorAll<HTMLElement>("[role='menuitem']"),
  ).filter(
    (item) =>
      item.getAttribute("aria-disabled") !== "true" &&
      !(item instanceof HTMLButtonElement && item.disabled),
  );
}

export function Menu({
  trigger,
  triggerLabel,
  triggerTitle,
  triggerClassName,
  wrapperClassName,
  panelClassName,
  children,
  header,
  align = "end",
  side = "bottom",
  portal = false,
  open: controlledOpen,
  onOpenChange,
}: MenuProps) {
  const [internalOpen, setInternalOpen] = useState(false);
  const [portalStyle, setPortalStyle] = useState<CSSProperties>();
  const wrapperRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const initialFocusRef = useRef<"first" | "last">("first");
  const controlledOpenRef = useRef(controlledOpen);
  const onOpenChangeRef = useRef(onOpenChange);
  const menuId = useId();
  const open = controlledOpen ?? internalOpen;
  const mounted = useSyncExternalStore(
    subscribeToHydration,
    getClientSnapshot,
    getServerSnapshot,
  );

  const changeOpen = useCallback((nextOpen: boolean) => {
    if (controlledOpenRef.current === undefined) {
      setInternalOpen(nextOpen);
    }

    onOpenChangeRef.current?.(nextOpen);
  }, []);

  useEffect(() => {
    controlledOpenRef.current = controlledOpen;
    onOpenChangeRef.current = onOpenChange;
  }, [controlledOpen, onOpenChange]);

  useLayoutEffect(() => {
    if (!open || !portal || !triggerRef.current || !panelRef.current) {
      return;
    }

    function updatePosition() {
      if (!triggerRef.current || !panelRef.current) {
        return;
      }

      const triggerRect = triggerRef.current.getBoundingClientRect();
      const panelRect = panelRef.current.getBoundingClientRect();
      const fitsBelow =
        window.innerHeight - triggerRect.bottom >=
        panelRect.height + VIEWPORT_MARGIN;
      const placeBelow = fitsBelow || triggerRect.top < panelRect.height;
      const top = placeBelow
        ? triggerRect.bottom + 4
        : Math.max(VIEWPORT_MARGIN, triggerRect.top - panelRect.height - 4);
      const desiredLeft =
        align === "end"
          ? triggerRect.right - panelRect.width
          : triggerRect.left;
      const left = Math.min(
        Math.max(VIEWPORT_MARGIN, desiredLeft),
        window.innerWidth - panelRect.width - VIEWPORT_MARGIN,
      );

      setPortalStyle({
        left,
        top,
        transformOrigin: `${placeBelow ? "top" : "bottom"} ${align === "end" ? "right" : "left"}`,
      });
    }

    updatePosition();
    window.addEventListener("resize", updatePosition);
    window.addEventListener("scroll", updatePosition, true);

    return () => {
      window.removeEventListener("resize", updatePosition);
      window.removeEventListener("scroll", updatePosition, true);
    };
  }, [align, open, portal]);

  useEffect(() => {
    if (!open || (portal && !mounted)) {
      return;
    }

    const items = panelRef.current ? enabledItems(panelRef.current) : [];
    const item =
      initialFocusRef.current === "last" ? items.at(-1) : items[0];
    item?.focus();

    function handlePointerDown(event: MouseEvent) {
      const target = event.target as Node;

      if (
        !wrapperRef.current?.contains(target) &&
        !panelRef.current?.contains(target)
      ) {
        changeOpen(false);
      }
    }

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        changeOpen(false);
        triggerRef.current?.focus();
        return;
      }

      if (event.key === "Tab") {
        // A menu is not a trap, so the default Tab is left alone to carry on
        // through the page. But it resolves the next control from whatever has
        // focus once this returns, and closing unmounts the focused item — so
        // focus is parked on the trigger first. Tabbing then continues from the
        // menu's own place in the sequence instead of restarting at <body>.
        triggerRef.current?.focus();
        changeOpen(false);
        return;
      }

      if (!panelRef.current) {
        return;
      }

      const items = enabledItems(panelRef.current);

      if (items.length === 0) {
        return;
      }

      const currentIndex = items.indexOf(document.activeElement as HTMLElement);
      let nextIndex: number | null = null;

      if (event.key === "Home") {
        nextIndex = 0;
      } else if (event.key === "End") {
        nextIndex = items.length - 1;
      } else if (event.key === "ArrowDown") {
        nextIndex = (Math.max(currentIndex, -1) + 1) % items.length;
      } else if (event.key === "ArrowUp") {
        nextIndex =
          currentIndex <= 0 ? items.length - 1 : currentIndex - 1;
      }

      if (nextIndex !== null) {
        event.preventDefault();
        items[nextIndex]?.focus();
      }
    }

    document.addEventListener("mousedown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);

    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [changeOpen, mounted, open, portal]);

  const panel = open ? (
    <div
      ref={panelRef}
      data-menu-panel=""
      style={portal ? portalStyle : undefined}
      className={[
        portal
          ? "fixed z-50"
          : side === "top"
            ? "absolute bottom-[calc(100%+8px)] z-40"
            : "absolute top-[calc(100%+8px)] z-40",
        !portal && (align === "end" ? "right-0" : "left-0"),
        !panelClassName ? "w-60" : "",
        "rounded-panel border border-border-strong bg-surface p-1 shadow-[var(--shadow)]",
        portal && !portalStyle ? "invisible" : "",
        panelClassName,
      ]
        .filter(Boolean)
        .join(" ")}
      onClick={(event) => {
        const target = event.target;
        const item =
          target instanceof Element
            ? target.closest<HTMLElement>("[role='menuitem']")
            : null;

        if (
          !item ||
          item.getAttribute("aria-disabled") === "true" ||
          (item instanceof HTMLButtonElement && item.disabled)
        ) {
          return;
        }

        // A submit item has to outlive the click that activated it. The
        // browser runs a submit button's activation behavior after the click
        // has finished dispatching, and it starts by looking up the button's
        // form owner — so unmounting the panel here would disconnect the form
        // and the submission would be dropped without a trace. Those items
        // close from onSubmit below instead.
        if (item instanceof HTMLButtonElement && item.type === "submit") {
          return;
        }

        // An email link leaves the page as it was, so focus needs a place on it.
        if (item instanceof HTMLAnchorElement && item.protocol === "mailto:") {
          triggerRef.current?.focus();
        }

        changeOpen(false);
      }}
      onSubmit={() => {
        // Reached after the form itself has handled the submit: a React action
        // form has already called preventDefault and invoked its action, so the
        // panel has done its job and can go.
        changeOpen(false);
      }}
    >
      {header}
      <div id={menuId} role="menu" aria-label={triggerLabel}>
        {children}
      </div>
    </div>
  ) : null;

  return (
    <div
      ref={wrapperRef}
      className={[
        // The wrapper has to be positioned so a non-portal panel anchors to
        // it, but only one position utility can win. Tailwind emits
        // `.absolute` before `.relative`, so a default `relative` beside a
        // caller's `absolute` silently beats it — which put every sidebar
        // chat's actions button in normal flow as a second, invisible row.
        hasPositionUtility(wrapperClassName) ? null : "relative",
        wrapperClassName,
      ]
        .filter(Boolean)
        .join(" ")}
    >
      <button
        ref={triggerRef}
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        aria-label={triggerLabel}
        title={triggerTitle}
        onClick={() => {
          initialFocusRef.current = "first";
          changeOpen(!open);
        }}
        onKeyDown={(event) => {
          if (event.key !== "ArrowDown" && event.key !== "ArrowUp") {
            return;
          }

          event.preventDefault();
          initialFocusRef.current =
            event.key === "ArrowUp" ? "last" : "first";
          changeOpen(true);
        }}
        className={triggerClassName}
      >
        {trigger}
      </button>

      {portal && mounted ? createPortal(panel, document.body) : panel}
    </div>
  );
}

type MenuItemProps = {
  children: ReactNode;
  onSelect: () => void;
  tone?: "default" | "danger";
  disabled?: boolean;
  type?: "button" | "submit";
  className?: string;
  /** The id of text that says more, such as a line in the menu's header. */
  describedBy?: string;
};

export function MenuItem({
  children,
  onSelect,
  tone = "default",
  disabled = false,
  type = "button",
  className,
  describedBy,
}: MenuItemProps) {
  return (
    <button
      type={type}
      role="menuitem"
      onClick={onSelect}
      disabled={disabled}
      aria-describedby={describedBy}
      className={[
        "flex w-full items-center gap-2.5 rounded-row px-2.5 py-1.5 text-left text-ui transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:text-disabled",
        tone === "danger"
          ? "text-warning hover:bg-warning/10"
          : "text-foreground hover:bg-active",
        className,
      ].join(" ")}
    >
      {children}
    </button>
  );
}

/** For a link that can't be a MenuLinkItem, such as one that fills in its own address. */
export const menuLinkClassName =
  "flex w-full items-center gap-2.5 rounded-row px-2.5 py-1.5 text-left text-ui text-foreground transition-colors hover:bg-active focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

/**
 * An item that navigates rather than acting.
 *
 * An in-app page goes through `next/link`, and that is load-bearing rather
 * than a nicety: a plain `<a>` is a full document load, which throws away the
 * app shell, the sidebar's state and the client cache just to change pages.
 *
 * Two separate choices, kept separate on purpose:
 *
 * - `native` renders a plain anchor, so the browser makes the request itself.
 *   For a route handler — the client router has no business fetching a file.
 * - `download` adds the HTML `download` attribute, and implies `native`.
 *
 * They are not the same thing. The `download` attribute makes the browser save
 * whatever the final response is, redirects included — so on a route that
 * redirects an expired session to /login, it saves the login page as a file
 * instead of taking the student there. A route that answers with
 * `Content-Disposition: attachment` already downloads as a `native` link, and
 * still lets a redirect navigate.
 */
export function MenuLinkItem({
  children,
  href,
  native,
  download,
  newTab,
}: {
  children: ReactNode;
  href: string;
  /** A full browser request rather than a client navigation. */
  native?: boolean;
  /** The HTML download attribute. Only for a URL that never redirects. */
  download?: boolean;
  /** Opens in a new tab, as a native link. */
  newTab?: boolean;
}) {
  if (native || download || newTab) {
    return (
      <a
        role="menuitem"
        href={href}
        {...(download ? { download: "" } : {})}
        {...(newTab ? { target: "_blank", rel: "noreferrer" } : {})}
        className={menuLinkClassName}
      >
        {children}
      </a>
    );
  }

  return (
    <Link role="menuitem" href={href} className={menuLinkClassName}>
      {children}
    </Link>
  );
}

export function MenuSeparator() {
  return <div role="separator" className="mx-1 my-1 h-px bg-border" />;
}
