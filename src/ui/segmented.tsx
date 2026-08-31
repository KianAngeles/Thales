"use client";

import { useRef } from "react";

// The pill-group toggle. Four near-identical copies of this lived inside
// quiz-mode-chooser alone, and the library filter, the results filter and the
// length chooser all wanted a fifth.
//
// A radiogroup rather than a tablist: these pick a value, they do not switch
// between panels of content. That also buys the roving-tabindex + arrow-key
// behaviour QuizQuestionCard already establishes for single-select in this app.

export type SegmentedOption<T> = {
  value: T;
  label: string;
};

type SegmentedProps<T> = {
  label: string;
  options: SegmentedOption<T>[];
  value: T;
  onChange: (value: T) => void;
  /** Fills the available width, for a chooser row rather than a toolbar. */
  block?: boolean;
  className?: string;
};

export function Segmented<T extends string | number | boolean>({
  label,
  options,
  value,
  onChange,
  block = false,
  className,
}: SegmentedProps<T>) {
  const containerRef = useRef<HTMLDivElement>(null);

  function handleKeyDown(event: React.KeyboardEvent<HTMLDivElement>) {
    const step =
      event.key === "ArrowRight" || event.key === "ArrowDown"
        ? 1
        : event.key === "ArrowLeft" || event.key === "ArrowUp"
          ? -1
          : 0;

    if (step === 0) {
      return;
    }

    event.preventDefault();

    const currentIndex = options.findIndex((option) => option.value === value);
    const nextIndex =
      (currentIndex + step + options.length) % options.length;
    const next = options[nextIndex];

    onChange(next.value);

    // Selection follows focus in a radiogroup, so move focus with it.
    const buttons = containerRef.current?.querySelectorAll("button");
    buttons?.[nextIndex]?.focus();
  }

  return (
    <div
      ref={containerRef}
      role="radiogroup"
      aria-label={label}
      onKeyDown={handleKeyDown}
      className={[
        "flex shrink-0 gap-0.5 rounded-full border border-border bg-surface/70 p-0.5",
        block ? "w-full" : "",
        className,
      ]
        .filter(Boolean)
        .join(" ")}
    >
      {options.map((option) => {
        const selected = option.value === value;

        return (
          <button
            key={String(option.value)}
            type="button"
            role="radio"
            aria-checked={selected}
            tabIndex={selected ? 0 : -1}
            onClick={() => onChange(option.value)}
            className={[
              "rounded-full px-4 py-2 text-sm font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
              block ? "flex-1" : "",
              selected
                ? "bg-primary text-on-primary shadow-[0_1px_3px_rgba(0,0,0,0.1)]"
                : "text-muted hover:text-foreground",
            ]
              .filter(Boolean)
              .join(" ")}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}
