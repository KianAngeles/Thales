"use client";

import { useRef, useState, type ReactNode } from "react";

// The rail is the only interactive part of settings, so it is the only part
// that ships to the browser. Panels arrive already rendered from the server —
// see settings-content.tsx for why that matters.

export type SettingsSectionId =
  | "general"
  | "appearance"
  | "notifications"
  | "study-review"
  | "streaks"
  | "study-partner"
  | "research"
  | "account"
  | "usage"
  | "plan"
  | "data";

type SettingsGroup = {
  label: string;
  sections: ReadonlyArray<{ id: SettingsSectionId; label: string }>;
};

// Order here is the order in the rail. Labels are short on purpose: the rail
// is a fixed narrow column, and a wrapping nav item reads as two items.
const groups: ReadonlyArray<SettingsGroup> = [
  {
    label: "Workspace",
    sections: [
      { id: "general", label: "General" },
      { id: "appearance", label: "Appearance" },
      { id: "notifications", label: "Notifications" },
    ],
  },
  {
    label: "Studying",
    sections: [
      { id: "study-review", label: "Study & review" },
      { id: "streaks", label: "Streaks & goals" },
      { id: "study-partner", label: "Study Partner" },
      { id: "research", label: "Research" },
    ],
  },
  {
    label: "Account",
    sections: [
      { id: "account", label: "Account" },
      { id: "usage", label: "Usage" },
      { id: "plan", label: "Plan & limits" },
      { id: "data", label: "Data & privacy" },
    ],
  },
];

const orderedIds = groups.flatMap((group) =>
  group.sections.map((section) => section.id),
);

const tabId = (id: SettingsSectionId) => `settings-tab-${id}`;
const panelId = (id: SettingsSectionId) => `settings-panel-${id}`;

export function SettingsShell({
  panels,
  variant = "page",
  initialSection,
}: {
  panels: Record<SettingsSectionId, ReactNode>;
  initialSection?: string;
  /**
   * In the overlay the panel gets its own scroll container, so a long section
   * moves under a rail that stays put. On the page there is nothing to scroll
   * against — the window already does it.
   */
  variant?: "dialog" | "page";
}) {
  const [active, setActive] = useState<SettingsSectionId>(() => orderedIds.find((id) => id === initialSection) ?? "general");
  const tabRefs = useRef(new Map<SettingsSectionId, HTMLButtonElement>());

  // Arrow keys move between tabs, which is what a tablist is expected to do
  // and the only way to reach the tenth section without ten Tab presses —
  // roving tabIndex means Tab leaves the rail rather than walking it.
  function handleKeyDown(event: React.KeyboardEvent<HTMLDivElement>) {
    const current = orderedIds.indexOf(active);
    let next: SettingsSectionId | null = null;

    if (event.key === "ArrowDown" || event.key === "ArrowRight") {
      next = orderedIds[(current + 1) % orderedIds.length];
    } else if (event.key === "ArrowUp" || event.key === "ArrowLeft") {
      next = orderedIds[(current - 1 + orderedIds.length) % orderedIds.length];
    } else if (event.key === "Home") {
      next = orderedIds[0];
    } else if (event.key === "End") {
      next = orderedIds[orderedIds.length - 1];
    }

    if (!next) {
      return;
    }

    event.preventDefault();
    setActive(next);
    tabRefs.current.get(next)?.focus();
  }

  return (
    <div className="flex flex-col gap-6 lg:flex-row lg:gap-8">
      <div
        role="tablist"
        aria-label="Settings sections"
        aria-orientation="vertical"
        onKeyDown={handleKeyDown}
        // Below lg the rail is a single scrolling row of pills, so the group
        // headers are dropped rather than stacked — see the hidden class on
        // each one.
        className="-mx-1 flex shrink-0 gap-1 overflow-x-auto px-1 pb-1 lg:mx-0 lg:w-52 lg:flex-col lg:gap-0 lg:overflow-visible lg:px-0 lg:pb-0"
      >
        {groups.map((group) => (
          <div
            key={group.label}
            // Grouping is presentational: a tablist's children should read as
            // tabs, not as three nested containers.
            role="presentation"
            className="contents lg:block lg:[&:not(:first-child)]:mt-5"
          >
            <p className="hidden text-xs font-semibold uppercase tracking-[0.16em] text-muted lg:block lg:px-3 lg:pb-2">
              {group.label}
            </p>

            {group.sections.map((section) => {
              const selected = section.id === active;

              return (
                <button
                  key={section.id}
                  ref={(node) => {
                    if (node) {
                      tabRefs.current.set(section.id, node);
                    } else {
                      tabRefs.current.delete(section.id);
                    }
                  }}
                  type="button"
                  role="tab"
                  id={tabId(section.id)}
                  aria-selected={selected}
                  aria-controls={panelId(section.id)}
                  tabIndex={selected ? 0 : -1}
                  onClick={() => setActive(section.id)}
                  className={[
                    "shrink-0 whitespace-nowrap rounded-xl px-3 py-2 text-sm font-semibold transition-colors lg:w-full lg:text-left",
                    selected
                      ? "bg-primary text-white shadow-lg shadow-primary/20"
                      : "text-muted hover:bg-surface-strong hover:text-foreground",
                  ].join(" ")}
                >
                  {section.label}
                </button>
              );
            })}
          </div>
        ))}
      </div>

      <div
        // Remounted per section so a panel scrolled to its end does not hand
        // its scroll position to the next one, which is usually shorter.
        key={active}
        role="tabpanel"
        id={panelId(active)}
        aria-labelledby={tabId(active)}
        // Focusable so a keyboard reader can Tab out of the rail and into the
        // panel even when the panel holds nothing focusable of its own.
        tabIndex={0}
        className={[
          "min-w-0 flex-1 outline-none",
          // The floor matters more than the ceiling: without it the overlay
          // resizes every time you move between a seven-row section and a
          // three-row one.
          variant === "dialog"
            ? "max-h-[60vh] min-h-80 overflow-y-auto pr-1"
            : "",
        ]
          .filter(Boolean)
          .join(" ")}
      >
        {/* Only the active panel is mounted. Dialog's initial-focus query does
            not filter on visibility, so nine hidden panels would let it focus
            a control inside one of them on open. */}
        {panels[active]}
      </div>
    </div>
  );
}
