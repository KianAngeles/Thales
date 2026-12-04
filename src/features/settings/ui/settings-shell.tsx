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
  /** `dialog` fills the overlay; `page` draws the same frame on the page. */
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

  // The same frame in both places: in the overlay it fills the dialog, and on
  // the page it is drawn as a bordered box of the dialog's size. Below md the
  // rail becomes a scrolling row of tabs above the panel.
  const dialog = variant === "dialog";

  return (
    <div
      className={
        dialog
          ? "flex h-full min-h-0 w-full flex-col md:flex-row"
          : "mx-auto flex w-full max-w-[960px] flex-col overflow-hidden rounded-dialog border border-border-strong bg-background md:h-[min(720px,calc(100dvh_-_4rem))] md:flex-row"
      }
    >
      <div className="flex shrink-0 flex-col gap-3 border-b border-border px-3 pb-2 pt-3.5 md:w-[230px] md:gap-4 md:overflow-y-auto md:border-b-0 md:border-r md:pb-4 md:pt-[18px]">
        {/* In the overlay the dialog is already named "Settings" by its own
            hidden heading, so this one is only the visible label. */}
        {dialog ? (
          <p aria-hidden="true" className="flex h-[30px] items-center px-2 text-[16px] font-semibold text-foreground md:h-auto">
            Settings
          </p>
        ) : (
          <h1 className="px-2 text-[16px] font-semibold text-foreground">Settings</h1>
        )}

        <div
          role="tablist"
          aria-label="Settings sections"
          aria-orientation="vertical"
          onKeyDown={handleKeyDown}
          // Below md the rail is a single scrolling row, so the group headers
          // are dropped rather than stacked — see the hidden class on each.
          className="-mx-1 flex gap-1 overflow-x-auto px-1 pb-1 [scrollbar-width:none] md:mx-0 md:flex-col md:gap-4 md:overflow-visible md:px-0 md:pb-0"
        >
          {groups.map((group) => (
            <div
              key={group.label}
              // Grouping is presentational: a tablist's children should read as
              // tabs, not as three nested containers.
              role="presentation"
              className="contents md:flex md:flex-col md:gap-px"
            >
              <p className="hidden px-2 pb-1.5 text-label font-medium text-faint md:block">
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
                      "shrink-0 whitespace-nowrap rounded-row px-2 py-1.5 text-ui transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring md:w-full md:text-left",
                      selected
                        ? "bg-active font-medium text-foreground"
                        : "text-muted hover:bg-surface-2 hover:text-foreground",
                    ].join(" ")}
                  >
                    {section.label}
                  </button>
                );
              })}
            </div>
          ))}
        </div>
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
          "min-w-0 flex-1 outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
          // Its own scroll area wherever the frame has a fixed height, so the
          // rail stays put while a long section moves.
          dialog ? "min-h-0 overflow-y-auto" : "md:min-h-0 md:overflow-y-auto",
        ].join(" ")}
      >
        {/* Only the active panel is mounted. Dialog's initial-focus query does
            not filter on visibility, so nine hidden panels would let it focus
            a control inside one of them on open. */}
        {panels[active]}
      </div>
    </div>
  );
}
