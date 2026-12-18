"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { startTransition, useActionState, useEffect, useId, useRef, useState, useTransition } from "react";
import { DraftAssistMode } from "@prisma/client";
import {
  addSectionCardPartAction,
  runSectionCardAction,
  setSectionCardTargetAction,
  type SectionCardFormState,
} from "@/src/features/research/actions/chat-section-card";
import { createOutlineAction } from "@/src/features/research/actions/outline";
import { generateNextMissingCardAction, planMissingCardsAction } from "@/src/features/research/actions/source-cards";
import { setSourceTriageAction } from "@/src/features/research/actions/sources";
import { DRAFT_CONFIRM_BODY, formatAssistCost } from "@/src/features/research/domain/assist-mode";
import type { MissingPart } from "@/src/features/research/domain/write-handoff";
import {
  isTickable,
  NO_OUTLINE_STEP,
  partChoiceLabel,
  SAVE_QUESTION_FIRST,
  sectionCardCostLine,
  sectionCardDoneLine,
  sectionCardModes,
  type CardSourceRow,
  type ChatTurnSectionCard,
  type SectionCardLive,
  type UnmarkedSourceRow,
} from "@/src/features/research/domain/chat-section-card";
import { panelHrefKeepingChat } from "@/src/features/research/domain/panel-param";
import { formatBlockedReason, formatsFor, type PartFormat } from "@/src/features/research/domain/part-formats";
import type { ClaimSourceLabel } from "@/src/features/research/ui/claim-chip";
import { runCardBatch } from "@/src/features/research/ui/card-batch-runner";
import { startReading, stopReading, useReadingSourceIds } from "@/src/features/research/ui/card-reading-store";
import {
  CardShell, cardLinkClass, CardSteps, CoachPoints, ModeChoices, OpenPart, PartChoices, UsingPapers,
} from "@/src/features/research/ui/chat-section-card-parts";
import { uploadSourcePdf, type RowUpload } from "@/src/features/research/ui/row-pdf-upload";
import { PartFormatFields } from "@/src/features/research/ui/part-format-control";
import { Button } from "@/src/ui/button";

// The chat's section card (research piece 5): one part, the papers it will use,
// the mode, the price, and the run. Nothing is generated until the run button;
// the server repeats every rule shown here (actions/chat-section-card.ts). The
// card re-renders from the live view the server sends after a refresh.

type Ids = { projectId: string; sessionId: string; messageId: string };
type Ready = Extract<SectionCardLive, { state: "ready" }>;

export type ChatSectionCardProps = Ids & {
  card: ChatTurnSectionCard;
  /** Every part of the project with its chapter, for `Change part`. */
  parts?: readonly { id: string; title: string; chapterTitle: string }[];
  /** Every source in the project, for citations in Coach's points. */
  sources?: Map<string, ClaimSourceLabel>;
};

const RUN_LABELS: Record<DraftAssistMode, string> = {
  COACH: "Get coaching",
  STRUCTURE: "Write structure",
  DRAFT: "Write draft",
};

function idsForm({ projectId, sessionId, messageId }: Ids) {
  const data = new FormData();
  data.set("projectId", projectId);
  data.set("sessionId", sessionId);
  data.set("messageId", messageId);
  return data;
}

/** Points the card at a part. Free. Returns the refusal, or null. */
async function pointCard(ids: Ids, sectionId: string) {
  const data = idsForm(ids);
  data.set("sectionId", sectionId);
  const result = await setSectionCardTargetAction({}, data);
  return result.saved ? null : result.message ?? "That part could not be chosen. Try again.";
}

/** Posting a part choice: pending, the refusal, and a refresh on success. */
function usePointCard(ids: Ids) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [busyId, setBusyId] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  function point(sectionId: string, before?: () => Promise<{ sectionId?: string; message?: string }>) {
    setBusyId(sectionId);
    setMessage(null);
    start(async () => {
      const prepared = before ? await before() : { sectionId };
      const error = prepared.sectionId ? await pointCard(ids, prepared.sectionId) : prepared.message ?? null;
      if (error) {
        setMessage(error);
        setBusyId(null);
      } else {
        router.refresh();
      }
    });
  }
  // Still busy after success, until the refreshed card replaces this one.
  return { point, busy: pending || busyId !== null, busyId, message };
}

