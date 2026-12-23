"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  SETTINGS_GROUPS,
  sectionIdsOf,
  type SettingsGroup,
  type SettingsSectionId,
} from "@/src/features/settings/ui/settings-sections";

export type { SettingsSectionId } from "@/src/features/settings/ui/settings-sections";

// The frame of the settings page: the heading, the section nav, and the column
// the sections sit in. Only the nav is interactive, so only this file ships to
// the browser as the frame. The sections arrive already rendered from the
// server (see settings-content.tsx).
//
// Every section is on the page at once and the nav links to each by anchor.
// From md up the nav is a sticky column on the left; below md it is a row of
// chips that scrolls sideways and sticks to the top of the page.

/** How far below the top of the viewport a section's heading counts as "reached". */
const REACHED_OFFSET = 96;

export function SettingsShell({
  children,
  initialSection,
  ownerGroup,
}: {
  children: ReactNode;
  /** The owner's own nav group. Sent by the server, so nobody else receives it. */
  ownerGroup?: SettingsGroup;
  /** From an old `?section=` link. Scrolled to on load, then swapped for a #hash. */
  initialSection?: string;
}) {
  // Set once: every save sends the props again, and the effects below must not
  // start over when it does.
  const [{ groups, ids }] = useState(() => {
    const groups = ownerGroup ? [...SETTINGS_GROUPS, ownerGroup] : SETTINGS_GROUPS;
    return { groups, ids: sectionIdsOf(groups) };
  });
  const [active, setActive] = useState<SettingsSectionId>(
    () => ids.find((id) => id === initialSection) ?? "general",
  );
  // A section the reader picked in the nav. The scroll position decides the
  // highlight everywhere else, but a short section at the end of the page can
  // never reach the top, so without this picking it would highlight the one
  // before it. Released as soon as the reader scrolls on their own.
  const picked = useRef<SettingsSectionId | null>(null);
  const chipRow = useRef<HTMLDivElement>(null);
  const links = useRef(new Map<SettingsSectionId, HTMLAnchorElement>());

  // An old link that named a section as a query parameter lands on that
  // section, and the address becomes the anchor form a reader would copy now.
  useEffect(() => {
    const section = ids.find((id) => id === initialSection);
    if (!section) {
      return;
    }

    document.getElementById(section)?.scrollIntoView({ block: "start" });
    picked.current = section;
    window.history.replaceState(window.history.state, "", `/settings#${section}`);
  }, [ids, initialSection]);

  useEffect(() => {
    let frame = 0;

    function sectionInView(id: SettingsSectionId) {
      const rect = document.getElementById(id)?.getBoundingClientRect();
      return rect ? rect.bottom > 0 && rect.top < window.innerHeight : false;
    }

    function update() {
      frame = 0;

      if (picked.current && sectionInView(picked.current)) {
        setActive(picked.current);
        return;
      }
      picked.current = null;

      let current: SettingsSectionId = ids[0];
      for (const id of ids) {
        const top = document.getElementById(id)?.getBoundingClientRect().top;
        if (top !== undefined && top - REACHED_OFFSET <= 0) {
          current = id;
        }
      }

      // Scrolled to the very end: the last section is the one being read,
      // even though it is too short to reach the top.
      const atEnd =
        window.scrollY > 0 &&
        window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 2;

      setActive(atEnd ? ids[ids.length - 1] : current);
    }

    function schedule() {
      if (!frame) {
        frame = window.requestAnimationFrame(update);
      }
    }

    function followHash() {
      const hash = window.location.hash.slice(1);
      const id = ids.find((section) => section === hash);
      if (id) {
        picked.current = id;
        setActive(id);
      }
    }

    function release() {
      picked.current = null;
    }

    followHash();
    schedule();
    window.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule);
    window.addEventListener("hashchange", followHash);
    window.addEventListener("wheel", release, { passive: true });
    window.addEventListener("touchstart", release, { passive: true });
    window.addEventListener("keydown", release);

    return () => {
      if (frame) {
        window.cancelAnimationFrame(frame);
      }
      window.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
      window.removeEventListener("hashchange", followHash);
      window.removeEventListener("wheel", release);
      window.removeEventListener("touchstart", release);
      window.removeEventListener("keydown", release);
    };
  }, [ids]);

  // On a phone the chip row scrolls sideways; keep the current chip in it.
  // Only the row moves, never the page.
  useEffect(() => {
    const row = chipRow.current;
    const link = links.current.get(active);
    if (!row || !link || row.scrollWidth <= row.clientWidth) {
      return;
    }

    const start = link.offsetLeft - row.offsetLeft;
    const end = start + link.offsetWidth;
    if (start < row.scrollLeft + 16 || end > row.scrollLeft + row.clientWidth - 16) {
      row.scrollTo({ left: Math.max(0, start - 16) });
    }
  }, [active]);

  return (
    // 16px gutters on a phone: the app's main column pads 24px, so this pulls
    // 8px back on each side until md. From md the content spans both rows and
    // the second row is 1fr, so its height lands there and not under the h1.
    // From md the frame is capped at its natural width (190 nav + 40 gap + 700
    // content) and centred, so a wide window gets even margins rather than an
    // empty right half.
    <div className="-mx-2 grid grid-cols-[minmax(0,1fr)] md:mx-auto md:w-full md:max-w-[930px] md:grid-cols-[190px_minmax(0,1fr)] md:grid-rows-[auto_1fr] md:gap-x-10">
      <h1 className="text-title font-semibold tracking-[-0.01em] text-foreground md:col-start-1 md:row-start-1 md:px-2">
        Settings
      </h1>

      <nav
        aria-label="Settings sections"
        className="sticky top-0 z-10 -mx-4 mt-2 border-b border-border bg-background md:top-6 md:col-start-1 md:row-start-2 md:mx-0 md:mt-3.5 md:self-start md:border-b-0 md:bg-transparent"
      >
        <div
          ref={chipRow}
          className="flex gap-1.5 overflow-x-auto px-4 py-2 [scrollbar-width:none] md:flex-col md:gap-3.5 md:overflow-visible md:p-0"
        >
          {groups.map((group) => {
            const labelId = `settings-nav-${group.label.toLowerCase()}`;

            return (
              <div
                key={group.label}
                role="group"
                aria-labelledby={labelId}
                // A single row of chips on a phone, so the group headings are
                // dropped there rather than stacked between chips.
                className="contents md:flex md:flex-col md:gap-px"
              >
                <p id={labelId} className="hidden px-2 pb-1.5 text-label font-medium text-faint md:block">
                  {group.label}
                </p>

                {group.sections.map((section) => {
                  const current = section.id === active;

                  return (
                    <a
                      key={section.id}
                      ref={(node) => {
                        if (node) {
                          links.current.set(section.id, node);
                        } else {
                          links.current.delete(section.id);
                        }
                      }}
                      href={`#${section.id}`}
                      aria-current={current ? "location" : undefined}
                      onClick={() => {
                        picked.current = section.id;
                        setActive(section.id);
                      }}
                      className={[
                        "flex h-8 shrink-0 items-center whitespace-nowrap rounded-full border px-3 text-meta transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring md:h-auto md:rounded-row md:border-transparent md:px-2 md:py-1.5 md:text-ui",
                        current
                          ? "border-border-stronger bg-active font-medium text-foreground"
                          : "border-border text-muted hover:bg-surface-2 hover:text-foreground",
                      ].join(" ")}
                    >
                      {section.label}
                    </a>
                  );
                })}
              </div>
            );
          })}
        </div>
      </nav>

      <div className="mt-5 flex min-w-0 max-w-[700px] flex-col gap-7 md:col-start-2 md:row-span-2 md:row-start-1 md:mt-0 md:pt-11">
        {children}
      </div>
    </div>
  );
}
