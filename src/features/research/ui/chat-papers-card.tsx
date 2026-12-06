"use client";

import { useId, useState } from "react";
import type { PaperCardRow, PapersCard } from "@/src/features/research/domain/chat-reply";
import { scholarAccessLabel } from "@/src/features/research/domain/scholar-access";
import { SCHOLAR_PROVIDER_LABELS } from "@/src/features/research/domain/scholar";
import { Button } from "@/src/ui/button";

// Search results as a chat turn. Titles are React text nodes only; nothing here
// is ever HTML. Adding and reading are wired by the parent through onAdd.

export type ChatPapersCardProps = {
  card: PapersCard;
  projectId: string;
  sessionId: string;
  messageId: string;
  onAdd?: (keys: string[], acceptSimilar: string[]) => void;
  busy?: boolean;
};

function metaLine(row: PaperCardRow) {
  const names = row.authors.slice(0, 3).map((author) => author.family).filter(Boolean).join(", ");
  const authors = names ? names + (row.authors.length > 3 ? " et al." : "") : "Unknown authors";
  return [authors, row.year, row.publication].filter((part) => part !== null && part !== undefined && part !== "").join(" · ");
}

export function ChatPapersCard({ card, onAdd, busy }: ChatPapersCardProps) {
  const groupId = useId();
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [anyway, setAnyway] = useState<ReadonlySet<string>>(new Set());

  const selectable = (row: PaperCardRow) => {
    const kind = row.projectMatch?.kind;
    return !kind || (kind === "similar" && anyway.has(row.key));
  };
  const chosen = card.results.filter((row) => selected.has(row.key) && selectable(row));

  function toggle(set: ReadonlySet<string>, key: string, on: boolean) {
    const next = new Set(set);
    if (on) next.add(key); else next.delete(key);
    return next;
  }

  return (
    <section aria-label="Paper results" className="min-w-0 rounded-panel border border-border bg-surface">
      <header className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-3 gap-y-1 border-b border-border px-3.5 py-2.5">
        <h3 className="min-w-0 wrap-anywhere text-ui font-medium text-foreground">{`Papers for "${card.query}"`}</h3>
        <p className="shrink-0 text-meta text-muted">{`${card.results.length} ${card.results.length === 1 ? "result" : "results"}`}</p>
      </header>
      <ul className="divide-y divide-border">
        {card.results.map((row, index) => {
          const kind = row.projectMatch?.kind;
          const boxId = `${groupId}-${index}`;
          return (
            <li key={row.key} className="px-3.5">
              <label htmlFor={boxId} className="flex min-h-11 min-w-0 cursor-pointer items-start gap-3 py-2.5 has-disabled:cursor-default">
                <input id={boxId} type="checkbox" className="mt-0.5 size-4 shrink-0 accent-primary"
                  checked={selected.has(row.key) && selectable(row)} disabled={!selectable(row)}
                  onChange={(event) => setSelected((current) => toggle(current, row.key, event.target.checked))} />
                <span className="flex min-w-0 flex-col gap-0.5">
                  <span className="wrap-anywhere text-ui font-medium text-foreground">{row.title}</span>
                  <span className="wrap-anywhere text-meta text-muted">{metaLine(row)}</span>
                  <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-meta text-muted">
                    <span>{scholarAccessLabel(row)}</span>
                    <span className="text-faint">{SCHOLAR_PROVIDER_LABELS[row.provider] ?? row.provider}</span>
                    {kind === "same" ? <span className="font-medium text-foreground">In project</span> : null}
                    {kind === "similar" ? <span className="font-medium text-warning">Similar title in project</span> : null}
                  </span>
                </span>
              </label>
              {kind === "similar" ? (
                <label className="flex min-h-11 cursor-pointer items-center gap-2 pb-2 pl-7 text-meta text-muted">
                  <input type="checkbox" className="size-4 accent-primary" checked={anyway.has(row.key)}
                    onChange={(event) => {
                      setAnyway((current) => toggle(current, row.key, event.target.checked));
                      if (!event.target.checked) setSelected((current) => toggle(current, row.key, false));
                    }} />
                  Add anyway
                </label>
              ) : null}
            </li>
          );
        })}
      </ul>
      <footer className="sticky bottom-0 flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2 rounded-b-panel border-t border-border bg-surface px-3.5 py-2.5">
        <Button type="button" variant="ghost" size="sm" className="min-h-11"
          onClick={() => setSelected(new Set(card.results.filter(selectable).map((row) => row.key)))}>
          Select all new
        </Button>
        <p role="status" className="text-meta text-muted">{`${chosen.length} selected`}</p>
        <Button type="button" variant="primary" size="sm" className="ml-auto min-h-11"
          disabled={chosen.length === 0 || busy}
          onClick={() => onAdd?.(chosen.map((row) => row.key), chosen.filter((row) => row.projectMatch?.kind === "similar").map((row) => row.key))}>
          {`Add ${chosen.length} to project`}
        </Button>
      </footer>
    </section>
  );
}