/**
 * "Mark read" on a row: the student's own click, through the Sources tab's own
 * triage action (the only thing that sets READ). It posts the row's stored
 * triage back unchanged beside READ, as the Sources tab's form would, then
 * refreshes so the card prices and offers modes with the paper counted. The
 * row stays busy until the refreshed card no longer shows it unmarked.
 */
function useMarkRead(rows: readonly CardSourceRow[]) {
  const router = useRouter();
  const [, start] = useTransition();
  const [markingId, setMarkingId] = useState<string | null>(null);
  const [refusal, setRefusal] = useState<{ id: string; message: string } | null>(null);
  function markRead(row: UnmarkedSourceRow) {
    const data = new FormData();
    data.set("sourceId", row.id);
    data.set("state", "READ");
    data.set("relevance", row.triage.relevance === null ? "" : String(row.triage.relevance));
    data.set("exclusionReason", row.triage.exclusionReason);
    setMarkingId(row.id);
    setRefusal(null);
    start(async () => {
      const result = await setSourceTriageAction({}, data);
      if (result.saved) {
        router.refresh();
        return;
      }
      setRefusal({ id: row.id, message: result.message ?? "That source could not be marked read. Try again." });
      setMarkingId(null);
    });
  }
  // Cleared the first render the refreshed card no longer shows the row
  // unmarked, so a later "To read" set in Sources gets a working button back.
  const stillUnmarked = rows.some((row) => row.id === markingId && row.state === "unmarked");
  if (markingId !== null && !stillUnmarked) setMarkingId(null);
  return { markRead, markingId: stillUnmarked ? markingId : null, refusal };
}

/**
 * "Read it" on an unread paper: the batch's own plan, limited to this one
 * source, then the batch itself on it (both in actions/source-cards.ts). The
 * cost is on the button before anything runs; the plan re-checks it can run.
 * The paper shows as reading while its batch runs, and until the refreshed
 * card no longer calls it unread.
 */
function useReadIt(projectId: string, rows: readonly CardSourceRow[], shownCredits: number) {
  const router = useRouter();
  const running = useReadingSourceIds();
  const [settling, setSettling] = useState<ReadonlySet<string>>(new Set());
  const [refusal, setRefusal] = useState<{ id: string; message: string } | null>(null);
  // A cost that rose since the button was drawn: shown on that row's button
  // until the student presses again at the new figure.
  const [raised, setRaised] = useState<{ id: string; credits: number } | null>(null);
  const creditsFor = (id: string) => (raised?.id === id ? Math.max(raised.credits, shownCredits) : shownCredits);
  // A paper read and refreshed is no longer settling.
  const stillUnread = new Set(rows.filter((row) => row.state === "unread").map((row) => row.id));
  if ([...settling].some((id) => !stillUnread.has(id))) setSettling(new Set([...settling].filter((id) => stillUnread.has(id))));

  async function readIt(row: CardSourceRow<"unread">) {
    setRefusal(null);
    startReading([row.id]);
    try {
      const data = new FormData();
      data.set("projectId", projectId);
      data.append("onlySourceIds", row.id);
      const planned = await planMissingCardsAction({}, data);
      if (!planned.plan) {
        setRefusal({ id: row.id, message: planned.message ?? "This paper could not be read. Try again." });
        return;
      }
      // Never run at more than the button said.
      if (planned.plan.cardCredits > creditsFor(row.id)) {
        setRaised({ id: row.id, credits: planned.plan.cardCredits });
        setRefusal({
          id: row.id,
          message: `Reading this paper now uses ${formatAssistCost(planned.plan.cardCredits)}. Press Read it again to go ahead.`,
        });
        return;
      }
      const progress = await runCardBatch({
        generateNext: (skip) => generateNextMissingCardAction(projectId, skip, [row.id]),
        sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
        onProgress: () => {},
        shouldStop: () => false,
      });
      const why = progress.stoppedReason ?? progress.skipped[0]?.message;
      if (why) setRefusal({ id: row.id, message: why });
      if (progress.completed > 0) setSettling((current) => new Set(current).add(row.id));
      // However it ended, the row should show what is true now (a card made
      // elsewhere in the meantime included).
      router.refresh();
    } catch {
      setRefusal({ id: row.id, message: "This paper could not be read. Try again." });
    } finally {
      stopReading([row.id]);
    }
  }

  const reading = new Set([...running, ...[...settling].filter((id) => stillUnread.has(id))]);
  return { readIt, reading, refusal, creditsFor };
}

