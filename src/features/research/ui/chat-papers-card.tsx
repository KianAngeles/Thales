"use client";

import { useId, useRef, useState, type DragEvent } from "react";
import { useRouter } from "next/navigation";
import type { PaperCardRow, PapersCard } from "@/src/features/research/domain/chat-reply";
import { addedAccessLabel, chatCardAccessLabel, scholarAccessLabel, storedAccessLabel } from "@/src/features/research/domain/scholar-access";
import { canStoreScholarPdf } from "@/src/features/research/domain/scholar-pdf";
import { SCHOLAR_PROVIDER_LABELS } from "@/src/features/research/domain/scholar";
import { ChatPapersReading } from "@/src/features/research/ui/chat-papers-reading";
import { attachScholarPdfAction } from "@/src/features/research/actions/scholar";
import { pdfFileProblem } from "@/src/lib/storage/pdf-rules";
import { Button } from "@/src/ui/button";

// Search results as a chat turn. Titles are React text nodes only; nothing here
// is ever HTML.

export type ChatPapersCardProps = {
  card: PapersCard;
  projectId: string;
  sessionId: string;
  messageId: string;
};

type PdfOutcome = "saved" | "text" | "not-allowed" | "none" | "failed" | "limit";
type Outcome = {
  status: "added" | "already" | "similar" | "cap" | "unknown" | "not-tried" | "failed";
  sourceId?: string;
  pdf?: PdfOutcome;
  /** Set when a PDF the student uploaded here was stored without readable text. */
  noText?: boolean;
};
type Upload = { busy: boolean; error: string | null };

const linkStyle = "font-medium text-foreground underline decoration-border-stronger underline-offset-4 hover:decoration-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

/** What an added row says about its readable copy. */
function addedText(outcome: Outcome) {
  if (outcome.pdf === "saved") return outcome.noText ? "Added with PDF. Its text could not be extracted." : "Added with PDF";
  if (outcome.pdf === "text") return "Added with full text";
  if (outcome.pdf === "none" || outcome.pdf === "not-allowed") return "Added: abstract only.";
  if (outcome.pdf === "failed") return "Added: PDF couldn't be saved.";
  if (outcome.pdf === "limit") return "Added: PDF limit reached. Add a PDF or try later.";
  return "Added";
}

/** An added row the student can still give a PDF: anything without a saved PDF or full text. */
function needsCopy(outcome: Outcome | undefined): outcome is Outcome & { sourceId: string } {
  return outcome?.status === "added" && Boolean(outcome.sourceId) && outcome.pdf !== "saved" && outcome.pdf !== "text";
}

/** A row's access label: what was stored once added or in the project, else what adding would store. */
function rowAccessLabel(row: PaperCardRow, outcome: Outcome | undefined) {
  if (outcome?.status === "added") return addedAccessLabel(row, outcome);
  if (row.projectMatch?.kind === "same" && row.projectMatch.access) return storedAccessLabel(row.projectMatch.access);
  return row.projectMatch?.kind === "same" || outcome ? scholarAccessLabel(row) : chatCardAccessLabel(row);
}

