"use client";

import Link from "next/link";
import { useId, useState } from "react";
import type { ClaimSourceLabel } from "@/src/features/research/ui/claim-chip";
import { Button } from "@/src/ui/button";
import { Input } from "@/src/ui/input";

/** Select an existing project source; never manufacture a citation from a query. */
export function CitationPicker({
  projectId,
  sources,
  onInsert,
  onClose,
}: {
  projectId: string;
  sources: Map<string, ClaimSourceLabel>;
  onInsert: (sourceId: string) => void;
  onClose: () => void;
}) {
  const ids = useId();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const search = query.trim().toLocaleLowerCase();
  const matches = Array.from(sources.values()).filter((source) =>
    `${source.label} ${source.title ?? ""}`.toLocaleLowerCase().includes(search),
  );

  function close() {
    setOpen(false);
    setQuery("");
    onClose();
  }

  return (
    <div className="space-y-3" onKeyDown={(event) => {
      if (open && event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        close();
      }
    }}>
      <Button size="sm" variant="secondary" aria-expanded={open} aria-controls={`${ids}-picker`} onClick={() => {
        if (open) close();
        else setOpen(true);
      }}>
        Insert citation
      </Button>

      {open ? (
        <section id={`${ids}-picker`} aria-labelledby={`${ids}-title`} className="space-y-3 rounded-2xl border border-border bg-surface px-4 py-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h4 id={`${ids}-title`} className="font-sans text-sm font-semibold tracking-normal text-foreground">Cite a project source</h4>
            <Button size="sm" variant="ghost" onClick={close}>Cancel citation</Button>
          </div>
          <p id={`${ids}-help`} className="text-xs leading-5 text-muted">
            Inserts at your cursor, or after the selected words. Only sources in this project are offered; citing one does not assign it to this section or verify its claims.
          </p>
          {sources.size > 0 ? (
            <>
              <label htmlFor={`${ids}-search`} className="block text-sm font-medium text-foreground">Find a source</label>
              <Input id={`${ids}-search`} autoFocus type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search by author, year, or title" aria-describedby={`${ids}-help`} />
              <p role="status" className="text-xs text-muted">{matches.length} {matches.length === 1 ? "source" : "sources"} found</p>
              {matches.length > 0 ? (
                <ul className="max-h-64 space-y-1 overflow-y-auto">
                  {matches.map((source) => (
                    <li key={source.id}>
                      <button type="button" aria-label={`Cite ${source.title ?? source.label}`} className="w-full rounded-xl px-3 py-3 text-left transition-colors hover:bg-surface-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring" onClick={() => {
                        if (!sources.has(source.id)) return;
                        setOpen(false);
                        setQuery("");
                        onInsert(source.id);
                      }}>
                        <span className="block break-words text-sm font-semibold text-foreground">{source.label}</span>
                        {source.title && source.title !== source.label ? <span className="mt-1 block break-words text-xs leading-5 text-muted">{source.title}</span> : null}
                      </button>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-sm leading-6 text-muted">No project source matches this search. Add the source to this project before citing it.</p>
              )}
            </>
          ) : (
            <p className="text-sm leading-6 text-muted">There are no sources in this project yet. Add the source before citing it.</p>
          )}
          <Link href={`/research/${projectId}?tab=sources`} className="inline-flex rounded text-sm font-semibold text-primary underline underline-offset-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">Add a source in Sources</Link>
        </section>
      ) : null}
    </div>
  );
}
