"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import type { NoSourcesCard } from "@/src/features/research/domain/chat-reply";
import { LibraryGroup, librarySelectable, type ImportStatus } from "@/src/features/research/ui/chat-library-group";
import { Button, buttonVariants } from "@/src/ui/button";

function noteText(sourceCount: number) {
  if (sourceCount === 1) {
    return "Your 1 source hasn't been read yet, so I can't answer from it. Add its PDF and read it in Sources, then ask again.";
  }
  if (sourceCount > 1) {
    return `None of your ${sourceCount} sources has been read yet, so I can't answer from them. Add their PDFs and read them in Sources, then ask again.`;
  }
  return "Add a few papers first so I can answer from them.";
}

// The text is UI-owned, so the stored card only carries the suggested query
// and, when the project has sources that cannot be read yet, how many.
export function ChatNoSourcesCard({ card, onSearch, disabled, sourcesHref, projectId, sessionId, messageId, timeZone }: {
  card: NoSourcesCard;
  onSearch: (query: string) => void;
  disabled?: boolean;
  /** Where the Sources panel tab lives. */
  sourcesHref?: string;
  projectId?: string;
  sessionId?: string;
  messageId?: string;
  timeZone?: string | null;
}) {
  const router = useRouter();
  const sourceCount = card.sourceCount ?? 0;
  const query = card.suggestQuery.trim();
  const matches = card.libraryMatches ?? [];
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [outcomes, setOutcomes] = useState<ReadonlyMap<string, ImportStatus>>(new Map());
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const canAct = Boolean(projectId && sessionId && messageId);
  const chosen = matches
    .map((match) => "library:" + match.documentId)
    .filter((key) => selected.has(key) && librarySelectable(card.libraryLive, key.slice("library:".length), outcomes.get(key)));

  async function add() {
    if (!canAct || adding || chosen.length === 0) return;
    setAdding(true);
    setError(null);
    try {
      const response = await fetch("/api/research/chat-papers/import", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ projectId, sessionId, messageId, keys: chosen, acceptSimilar: [] }),
      });
      const data = await response.json().catch(() => null);
      if (!response.ok) throw new Error(typeof data?.message === "string" ? data.message : "Something went wrong. Try again.");
      const next = new Map(outcomes);
      for (const result of data.results as Array<{ key: string; status: ImportStatus }>) next.set(result.key, result.status);
      setOutcomes(next);
      setSelected((current) => new Set([...current].filter((key) => !["added", "merged", "already"].includes(next.get(key) ?? ""))));
      router.refresh();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Something went wrong. Try again.");
    } finally {
      setAdding(false);
    }
  }

  return (
    <div className="flex min-w-0 flex-col items-start gap-2.5">
      <p className="text-reading leading-[1.7] text-body">{noteText(sourceCount)}</p>
      {matches.length > 0 ? (
        <div className="min-w-0 max-w-full self-stretch rounded-panel border border-border bg-surface">
          <LibraryGroup matches={matches} live={card.libraryLive} selected={selected} disabled={adding} timeZone={timeZone}
            outcomeFor={(key) => outcomes.get(key)}
            onToggle={(key, on) => setSelected((current) => {
              const next = new Set(current);
              if (on) next.add(key); else next.delete(key);
              return next;
            })} />
          <div className="px-3.5 pb-2.5">
            <Button type="button" variant="primary" size="sm" className="min-h-11"
              disabled={chosen.length === 0 || adding || !canAct} onClick={() => void add()}>
              {adding ? "Adding…" : "Add to project"}
            </Button>
          </div>
          {error ? <p role="alert" className="px-3.5 pb-2 text-meta text-warning">{error}</p> : null}
        </div>
      ) : null}
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        {sourceCount > 0 && sourcesHref ? (
          <Link href={sourcesHref} scroll={false} className={buttonVariants({ variant: "primary", size: "sm", className: "min-h-11" })}>
            Open Sources
          </Link>
        ) : null}
        {query.length >= 3 ? (
          <Button type="button" variant="secondary" size="sm" className="min-h-11 max-w-full wrap-anywhere text-left"
            disabled={disabled} onClick={() => onSearch(card.suggestQuery)}>
            {`Find papers on "${card.suggestQuery}"`}
          </Button>
        ) : null}
      </div>
    </div>
  );
}
