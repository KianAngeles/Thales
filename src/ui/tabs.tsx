"use client";

import { useRef } from "react";

// The underline tab strip.
//
// `Segmented` next door is deliberately a radiogroup — its own comment says
// "these pick a value, they do not switch between panels of content". This is
// the other half of that sentence: a real tablist, wired to panels, so a screen
// reader announces "tab 3 of 6" and Home/End work.
//
// Keyboard follows the WAI-ARIA automatic-activation pattern, which matches
// Segmented's behaviour: arrows move focus and select in one step, because
// every panel here is already rendered and switching costs nothing.

export type TabItem<T> = {
  value: T;
  label: string;
  /** A count shown after the label, e.g. the number of flashcards. */
  count?: number;
  /** A short note shown after the label instead of a count, e.g. "72%". */
  meta?: string;
};

type TabsProps<T> = {
  label: string;
  items: TabItem<T>[];
  value: T;
  onChange: (value: T) => void;
  /** Prefix for the `id` / `aria-controls` pair tying a tab to its panel. */
  idPrefix: string;
  className?: string;
};

export function tabPanelId(idPrefix: string, value: string) {
  return `${idPrefix}-panel-${value}`;
}

export function Tabs<T extends string>({
  label,
  items,
  value,
  onChange,
  idPrefix,
  className,
}: TabsProps<T>) {
  const containerRef = useRef<HTMLDivElement>(null);

  function focusAndSelect(index: number) {
    onChange(items[index].value);
    containerRef.current?.querySelectorAll("button")[index]?.focus();
  }

  function handleKeyDown(event: React.KeyboardEvent<HTMLDivElement>) {
    const currentIndex = items.findIndex((item) => item.value === value);

    if (event.key === "Home") {
      event.preventDefault();
      focusAndSelect(0);
      return;
    }

    if (event.key === "End") {
      event.preventDefault();
      focusAndSelect(items.length - 1);
      return;
    }

    const step =
      event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;

    if (step === 0) {
      return;
    }

    event.preventDefault();
    focusAndSelect((currentIndex + step + items.length) % items.length);
  }

  return (
    <div
      ref={containerRef}
      role="tablist"
      aria-label={label}
      onKeyDown={handleKeyDown}
      className={[
        "thin-scrollbar flex gap-1 overflow-x-auto border-b border-border",
        className,
      ]
        .filter(Boolean)
        .join(" ")}
    >
      {items.map((item) => {
        const selected = item.value === value;

        return (
          <button
            key={item.value}
            type="button"
            role="tab"
            id={`${idPrefix}-tab-${item.value}`}
            aria-selected={selected}
            aria-controls={tabPanelId(idPrefix, item.value)}
            tabIndex={selected ? 0 : -1}
            onClick={() => onChange(item.value)}
            className={[
              "inline-flex shrink-0 items-center gap-2 whitespace-nowrap px-3 py-2.5 text-ui font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
              // An inset shadow rather than a border, so the underline sits on
              // top of the strip's own bottom border instead of displacing it.
              selected
                ? "text-foreground shadow-[inset_0_-2px_0_0_var(--foreground)]"
                : "text-muted hover:text-foreground",
            ].join(" ")}
          >
            {item.label}
            {typeof item.count === "number" || item.meta ? (
              <span className="font-mono text-label text-faint">{item.meta ?? item.count}</span>
            ) : null}
          </button>
        );
      })}
    </div>
  );
}
