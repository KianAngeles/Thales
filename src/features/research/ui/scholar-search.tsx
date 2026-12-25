"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useActionState, useEffect, useState, type FormEvent } from "react";
import { addManualSourceAction } from "@/src/features/research/actions/sources";
import { FREE_TO_READ_LABEL, LICENCE_NO_COPY_TEXT, OPEN_PDF_LABEL, scholarAccessLabel } from "@/src/features/research/domain/scholar-access";
import { SCHOLAR_PROVIDER_LABELS as labels, scholarSearchLengths, type ScholarAuthor, type ScholarProvider } from "@/src/features/research/domain/scholar";
import { takeComposerHandoff } from "@/src/features/research/ui/composer-handoff";
import { ManualSourceForm } from "@/src/features/research/ui/manual-source-form";
import { Badge } from "@/src/ui/badge";
import { Button } from "@/src/ui/button";
import { Input } from "@/src/ui/input";
import { Segmented } from "@/src/ui/segmented";

type Row = {
  key: string; title: string; authors: ScholarAuthor[]; doi: string | null; year: number | null;
  publication: string | null; type: string | null; citedByCount: number | null; provider: ScholarProvider;
  hasAbstract: boolean; pdfAvailable: boolean; canFetchPdf: boolean; landingUrl: string | null;
  duplicateOf: string | null; ticket: string | null;
  match: { kind: "doi" | "external" | "similar"; id: string; title: string } | null;
};
type SearchResponse = { results: Row[]; pages: unknown[]; failed: string[]; missing?: string; searchedFor?: string };
type ImportResponse = { status?: string; message?: string; warning?: string | null; sourceId?: string; sourceTitle?: string };
type Mode = "search" | "identifier";
const linkStyle = "text-ui font-medium text-foreground underline underline-offset-4 hover:text-foreground";
const selectStyle = "h-10 w-full rounded-control border border-border bg-surface px-3 text-ui text-foreground focus-visible:outline-2 focus-visible:outline-ring";

async function post<T>(path: string, data: object): Promise<{ ok: boolean; data: T }> {
  const response = await fetch(path, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(data),
  });
  return { ok: response.ok, data: await response.json() as T };
}

function ManualFallback({ projectId, identifier }: { projectId: string; identifier: string }) {
  const [state, action, pending] = useActionState(addManualSourceAction, {});
  return state.saved ? <p role="status" className="text-ui">Source added.</p>
    : <ManualSourceForm projectId={projectId} state={state} formAction={action}
        pending={pending} initialIdentifier={identifier} />;
}

type ScholarSearchScope = { projectId?: string; atCap?: boolean; archived?: boolean; expanded?: boolean };
type ScholarPrefill = { value: string; identifier: boolean };

export function ScholarSearch({ intent, ...scope }: ScholarSearchScope & {
  intent?: { token: string; identifier: boolean };
}) {
  const [prefill, setPrefill] = useState<ScholarPrefill>();
  const token = intent?.token;
  const identifier = intent?.identifier ?? false;
  const path = scope.projectId ? "/research/" + scope.projectId : "/research";
  useEffect(() => {
    if (!token) return;
    const timer = window.setTimeout(() => {
      // Load the private prefill locally. Only submitting the form runs a search.
      const value = takeComposerHandoff(token, path + "#scholar-search");
      const lengths = identifier ? scholarSearchLengths.identifier : scholarSearchLengths.query;
      if (value && value.length >= lengths.min && value.length <= lengths.max) {
        setPrefill({ value, identifier });
      }
    }, 0);
    return () => window.clearTimeout(timer);
  }, [token, identifier, path]);

  return <ScholarSearchForm key={prefill ? "prefilled" : "blank"} {...scope} prefill={prefill} />;
}