/** "Add PDF" on a paper with no full text: the existing upload path, then a refresh. */
const SAVED_WITHOUT_TEXT = "The PDF was saved, but its text could not be read. Try another copy.";

function useRowUploads(projectId: string) {
  const router = useRouter();
  const [uploads, setUploads] = useState<ReadonlyMap<string, RowUpload>>(new Map());
  // Read synchronously, so two quick drops on one row send one upload.
  const busy = useRef(new Set<string>());
  async function upload(row: CardSourceRow, file: File) {
    if (busy.current.has(row.id)) return;
    busy.current.add(row.id);
    const set = (next: RowUpload) => setUploads((current) => new Map(current).set(row.id, next));
    set({ busy: true, error: null });
    try {
      const result = await uploadSourcePdf(projectId, row.id, file);
      if (!result.saved) return set({ busy: false, error: result.error });
      // A scanned PDF is stored but has no text: the row stays as it was, so say why.
      set({ busy: false, error: result.textExtracted ? null : SAVED_WITHOUT_TEXT });
      router.refresh();
    } finally {
      busy.current.delete(row.id);
    }
  }
  return { upload, uploads };
}

function Refusal({ message }: { message: string | null | undefined }) {
  return message ? <p role="alert" className="text-meta text-warning">{message}</p> : null;
}

export function ChatSectionCard(props: ChatSectionCardProps) {
  const [cancelled, setCancelled] = useState(false);
  const { card } = props;
  const live = card.live;
  if (!live) return null;
  if (cancelled) return <CardShell><p className="text-ui text-muted">Cancelled.</p></CardShell>;
  if (live.state === "removed") return <CardShell><p className="text-ui text-muted">Part removed.</p></CardShell>;
  if (live.state === "choose") {
    return <ChooseCard ids={props} options={live.candidates.map(({ id, title, chapterTitle }) =>
      ({ id, label: partChoiceLabel(title, chapterTitle) }))} />;
  }
  if (live.state === "no-outline" || live.state === "missing") {
    return card.missingPart ? <MissingCard ids={props} live={live} missingPart={card.missingPart} />
      : <CardShell><p className="text-ui text-muted">Part removed.</p></CardShell>;
  }
  return <ReadyCard key={live.part.id} {...props} live={live} onCancel={() => setCancelled(true)} />;
}

function ChooseCard({ ids, options }: { ids: Ids; options: { id: string; label: string }[] }) {
  const { point, busy, busyId, message } = usePointCard(ids);
  return (
    <CardShell title="Which part?">
      <PartChoices options={options} disabled={busy || !ids.sessionId || !ids.messageId} busyId={busyId} onPick={(id) => point(id)} />
      <Refusal message={message} />
    </CardShell>
  );
}

/** "Save a research question first." with the way to the Question tab. */
function questionStep({ projectId, sessionId }: Ids) {
  return {
    key: "question",
    text: SAVE_QUESTION_FIRST,
    action: <Link href={panelHrefKeepingChat(projectId, sessionId || null, "question")} scroll={false} className={cardLinkClass}>Open Question</Link>,
  };
}

/**
 * A part the project does not have yet: what is missing, in order. The
 * research question first; then the outline when the project has none (the
 * free outline action, after which the card finds its part on refresh); or
 * the part itself, added through the card's own action, which never adds a
 * second copy.
 */
