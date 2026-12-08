"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { startTransition, useActionState, useEffect, useId, useState, useTransition } from "react";
import { DraftAssistMode } from "@prisma/client";
import {
  runSectionCardAction,
  setSectionCardTargetAction,
  type SectionCardFormState,
} from "@/src/features/research/actions/chat-section-card";
import { addPartAction } from "@/src/features/research/actions/outline";
import { setSourceTriageAction } from "@/src/features/research/actions/sources";
import { DRAFT_CONFIRM_BODY } from "@/src/features/research/domain/assist-mode";
import type { MissingPart } from "@/src/features/research/domain/write-handoff";
import {
  isTickable,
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
import {
  CardShell, cardLinkClass, CoachPoints, ModeChoices, OpenPart, PartChoices, UsingPapers,
} from "@/src/features/research/ui/chat-section-card-parts";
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
  if (live.state === "missing") {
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

function MissingCard({ ids, live, missingPart }: {
  ids: Ids; live: Extract<SectionCardLive, { state: "missing" }>; missingPart: MissingPart;
}) {
  const selectId = useId();
  const [chosen, setChosen] = useState(live.chapters[0]?.id ?? "");
  const { point, busy, message } = usePointCard(ids);
  // The template's chapter when it is there; otherwise the student picks one,
  // and the part is added by title (the slot belongs to the missing chapter).
  const chapterId = live.chapterId ?? chosen;
  const chapterTitle = live.chapterId ? live.chapterTitle : live.chapters.find(({ id }) => id === chosen)?.title;

  function add() {
    point(chapterId, async () => {
      const data = new FormData();
      data.set("projectId", ids.projectId);
      data.set("chapterId", chapterId);
      if (live.chapterId) data.set("slot", missingPart.slot); else data.set("title", missingPart.title);
      const result = await addPartAction({}, data);
      return result.createdSectionId ? { sectionId: result.createdSectionId } : { message: result.message ?? "That part could not be added." };
    });
  }

  return (
    <CardShell>
      {!live.chapterId && live.chapters.length > 0 ? (
        <div className="flex min-w-0 flex-col gap-1">
          <label htmlFor={selectId} className="text-meta font-medium text-faint">Chapter</label>
          <select id={selectId} value={chosen} disabled={busy} onChange={(event) => setChosen(event.target.value)}
            className="min-h-11 w-full min-w-0 rounded-control border border-border-strong bg-background px-3 text-ui text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            {live.chapters.map(({ id, title }) => <option key={id} value={id}>{title}</option>)}
          </select>
        </div>
      ) : null}
      {chapterId && chapterTitle ? (
        <>
          <p className="wrap-anywhere text-ui text-foreground">{`${chapterTitle} has no ${missingPart.title} yet.`}</p>
          <Button size="sm" disabled={busy || !ids.sessionId || !ids.messageId} aria-busy={busy || undefined} onClick={add}
            className="h-auto min-h-11 max-w-full whitespace-normal text-left">
            {`Add ${missingPart.title} to ${chapterTitle}`}
          </Button>
        </>
      ) : <p className="text-ui text-muted">Part removed.</p>}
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

  const tickable = picked.filter(({ state }) => isTickable(state));
  const ticked = tickable.filter(({ id }) => !unticked.has(id));
  const offers = assist ? sectionCardModes({ assist, assigned, ticked, formatBlocked }) : [];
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
    if (result.done) router.push(result.done.href);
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
        unmarked={{
          openHref: (sourceId) => panelHrefKeepingChat(projectId, sessionId || null, "sources", { source: sourceId }),
          markRead: marking.markRead,
          markingId: marking.markingId,
          refusal: marking.refusal,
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
          <Link href={panelHrefKeepingChat(projectId, sessionId || null, "question")} className={cardLinkClass}>Open Question</Link>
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