function ScholarSearchForm({ projectId, atCap = false, archived = false, expanded = false, prefill }: ScholarSearchScope & {
  prefill?: ScholarPrefill;
}) {
  const router = useRouter();
  const [mode, setMode] = useState<Mode>(prefill?.identifier ? "identifier" : "search");
  const [search, setSearch] = useState<{ request: object; response: SearchResponse } | null>(null);
  const [pending, setPending] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [saved, setSaved] = useState<Record<string, string>>({});
  const [similar, setSimilar] = useState<Record<string, { id: string; title: string }>>({});
  const disabled = archived || atCap;

  async function run(request: object, more = false) {
    setPending(true);
    setMessage(null);
    setNotice(null);
    try {
      const response = await post<SearchResponse & { message?: string }>("/api/research/search", request);
      if (!response.ok) {
        setMessage(response.data.message ?? "The search could not be completed.");
        if (!more) setSearch(null);
        return;
      }
      const next = response.data;
      setSearch((previous) => {
        if (!more || !previous) return { request, response: next };
        const current = previous.response;
        const keys = new Set(current.results.map((row) => row.key));
        const byDoi = new Map(current.results.flatMap((row) => row.doi ? [[row.doi, row.key] as const] : []));
        return {
          request: previous.request,
          response: {
            ...next,
            // A further page carries no words of its own: keep the first one's.
            searchedFor: next.searchedFor ?? current.searchedFor,
            results: [...current.results, ...next.results.filter((row) => !keys.has(row.key)).map((row) => ({
              ...row, duplicateOf: row.duplicateOf ?? (row.doi ? byDoi.get(row.doi) ?? null : null),
            }))],
          },
        };
      });
    } catch {
      setMessage("The search could not be completed. Try again.");
    } finally {
      setPending(false);
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    if (mode === "identifier") {
      void run({ projectId, intent: "identifier", identifier: String(data.get("identifier") ?? "") });
      return;
    }
    const fromYear = data.get("fromYear");
    const toYear = data.get("toYear");
    void run({
      projectId, query: String(data.get("query") ?? ""), provider: data.get("provider"),
      type: data.get("type") || undefined,
      fromYear: fromYear ? Number(fromYear) : undefined, toYear: toYear ? Number(toYear) : undefined,
      openAccessOnly: data.has("openAccessOnly"),
    });
  }

  const sourceUrl = (id: string) => "/research/" + projectId + "/sources/" + id;

  async function add(row: Row, choice: "add" | "fetch" | "upload", acceptSimilar = false) {
    if (!projectId || !row.ticket) return;
    setBusy(row.key);
    setMessage(null);
    setNotice(null);
    try {
      const { ok, data } = await post<ImportResponse>("/api/research/import", {
        projectId, ticket: row.ticket, fetchPdf: choice === "fetch", acceptSimilar,
      });
      if (data.sourceId && (ok || data.status === "duplicate")) {
        const id = data.sourceId;
        setSaved((previous) => ({ ...previous, [row.key]: id }));
        // A PDF exists but its licence kept Thales from offering a copy: say so, as the route sends no warning for a plain add.
        const licenceStopped = ok && choice === "add" && row.pdfAvailable && !row.canFetchPdf;
        setNotice(data.warning ?? (licenceStopped ? LICENCE_NO_COPY_TEXT : ok ? "Source added to this project." : "This source is already in your project."));
        router.refresh();
        if (choice === "upload") router.push(sourceUrl(id) + "?upload=1");
      } else if (data.status === "similar" && data.sourceId) {
        const id = data.sourceId;
        setSimilar((previous) => ({ ...previous, [row.key]: { id, title: data.sourceTitle ?? "Similar source" } }));
      } else {
        setMessage(data.message ?? "The source could not be added.");
      }
    } catch {
      setMessage("The source could not be added. Try again.");
    } finally {
      setBusy(null);
    }
  }

  const response = search?.response;
  return (
    <details id="scholar-search" open={prefill || expanded ? true : undefined} className="scroll-mt-6 rounded-panel border border-border bg-surface px-4 py-3 sm:px-5">
      <summary className="cursor-pointer py-1 text-reading font-semibold text-foreground focus-visible:outline-2 focus-visible:outline-ring">Find scholarly sources</summary>
      {/* Sized by its own width: it sits in the side panel and on the landing page. */}
      <div className="@container space-y-4 pt-4">
        {disabled ? <p className="text-ui text-warning">{archived ? "Restore the project to add sources." : "This project has reached its source limit."}</p> : null}
        {!projectId ? <p className="text-ui text-muted">Choose a project in the composer to save search results.</p> : null}
        <Segmented label="Search method" value={mode} onChange={(next) => {
          if (pending || busy) return;
          setMode(next); setMessage(null); setNotice(null); setSearch(null);
        }} options={[{ value: "search", label: "Search papers" }, { value: "identifier", label: "Paste DOI or arXiv ID" }]} />
        <form onSubmit={submit} className="space-y-3">
          <label className="block space-y-1.5 text-ui font-medium">
            <span>{mode === "search" ? "Question, title or keywords" : "DOI, DOI link, or arXiv ID"}</span>
            {mode === "search"
              ? <Input key="search" name="query" defaultValue={!prefill?.identifier ? prefill?.value : undefined} type="search" placeholder="e.g. retrieval practice" minLength={scholarSearchLengths.query.min} maxLength={scholarSearchLengths.query.max} required className="h-10" />
              : <Input key="doi" name="identifier" defaultValue={prefill?.identifier ? prefill.value : undefined} placeholder="e.g. 10.7717/peerj.4375" minLength={scholarSearchLengths.identifier.min} maxLength={scholarSearchLengths.identifier.max} required className="h-10" />}
          </label>
          {mode === "search" ? (
            <div className="grid gap-3 @md:grid-cols-2 @3xl:grid-cols-4">
              {["fromYear", "toYear"].map((name) => (
                <label key={name} className="space-y-1.5 text-ui font-medium">
                  <span>{name === "fromYear" ? "From year" : "To year"}</span>
                  <Input name={name} type="number" min={1} max={9999} className="h-10" />
                </label>
              ))}
              <label className="space-y-1.5 text-ui font-medium">
                <span>Work type</span>
                <select name="type" className={selectStyle}>
                  <option value="">Any type</option><option value="article">Journal article</option>
                  <option value="review">Review</option><option value="preprint">Preprint</option><option value="chapter">Book chapter</option>
                </select>
              </label>
              <label className="space-y-1.5 text-ui font-medium">
                <span>Provider</span>
                <select name="provider" className={selectStyle}>
                  <option value="auto">Automatic</option><option value="openalex">OpenAlex</option>
                  <option value="crossref">Crossref</option><option value="arxiv">arXiv</option>
                </select>
              </label>
              <label className="flex items-center gap-2 text-ui @md:col-span-2">
                <input name="openAccessOnly" type="checkbox" className="size-4 accent-primary" /> Open access only
              </label>
            </div>
          ) : null}
          <Button type="submit" size="sm" disabled={disabled || pending || busy !== null}>
            {pending ? "Searching…" : mode === "search" ? "Search papers" : "Look up source"}
          </Button>
        </form>
        {message ? <p role="alert" className="text-ui text-warning">{message}</p> : null}
        {notice ? <p role="status" className="text-ui">{notice}</p> : null}
        {response?.failed.length
          ? <p className="text-meta text-muted">{response.failed.map((provider) => labels[provider] ?? provider).join(", ")} could not be reached.</p>
          : null}
        {response?.missing ? (
          <div className="space-y-3 border-t border-border pt-4">
            <p className="text-ui text-muted">No provider record matched.{projectId ? " You can enter the source by hand." : ""}</p>
            {projectId ? <ManualFallback key={response.missing} projectId={projectId} identifier={response.missing} /> : null}
          </div>
        ) : response && !response.results.length && !pending ? (
          <p className="text-ui text-muted">No papers matched. Try fewer or broader words, or add a source by hand.</p>
        ) : null}
        {response?.searchedFor ? <p role="status" className="text-meta text-muted">{`Searched for: ${response.searchedFor}`}</p> : null}
        {response?.results.length ? (
          <ul className="divide-y divide-border border-y border-border">
            {response.results.map((row) => {
              const existing = saved[row.key] ?? (row.match?.kind !== "similar" ? row.match?.id : undefined);
              const near = similar[row.key] ?? (row.match?.kind === "similar" ? row.match : undefined);
              const off = disabled || pending || busy !== null || !row.ticket;
              const meta = [
                row.authors.slice(0, 3).map((author) => [author.given, author.family].filter(Boolean).join(" ")).join(", "),
                row.year, row.publication, row.citedByCount !== null ? row.citedByCount + " citations" : null, labels[row.provider],
              ].filter(Boolean).join(" · ");
              return (
                <li key={row.key} className="space-y-2 py-4">
                  <h3 className="break-words font-sans text-reading font-semibold">{row.title}</h3>
                  <p className="text-ui text-muted">{meta}</p>
                  {projectId && !row.ticket ? <p className="text-meta text-muted">This record is too large for automatic import. Add it by hand.</p> : null}
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge size="sm" tone={row.pdfAvailable ? "primary" : "neutral"}>
                      {row.canFetchPdf ? OPEN_PDF_LABEL : row.pdfAvailable ? FREE_TO_READ_LABEL : scholarAccessLabel({
                        isOpenAccess: false, pdfReuseLicense: null,
                        pdfUrl: row.pdfAvailable ? "pdf" : null, abstract: row.hasAbstract ? "abstract" : null,
                      })}
                    </Badge>
                    <span className="text-meta text-muted">{row.pdfAvailable ? "Synthesis requires a readable PDF in the project."
                      : row.hasAbstract ? "Use for screening or citation." : "Available for citation."}</span>
                  </div>
                  {near && !existing ? <p className="text-ui text-warning">Similar source in this project. <Link href={sourceUrl(near.id)} className={linkStyle}>{near.title}</Link></p> : null}
                  <div className="flex flex-wrap items-center gap-2">
                    {existing ? (
                      <>
                        <Badge size="sm" tone="success">In this project</Badge>
                        <Link href={sourceUrl(existing)} className={linkStyle}>Open source</Link>
                      </>
                    ) : row.duplicateOf ? <Badge size="sm" tone="neutral">Duplicate result</Badge> : projectId ? (
                      <>
                        <Button type="button" size="sm" variant="secondary" disabled={off} onClick={() => void add(row, "add", Boolean(near))}>
                          {busy === row.key ? "Adding…" : near ? "Add as separate source" : "Add to project"}
                        </Button>
                        {row.canFetchPdf && !near ? <Button type="button" size="sm" variant="secondary" disabled={off}
                          onClick={() => void add(row, "fetch")}>Add and fetch PDF</Button> : null}
                        {!near ? <Button type="button" size="sm" variant="ghost" disabled={off}
                          onClick={() => void add(row, "upload")}>Add and upload PDF</Button> : null}
                      </>
                    ) : null}
                    {row.landingUrl ? <a href={row.landingUrl} target="_blank" rel="noreferrer" className={linkStyle}>Open at publisher</a> : null}
                  </div>
                </li>
              );
            })}
          </ul>
        ) : null}
        {search && response?.pages.length ? (
          <Button type="button" size="sm" variant="secondary" disabled={pending || disabled || busy !== null}
            onClick={() => void run({ ...search.request, pages: response.pages }, true)}>
            {pending ? "Loading…" : "Load more"}
          </Button>
        ) : null}
      </div>
    </details>
  );
}