function paperUrl(row: PaperCardRow) {
  if (row.landingUrl && /^https?:\/\//i.test(row.landingUrl)) return row.landingUrl;
  return row.doi ? "https://doi.org/" + row.doi : null;
}

/** "Open paper" and "Add PDF" for one row. The whole row is also a drop target. */
function RowPdfActions({ row, upload, disabled, onFile }: {
  row: PaperCardRow; upload: Upload | undefined; disabled: boolean; onFile: (file: File) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const url = paperUrl(row);
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 pb-2.5 pl-7">
      {url ? (
        <a href={url} target="_blank" rel="noopener noreferrer" aria-label={"Open paper: " + row.title + " (opens in a new tab)"}
          className={"inline-flex min-h-11 items-center text-meta " + linkStyle}>Open paper</a>
      ) : null}
      <Button type="button" variant="secondary" size="sm" className="min-h-11" aria-label={"Add PDF: " + row.title}
        disabled={disabled || upload?.busy} aria-busy={upload?.busy || undefined} onClick={() => input.current?.click()}>
        {upload?.busy ? "Adding PDF…" : "Add PDF"}
      </Button>
      <input ref={input} type="file" accept="application/pdf,.pdf" hidden aria-label={"Choose a PDF for " + row.title}
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file) onFile(file);
        }} />
      <span className="hidden text-meta text-faint sm:inline">or drop a PDF on this row</span>
      {upload?.error ? <p role="alert" className="basis-full text-meta text-warning">{upload.error}</p> : null}
    </div>
  );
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
  const [uploads, setUploads] = useState<ReadonlyMap<string, Upload>>(new Map());
  const [dropTarget, setDropTarget] = useState<string | null>(null);
  // Bumped after a PDF lands on a row, so the reading quote is planned again.
  const [readVersion, setReadVersion] = useState(0);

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

  function setUpload(key: string, upload: Upload) {
    setUploads((current) => new Map(current).set(key, upload));
  }

  // The same path as uploading on the source: the action checks the project,
  // the file's type, size and content, and links it to this source.
  async function uploadPdf(key: string, sourceId: string, file: File) {
    const problem = pdfFileProblem(file);
    if (problem) return setUpload(key, { busy: false, error: problem });
    setUpload(key, { busy: true, error: null });
    const form = new FormData();
    form.set("projectId", projectId);
    form.set("sourceId", sourceId);
    form.set("file", file);
    try {
      const result = await attachScholarPdfAction({}, form);
      if (!result.saved) return setUpload(key, { busy: false, error: result.message ?? "The PDF could not be attached. Try again." });
      setOutcomes((current) => {
        const next = new Map(current);
        const outcome = next.get(key);
        if (outcome) next.set(key, { ...outcome, pdf: "saved", noText: result.textExtracted === false });
        return next;
      });
      setUpload(key, { busy: false, error: null });
      setReadVersion((value) => value + 1);
      router.refresh();
    } catch {
      setUpload(key, { busy: false, error: "The PDF could not be attached. Try again." });
    }
  }

  function dropProps(key: string, sourceId: string) {
    return {
      "data-testid": "pdf-drop-" + key,
      onDragOver: (event: DragEvent) => {
        if (!event.dataTransfer?.types?.includes("Files")) return;
        event.preventDefault();
        if (dropTarget !== key) setDropTarget(key);
      },
      onDragLeave: (event: DragEvent) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDropTarget(null);
      },
      onDrop: (event: DragEvent) => {
        event.preventDefault();
        setDropTarget(null);
        const file = event.dataTransfer?.files?.[0];
        if (file && !uploads.get(key)?.busy && !reading && !adding) void uploadPdf(key, sourceId, file);
      },
    };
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
          const outcome = outcomes.get(row.key);
          const canUpload = needsCopy(outcome);
          return (
            <li key={row.key} {...(canUpload ? dropProps(row.key, outcome.sourceId) : {})}
              className={"px-3.5" + (canUpload && dropTarget === row.key ? " bg-surface-raised outline-2 -outline-offset-2 outline-dashed outline-ring" : "")}>
              <label htmlFor={boxId} className="flex min-h-11 min-w-0 cursor-pointer items-start gap-3 py-2.5 has-disabled:cursor-default">
                <input id={boxId} type="checkbox" className="mt-0.5 size-4 shrink-0 accent-primary"
                  checked={selected.has(row.key) && selectable(row)} disabled={!selectable(row)}
                  onChange={(event) => setSelected((current) => toggle(current, row.key, event.target.checked))} />
                <span className="flex min-w-0 flex-col gap-0.5">
                  <span className="wrap-anywhere text-ui font-medium text-foreground">{row.title}</span>
                  <span className="wrap-anywhere text-meta text-muted">{metaLine(row)}</span>
                  <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-meta text-muted">
                    <span>{rowAccessLabel(row, outcome)}</span>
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
                <p aria-live="polite" className="pb-2.5 pl-7 text-meta font-medium text-foreground">
                  {outcomes.get(row.key)!.status === "added" ? addedText(outcomes.get(row.key)!) : OUTCOME_TEXT[outcomes.get(row.key)!.status]}
                  {outcomes.get(row.key)!.status === "failed" ? (
                    <Button type="button" variant="ghost" size="sm" className="ml-2 min-h-11 underline" disabled={adding || reading}
                      onClick={() => void add(failedKeys, failedKeys.filter((key) => anyway.has(key)))}>Try again</Button>
                  ) : null}
                </p>
              ) : null}
              {canUpload ? (
                <RowPdfActions row={row} upload={uploads.get(row.key)} disabled={adding || reading}
                  onFile={(file) => void uploadPdf(row.key, outcome.sourceId, file)} />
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
        <ChatPapersReading key={readIds.join(",") + ":" + readVersion} projectId={projectId} sourceIds={readIds}
          startOpen={addedIds.length > 0} onRunningChange={setReading} />
      ) : null}
    </section>
  );
}
