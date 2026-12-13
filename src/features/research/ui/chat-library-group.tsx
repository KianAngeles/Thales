"use client";

import { useId } from "react";
import type { LibraryLive, LibraryMatch } from "@/src/features/research/domain/chat-reply";
import { OUTCOME_TEXT, type ImportStatus } from "@/src/features/research/domain/library-outcome";
import { formatDisplayDateIn } from "@/src/ui/format/dates";

// The "From your Library" rows shared by the papers card and the no-sources
// card. Titles are React text nodes only; nothing here is ever HTML.

export { OUTCOME_TEXT, type ImportStatus };

export const libraryKey = (documentId: string) => "library:" + documentId;


/** A row with no live entry is addable: the card is only ever a hint. */
function stateOf(live: LibraryLive | undefined, documentId: string) {
  return live?.[documentId]?.state ?? "addable";
}

/** Whether a Library row can be ticked now: live state addable and not already handled this visit. */
export function librarySelectable(
  live: LibraryLive | undefined, documentId: string, outcome: ImportStatus | undefined,
) {
  if (outcome === "added" || outcome === "merged" || outcome === "already") return false;
  return stateOf(live, documentId) === "addable";
}

export function LibraryGroup({ matches, live, selected, outcomeFor, onToggle, extraFor, disabled, timeZone }: {
  matches: readonly LibraryMatch[];
  live: LibraryLive | undefined;
  selected: ReadonlySet<string>;
  outcomeFor: (key: string) => ImportStatus | undefined;
  onToggle: (key: string, on: boolean) => void;
  /** Extra line under a row, such as a retry button. */
  extraFor?: (key: string) => React.ReactNode;
  disabled?: boolean;
  /** The student's stored time zone, for the added date. */
  timeZone?: string | null;
}) {
  const groupId = useId();
  return (
    <section aria-label="From your Library" className="min-w-0">
      <h4 className="px-3.5 pt-2.5 text-meta font-medium text-muted">From your Library</h4>
      <ul className="divide-y divide-border">
        {matches.map((match, index) => {
          const key = libraryKey(match.documentId);
          const entry = live?.[match.documentId];
          const state = stateOf(live, match.documentId);
          const outcome = outcomeFor(key);
          const canTick = !disabled && librarySelectable(live, match.documentId, outcome);
          const boxId = `${groupId}-${index}`;
          const addedAt = entry?.addedAt ? formatDisplayDateIn(entry.addedAt, timeZone) : null;
          return (
            <li key={key} className="px-3.5">
              <label htmlFor={boxId} className="flex min-h-11 min-w-0 cursor-pointer items-start gap-3 py-2.5 has-disabled:cursor-default">
                <input id={boxId} type="checkbox" className="mt-0.5 size-4 shrink-0 accent-primary"
                  checked={selected.has(key) && canTick} disabled={!canTick}
                  onChange={(event) => onToggle(key, event.target.checked)} />
                <span className="flex min-w-0 flex-col gap-0.5">
                  <span className="truncate text-ui font-medium text-foreground">{match.title}</span>
                  <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-meta text-muted">
                    {state === "removed" ? <span className="font-medium text-warning">Removed from your Library</span> : null}
                    {state !== "removed" && addedAt ? <span>{`Added to your Library ${addedAt}`}</span> : null}
                    {state === "in-project" && !outcome ? <span className="font-medium text-foreground">In project</span> : null}
                  </span>
                </span>
              </label>
              {outcome ? (
                <p aria-live="polite" className="pb-2.5 pl-7 text-meta font-medium text-foreground">
                  {OUTCOME_TEXT[outcome]}
                  {extraFor?.(key)}
                </p>
              ) : null}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
