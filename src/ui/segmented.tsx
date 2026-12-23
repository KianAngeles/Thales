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

type SegmentedProps<T> = (
  | { label: string; labelledBy?: undefined }
  /** The id of visible text that names the group, in place of `label`. */
  | { label?: undefined; labelledBy: string }
) & {
  options: SegmentedOption<T>[];
  value: T;
  onChange: (value: T) => void;
  /** Fills the available width, for a chooser row rather than a toolbar. */
  block?: boolean;
  /** `lg` is a full 44px high and wraps, for a choice inside a form. */
  size?: "md" | "lg";
  disabled?: boolean;
  className?: string;
};

export function Segmented<T extends string | number | boolean>({
  label,
  labelledBy,
  options,
  value,
  onChange,
  block = false,
  size = "md",
  disabled = false,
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
      aria-labelledby={labelledBy}
      aria-disabled={disabled || undefined}
      onKeyDown={handleKeyDown}
      className={[
        "flex shrink-0 gap-0.5 rounded-control border border-border-strong bg-surface p-0.5",
        block ? "w-full" : "",
        size === "lg" ? "flex-wrap" : "",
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
            disabled={disabled}
            onClick={() => onChange(option.value)}
            className={[
              "rounded-row px-3 py-1 text-ui font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50",
              // At its own width in `lg`, so a long label takes a second row
              // on a narrow phone rather than overflowing.
              block ? (size === "lg" ? "flex-auto" : "flex-1") : "",
              size === "lg" ? "min-h-11" : "",
              selected
                ? "bg-active text-foreground"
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