function MissingCard({ ids, live, missingPart }: {
  ids: Ids; live: Extract<SectionCardLive, { state: "missing" | "no-outline" }>; missingPart: MissingPart;
}) {
  const selectId = useId();
  const router = useRouter();
  const chapters = live.state === "missing" ? live.chapters : [];
  const [chosen, setChosen] = useState(chapters[0]?.id ?? "");
  const [pending, start] = useTransition();
  const [message, setMessage] = useState<string | null>(null);
  const canAct = Boolean(ids.sessionId && ids.messageId);

  function post(run: () => Promise<{ saved?: boolean; message?: string }>, fallback: string) {
    setMessage(null);
    start(async () => {
      const result = await run();
      if (result.saved) router.refresh();
      else setMessage(result.message ?? fallback);
    });
  }

  function createOutline() {
    const data = new FormData();
    data.set("projectId", ids.projectId);
    post(() => createOutlineAction({}, data), "The outline could not be created. Try again.");
  }

  // The template's chapter when it is there; otherwise the student picks one.
  const chapterId = live.state === "missing" ? live.chapterId ?? chosen : "";
  const chapterTitle = live.state === "missing"
    ? (live.chapterId ? live.chapterTitle : chapters.find(({ id }) => id === chosen)?.title) ?? null
    : null;

  function addPart() {
    const data = idsForm(ids);
    data.set("chapterId", chapterId);
    post(() => addSectionCardPartAction({}, data), "That part could not be added.");
  }

  const partStep = live.state === "no-outline"
    ? {
        key: "outline",
        text: NO_OUTLINE_STEP,
        action: (
          <Button size="sm" className="min-h-11" disabled={pending || !canAct} aria-busy={pending || undefined} onClick={createOutline}>
            Create the outline
          </Button>
        ),
      }
    : chapterId && chapterTitle
      ? {
          key: "part",
          text: `${chapterTitle} has no ${missingPart.title} yet.`,
          action: (
            <div className="flex min-w-0 flex-col gap-2">
              {!live.chapterId && chapters.length > 0 ? (
                <div className="flex min-w-0 flex-col gap-1">
                  <label htmlFor={selectId} className="text-meta font-medium text-faint">Chapter</label>
                  <select id={selectId} value={chosen} disabled={pending} onChange={(event) => setChosen(event.target.value)}
                    className="min-h-11 w-full min-w-0 rounded-control border border-border-strong bg-background px-3 text-ui text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                    {chapters.map(({ id, title }) => <option key={id} value={id}>{title}</option>)}
                  </select>
                </div>
              ) : null}
              <Button size="sm" disabled={pending || !canAct} aria-busy={pending || undefined} onClick={addPart}
                className="h-auto min-h-11 max-w-full self-start whitespace-normal text-left">
                {`Add ${missingPart.title} to ${chapterTitle}`}
              </Button>
            </div>
          ),
        }
      : null;

  if (!partStep) return <CardShell><p className="text-ui text-muted">Part removed.</p></CardShell>;
  return (
    <CardShell title={missingPart.title}>
      <CardSteps partTitle={missingPart.title} steps={[...(live.hasResearchQuestion ? [] : [questionStep(ids)]), partStep]} />
      <Refusal message={message} />
    </CardShell>
  );
}

type RunState = SectionCardFormState & { mode?: DraftAssistMode; renderedHold?: number };

