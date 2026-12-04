"use client";

import {
  radioGroupKeyDown,
  radioTabIndex,
  usePreferenceControl,
} from "@/src/features/settings/ui/settings-controls";
import { THEME_OPTIONS, type Theme } from "@/src/features/settings/domain/defaults";

// The theme setting as three preview tiles. Same field, same values and the
// same save as the segmented control it replaces: the choice is written the
// moment it is picked, and the root layout applies it from the appearance
// cookie on the refresh that follows.
//
// Each preview has to show its own theme whatever the page is in, so the
// colours come from the `.theme-swatch-*` classes in globals.css rather than
// from the page tokens.

const themeValues = THEME_OPTIONS.map((option) => option.value);

function MiniWindow({ swatch }: { swatch: "light" | "dark" }) {
  return (
    <span className={`theme-swatch-${swatch} flex h-full min-w-0 flex-1 bg-(--swatch-bg)`}>
      <span className="w-[28%] bg-(--swatch-side)" />
      <span className="flex flex-1 flex-col gap-[5px] p-2">
        <span className="h-1.5 w-3/5 rounded-[2px] bg-(--swatch-line)" />
        <span className="h-1 w-[85%] rounded-[2px] bg-(--swatch-line-2)" />
        <span className="h-1 w-[85%] rounded-[2px] bg-(--swatch-line-2)" />
      </span>
    </span>
  );
}

export function ThemeTiles({ theme }: { theme: Theme }) {
  const { optimisticValue, pending, save } = usePreferenceControl("theme", theme);

  return (
    <div
      role="radiogroup"
      aria-label="Theme"
      onKeyDown={(event) => radioGroupKeyDown(event, themeValues, optimisticValue, save)}
      className={"grid grid-cols-3 gap-2 sm:gap-3 " + (pending ? "opacity-70" : "")}
    >
      {THEME_OPTIONS.map((option) => {
        const checked = option.value === optimisticValue;

        return (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={checked}
            tabIndex={radioTabIndex(themeValues, optimisticValue, option.value)}
            onClick={() => save(option.value)}
            className={[
              "flex min-w-0 flex-col gap-2.5 rounded-card border p-2 text-left transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring sm:p-2.5",
              checked
                ? "border-foreground"
                : "border-border-strong hover:border-border-stronger",
            ].join(" ")}
          >
            <span
              aria-hidden="true"
              className="flex h-14 w-full overflow-hidden rounded-control border border-border-strong sm:h-[84px]"
            >
              {option.value === "system" ? (
                <>
                  <MiniWindow swatch="dark" />
                  <MiniWindow swatch="light" />
                </>
              ) : (
                <MiniWindow swatch={option.value} />
              )}
            </span>
            <span className="flex w-full items-center justify-between gap-2">
              <span className="truncate text-ui font-medium text-foreground">{option.label}</span>
              <span
                aria-hidden="true"
                className={
                  "size-3.5 shrink-0 rounded-full " +
                  (checked ? "border-4 border-foreground" : "border-[1.5px] border-disabled")
                }
              />
            </span>
          </button>
        );
      })}
    </div>
  );
}
