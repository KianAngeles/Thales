"use client";

import { useId, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { PaperCardRow, PapersCard } from "@/src/features/research/domain/chat-reply";
import { chatCardAccessLabel, scholarAccessLabel } from "@/src/features/research/domain/scholar-access";
import { canStoreScholarPdf } from "@/src/features/research/domain/scholar-pdf";
import { SCHOLAR_PROVIDER_LABELS } from "@/src/features/research/domain/scholar";
import { ChatPapersReading } from "@/src/features/research/ui/chat-papers-reading";
import { useResearchContextPanel } from "@/src/features/research/ui/project-context-panel";
import { Button } from "@/src/ui/button";

// Search results as a chat turn. Titles are React text nodes only; nothing here
// is ever HTML.

export type ChatPapersCardProps = {
  card: PapersCard;
  projectId: string;
  sessionId: string;
  messageId: string;
};

type PdfOutcome = "saved" | "not-allowed" | "none" | "failed" | "limit";
type Outcome = {
  status: "added" | "already" | "similar" | "cap" | "unknown" | "not-tried" | "failed";
  sourceId?: string;
  pdf?: PdfOutcome;
};

const linkStyle = "font-medium text-foreground underline decoration-border-stronger underline-offset-4 hover:decoration-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

/** What an added row says about its PDF; the upload link opens that source in Sources. */
function AddedLine({ pdf, href }: { pdf?: PdfOutcome; href?: string }) {
  const upload = (label: string) => (href ? <Link href={href} className={linkStyle}>{label}</Link> : label);
  if (pdf === "saved") return <>Added with PDF</>;
  if (pdf === "none" || pdf === "not-allowed") return <>Added: abstract only. {upload("Upload the PDF to read it")}</>;
  if (pdf === "failed") return <>Added: PDF couldn&apos;t be saved. {upload("Upload a copy")}</>;
  if (pdf === "limit") return <>Added: PDF limit reached. {upload("Upload a copy")} or try later</>;
  return <>Added</>;
}

const OUTCOME_TEXT: Record<Outcome["status"], string> = {
  added: "Added",
  already: "Already in project",
  similar: "Similar title: not added",
  cap: "Not added: project is at 50 sources",
  "not-tried": "Not added: project is at 50 sources",
  failed: "Couldn't add this one",
  unknown: "Couldn't add this one",
};

function summaryLine(outcomes: ReadonlyMap<string, Outcome>) {
  const all = [...outcomes.values()];
  const addedCount = all.filter((outcome) => outcome.status === "added").length;
  const notAdded = all.length - addedCount;
  const atCap = all.some((outcome) => outcome.status === "cap" || outcome.status === "not-tried");
  return `${addedCount} added${notAdded > 0 ? `, ${notAdded} not added` : ""}${atCap ? ": project is at 50 sources" : ""}`;
}

async function postJson(url: string, body: object) {
  const response = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const data = await response.json().catch(() => null);
  if (!response.ok) throw new Error(typeof data?.message === "string" ? data.message : "Something went wrong. Try again.");
  return data;
}

function metaLine(row: PaperCardRow) {
  const names = row.authors.slice(0, 3).map((author) => author.family).filter(Boolean).join(", ");
  const authors = names ? names + (row.authors.length > 3 ? " et al." : "") : "Unknown authors";
  return [authors, row.year, row.publication].filter((part) => part !== null && part !== undefined && part !== "").join(" · ");
}

export function ChatPapersCard({ card: initialCard, projectId, sessionId, messageId }: ChatPapersCardProps) {
  const router = useRouter();
  const panel = useResearchContextPanel();
  const sourceHref = (sourceId: string) => panel
    ? panel.tabHref("sources", { source: sourceId })
    : `/research/${encodeURIComponent(projectId)}?panel=sources&source=${encodeURIComponent(sourceId)}`;
  const groupId = useId();
  const [card, setCard] = useState(initialCard);
  const [outcomes, setOutcomes] = useState<ReadonlyMap<string, Outcome>>(new Map());
  const [adding, setAdding] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number; pdfs: boolean } | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [reading, setReading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const canAct = Boolean(sessionId && messageId);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [anyway, setAnyway] = useState<ReadonlySet<string>>(new Set());

  const selectable = (row: PaperCardRow) => {
    const done = outcomes.get(row.key)?.status;
    if (done === "added" || done === "already") return false;
    if (done === "similar") return anyway.has(row.key);
    const kind = row.projectMatch?.kind;
    return !kind || (kind === "similar" && anyway.has(row.key));
  };
  const chosen = card.results.filter((row) => selected.has(row.key) && selectable(row));

  function toggle(set: ReadonlySet<string>, key: string, on: boolean) {
    const next = new Set(set);
    if (on) next.add(key); else next.delete(key);
    return next;
  }

  const failedKeys = [...outcomes].filter(([, outcome]) => outcome.status === "failed").map(([key]) => key);
  const addedIds = [...outcomes.values()].flatMap((outcome) => (outcome.status === "added" && outcome.sourceId ? [outcome.sourceId] : []));
  const unreadIds = card.results.flatMap((row) => (row.projectMatch?.needsCard ? [row.projectMatch.sourceId] : []));
  const readIds = addedIds.length > 0 ? addedIds : unreadIds;
  const showMore = canAct && card.pages.length > 0 && card.results.length < 25;

  // One key per request, so each row's PDF fetch shows as progress and no
  // single request has to wait on many PDFs.
  async function add(keys: string[], acceptSimilar: string[]) {
    if (!canAct || adding) return;
    setAdding(true);
    setError(null);
    const rowsByKey = new Map(card.results.map((row) => [row.key, row]));
    const pdfs = keys.some((key) => {
      const row = rowsByKey.get(key);
      return row ? canStoreScholarPdf(row) : false;
    });
    const next = new Map(outcomes);
    const accept = new Set(acceptSimilar);
    let anyAdded = false;
    try {
      for (const [index, key] of keys.entries()) {
        setProgress({ done: index, total: keys.length, pdfs });
        const data = await postJson("/api/research/chat-papers/import", {
          projectId, sessionId, messageId, keys: [key], acceptSimilar: accept.has(key) ? [key] : [],
        });
        for (const result of data.results as Array<Outcome & { key: string }>) {
          next.set(result.key, { status: result.status, sourceId: result.sourceId, pdf: result.pdf });
          if (result.status === "added") anyAdded = true;
        }
        setOutcomes(new Map(next));
        if (next.get(key)?.status === "cap") {
          for (const rest of keys.slice(index + 1)) next.set(rest, { status: "not-tried" });
          setOutcomes(new Map(next));
          break;
        }
      }
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Something went wrong. Try again.");
    } finally {
      if (anyAdded) router.refresh();
      setSelected((current) => new Set([...current].filter((key) => !["added", "already", "similar"].includes(next.get(key)?.status ?? ""))));
      setProgress(null);
      setAdding(false);
    }
  }

  async function loadMore() {
    setLoadingMore(true);
    setError(null);
    try {
      const data = await postJson("/api/research/chat-papers/more", { projectId, sessionId, messageId });
      setCard(data.card as PapersCard);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Something went wrong. Try again.");
    } finally {
      setLoadingMore(false);
    }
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
                    <span>{kind === "same" || outcomes.has(row.key) ? scholarAccessLabel(row) : chatCardAccessLabel(row)}</span>
                    <span className="text-faint">{SCHOLAR_PROVIDER_LABELS[row.provider] ?? row.provider}</span>
                    {kind === "same" ? <span className="font-medium text-foreground">In project</span> : null}
                    {kind === "similar" ? <span className="font-medium text-warning">Similar title in project</span> : null}
                  </span>
                </span>
              </label>
              {(kind === "similar" || outcomes.get(row.key)?.status === "similar") ? (
                <label className="flex min-h-11 cursor-pointer items-center gap-2 pb-2 pl-7 text-meta text-muted">
                  <input type="checkbox" className="size-4 accent-primary" checked={anyway.has(row.key)} aria-label={"Add anyway: " + row.title}
                    onChange={(event) => {
                      setAnyway((current) => toggle(current, row.key, event.target.checked));
                      if (!event.target.checked) setSelected((current) => toggle(current, row.key, false));
                    }} />
                  Add anyway
                </label>
              ) : null}
              {outcomes.has(row.key) ? (
                <p className="pb-2.5 pl-7 text-meta font-medium text-foreground">
                  {outcomes.get(row.key)!.status === "added"
                    ? <AddedLine pdf={outcomes.get(row.key)!.pdf} href={outcomes.get(row.key)!.sourceId ? sourceHref(outcomes.get(row.key)!.sourceId!) : undefined} />
                    : OUTCOME_TEXT[outcomes.get(row.key)!.status]}
                  {outcomes.get(row.key)!.status === "failed" ? (
                    <Button type="button" variant="ghost" size="sm" className="ml-2 min-h-11 underline" disabled={adding || reading}
                      onClick={() => void add(failedKeys, failedKeys.filter((key) => anyway.has(key)))}>Try again</Button>
                  ) : null}
                </p>
              ) : null}
            </li>
          );
        })}
      </ul>
      <footer className="sticky bottom-[var(--chat-composer-height,0px)] flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2 rounded-b-panel border-t border-border bg-surface px-3.5 py-2.5">
        <Button type="button" variant="ghost" size="sm" className="min-h-11"
          onClick={() => setSelected(new Set(card.results.filter(selectable).map((row) => row.key)))}>
          Select all new
        </Button>
        <p role="status" className="text-meta text-muted">
          {progress
            ? `${progress.pdfs ? "Adding and saving PDFs…" : "Adding…"} ${Math.min(progress.done + 1, progress.total)} of ${progress.total}`
            : `${chosen.length} selected`}
        </p>
        {showMore ? (
          <Button type="button" variant="secondary" size="sm" className="min-h-11" disabled={loadingMore || reading} onClick={() => void loadMore()}>
            {loadingMore ? "Loading…" : "Show more"}
          </Button>
        ) : null}
        <Button type="button" variant="primary" size="sm" className="ml-auto min-h-11"
          disabled={chosen.length === 0 || adding || reading || !canAct}
          onClick={() => void add(chosen.map((row) => row.key), chosen.filter((row) => anyway.has(row.key)).map((row) => row.key))}>
          {adding ? "Adding…" : `Add ${chosen.length} to project`}
        </Button>
      </footer>
      {error ? <p role="alert" className="px-3.5 py-2 text-meta text-warning">{error}</p> : null}
      {outcomes.size > 0 ? <p role="status" className="px-3.5 pt-2 text-meta text-muted">{summaryLine(outcomes)}</p> : null}
      {/* Not while adding: each added key would remount it and fetch a fresh quote. */}
      {readIds.length > 0 && !adding ? (
        <ChatPapersReading key={readIds.join(",")} projectId={projectId} sourceIds={readIds}
          startOpen={addedIds.length > 0} onRunningChange={setReading} />
      ) : null}
    </section>
  );
}