function ReadyCard({ card, live, projectId, sessionId, messageId, parts = [], sources, onCancel }: ChatSectionCardProps & {
  live: Ready; onCancel: () => void;
}) {
  const ids = { projectId, sessionId, messageId };
  const router = useRouter();
  const { part, picked, assigned, assist } = live;
  const draftHref = (mode?: DraftAssistMode) =>
    panelHrefKeepingChat(projectId, sessionId || null, "draft", { section: part.id, ...(mode ? { mode } : {}) }, "research-draft-section");

  const formats: PartFormat[] = part.formats.map((entry) =>
    formatsFor(part.slot).find(({ key }) => key === entry.key)
      ?? { key: entry.key, label: entry.label, description: "", instruction: "", ...(entry.needsBeneficiaries ? { needsBeneficiaries: true as const } : {}) });
  const [unticked, setUnticked] = useState<ReadonlySet<string>>(new Set());
  const [formatKey, setFormatKey] = useState(() =>
    (formats.find(({ key }) => key === card.format) ?? formats.find(({ key }) => key === part.format) ?? formats[0])?.key ?? null);
  const [beneficiaries, setBeneficiaries] = useState<string[]>(part.beneficiaries);
  const format = formats.find(({ key }) => key === formatKey) ?? null;
  const formatBlocked = formatBlockedReason(format, beneficiaries);

  const reader = useReadIt(projectId, [...picked, ...assigned], live.readCredits);
  const uploads = useRowUploads(projectId);
  const tickable = picked.filter(({ state }) => isTickable(state));
  const ticked = tickable.filter(({ id }) => !unticked.has(id));
  const offers = assist ? sectionCardModes({
    assist, assigned, ticked, reading: reader.reading, formatBlocked,
    untickable: picked.filter(({ state }) => state === "no-text"),
  }) : [];
  const [mode, setMode] = useState<DraftAssistMode>(() =>
    offers.find((offer) => offer.mode === part.assistMode)?.available ? part.assistMode : DraftAssistMode.COACH);
  const [draftConfirmed, setDraftConfirmed] = useState(false);
  const [changing, setChanging] = useState(false);
  const changeId = useId();
  const change = usePointCard(ids);
  const marking = useMarkRead([...picked, ...assigned]);

  const [result, run, running] = useActionState<RunState, { data: FormData; mode: DraftAssistMode; renderedHold?: number }>(
    async (_previous, { data, mode: ranMode, renderedHold }) => ({ ...await runSectionCardAction({}, data), mode: ranMode, renderedHold }),
    {},
  );
  // Every finished run opens the Draft panel on the part, the chat kept beside it.
  useEffect(() => {
    if (result.done) router.push(result.done.href, { scroll: false });
  }, [result.done, router]);

  // A stored outcome, or the run that just finished: what happened, and the way in.
  const outcome = card.outcome;
  if (outcome || result.done) {
    const href = result.done?.href ?? draftHref(outcome?.status === "written" ? outcome.mode : DraftAssistMode.COACH);
    const points = result.done ? result.coach?.points : outcome?.status === "coached" ? outcome.points : undefined;
    const writtenMode = result.done ? (result.mode === "STRUCTURE" || result.mode === "DRAFT" ? result.mode : null)
      : outcome?.status === "written" ? outcome.mode : null;
    return (
      <CardShell title={part.title} subtitle={`in ${part.chapterTitle}`}>
        <div role="status" className="space-y-3">
          {writtenMode ? (
            <p className="text-ui text-foreground">{sectionCardDoneLine(writtenMode, part.title)}</p>
          ) : points ? <CoachPoints points={points} projectId={projectId} sources={sources} /> : null}
        </div>
        <OpenPart href={href} partTitle={part.title} />
      </CardShell>
    );
  }

  // An older card nobody ran: only the way to the part.
  if (!assist) {
    return (
      <CardShell title={part.title} subtitle={`in ${part.chapterTitle}`}>
        <OpenPart href={draftHref()} partTitle={part.title} />
      </CardShell>
    );
  }

  const selected = offers.find((offer) => offer.mode === mode);
  const renderedHold = assist.holds[mode];
  const quote = result.updatedQuote && result.mode === mode && result.renderedHold === renderedHold ? result.updatedQuote.credits : undefined;
  const hold = quote ?? renderedHold;
  const needsConfirm = mode === DraftAssistMode.DRAFT && !draftConfirmed;
  const canAct = Boolean(sessionId && messageId);
  const runDisabled = running || !canAct || !selected?.available || hold === undefined || needsConfirm;

  function submit() {
    if (runDisabled || hold === undefined) return;
    const data = idsForm(ids);
    data.set("mode", mode);
    for (const { id } of ticked) data.append("sourceId", id);
    if (format) {
      data.set("format", format.key);
      if (format.needsBeneficiaries) {
        data.set("setBeneficiaries", "1");
        for (const group of beneficiaries) data.append("beneficiary", group);
      }
    }
    data.set("quotedCredits", String(hold));
    if (mode === DraftAssistMode.DRAFT) data.set("confirmDraft", "1");
    startTransition(() => run({ data, mode, renderedHold }));
  }

  const otherParts = parts.filter(({ id }) => id !== part.id)
    .map(({ id, title, chapterTitle }) => ({ id, label: partChoiceLabel(title, chapterTitle) }));

  return (
    <CardShell title={part.title} subtitle={`in ${part.chapterTitle}`}>
      {otherParts.length > 0 ? (
        <div className="space-y-2">
          <Button variant="ghost" size="sm" className="-ml-2 min-h-11 text-muted" aria-expanded={changing} aria-controls={changeId}
            disabled={running} onClick={() => setChanging((open) => !open)}>Change part</Button>
          {changing ? (
            <div id={changeId} className="space-y-2">
              <p className="text-meta font-medium text-faint">Which part?</p>
              <PartChoices options={otherParts} disabled={change.busy || !canAct} busyId={change.busyId} onPick={(id) => change.point(id)} />
              <Refusal message={change.message} />
            </div>
          ) : null}
        </div>
      ) : null}

      <UsingPapers picked={picked} assigned={assigned} disabled={running}
        actions={{
          openHref: (sourceId) => panelHrefKeepingChat(projectId, sessionId || null, "sources", { source: sourceId }),
          markRead: marking.markRead,
          markingId: marking.markingId,
          readIt: (row) => { void reader.readIt(row); },
          readCredits: reader.creditsFor,
          reading: reader.reading,
          upload: (row, file) => { void uploads.upload(row, file); },
          uploads: uploads.uploads,
          refusals: [reader.refusal, marking.refusal].filter((refusal) => refusal !== null),
        }}
        isTicked={(id) => ticked.some((paper) => paper.id === id)}
        onToggle={(id, on) => setUnticked((current) => {
          const next = new Set(current);
          if (on) next.delete(id); else next.add(id);
          return next;
        })} />

      {formats.length > 0 && format ? (
        <fieldset className="min-w-0 space-y-3" disabled={running}>
          <PartFormatFields touch formats={formats} current={format} beneficiaries={beneficiaries}
            onCommit={(key, groups) => { setFormatKey(key); setBeneficiaries(groups); }} />
        </fieldset>
      ) : null}

      {!assist.hasResearchQuestion ? (
        <p className="text-meta text-warning">
          {SAVE_QUESTION_FIRST}{" "}
          <Link href={panelHrefKeepingChat(projectId, sessionId || null, "question")} scroll={false} className={cardLinkClass}>Open Question</Link>
        </p>
      ) : null}

      <ModeChoices offers={offers} selected={mode} disabled={running}
        onSelect={(next) => { setMode(next); }} />

      {selected?.available && hold !== undefined ? (
        <p className="flex flex-wrap gap-x-2 text-meta text-muted">
          <span className="tabular-nums">{sectionCardCostLine(mode, hold, part.title)}</span>
          {ticked.length < tickable.length ? <span className="text-faint">Price updates when you run</span> : null}
        </p>
      ) : null}

      {needsConfirm && selected?.available ? <DraftConfirm partTitle={part.title} onConfirm={() => setDraftConfirmed(true)} /> : null}

      {quote !== undefined ? (
        <p role="status" className="text-meta text-foreground">The credit estimate changed. Review the updated amount before trying again.</p>
      ) : null}
      <Refusal message={result.message} />

      <div className="flex flex-wrap items-center justify-end gap-2">
        <Button variant="ghost" size="sm" className="min-h-11" disabled={running} onClick={onCancel}>Cancel</Button>
        <Button size="sm" className="min-h-11" disabled={runDisabled} aria-busy={running || undefined} onClick={submit}>
          {running ? "Working…" : RUN_LABELS[mode]}
        </Button>
      </div>
    </CardShell>
  );
}

function DraftConfirm({ partTitle, onConfirm }: { partTitle: string; onConfirm: () => void }) {
  const title = useId();
  return (
    <div role="group" aria-labelledby={title} className="space-y-2 rounded-panel border border-border-stronger bg-surface-2 p-3">
      <p id={title} className="wrap-anywhere text-ui font-medium text-foreground">{`Turn on Draft for "${partTitle}"?`}</p>
      <p className="text-meta text-muted">{DRAFT_CONFIRM_BODY}</p>
      <Button size="sm" variant="secondary" className="min-h-11" onClick={onConfirm}>Turn on Draft</Button>
    </div>
  );
}
