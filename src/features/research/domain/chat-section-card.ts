import type { DraftAssistMode } from "@prisma/client";
import {
  ASSIST_MODE_LABELS,
  ASSIST_MODE_ORDER,
  formatAssistCost,
  offeredModes,
  unavailableReason,
  type SectionAssist,
} from "./assist-mode";
import { waitingForPapers, type SectionCard, type SectionCardOutcome } from "./chat-reply";

// The section card's live view and the rules the card draws from it (research
// piece 5). Client-safe: the server fills `live` (server/chat-section-card.ts)
// and the chat card (ui/chat-section-card.tsx) reads it. Mode availability is
// `offeredModes`, the editor's own rule, re-run on the papers still ticked.
//
// "Reading" is never a stored state: nothing on the server is reading a paper
// between requests. A paper is reading only while a card-reading batch on this
// page runs for it (ui/card-reading-store.ts); otherwise one with full text and
// no card is "unread", and the card offers to read it.

export type PickedState = "read" | "unread" | "unmarked" | "excluded" | "no-text" | "removed";

/** A source's own state, read from its row (a picked paper may be gone; an assigned one is not). */
export type SourceReadState = Exclude<PickedState, "removed">;

/**
 * A source's triage as stored, carried only on a row not marked read yet. The
 * card's "Mark read" posts it back unchanged beside state READ, exactly what
 * the Sources tab's triage form posts, so marking read keeps the rating.
 */
export type SourceTriage = { relevance: number | null; exclusionReason: string };

/**
 * One source row in `Using`. Only a row not marked read carries its triage, and
 * it always does. A row with no full text carries the paper's page, if it has one.
 */
export type CardSourceRow<State extends PickedState = PickedState> = State extends "unmarked"
  ? { id: string; title: string; state: State; triage: SourceTriage }
  : State extends "no-text"
  ? { id: string; title: string; state: State; url?: string }
  : { id: string; title: string; state: State };

export type UnmarkedSourceRow = CardSourceRow<"unmarked">;

export type SectionCardLive =
  | { state: "removed" }
  | { state: "choose"; candidates: { id: string; title: string; chapterTitle: string }[] }
  /** A template part, in a project with no sections at all: the outline comes first. */
  | { state: "no-outline"; hasResearchQuestion: boolean }
  | {
      state: "missing";
      chapterId: string | null;
      chapterTitle: string | null;
      /** The project's chapters, for picking one when the template's chapter is gone. */
      chapters: { id: string; title: string }[];
      hasResearchQuestion: boolean;
    }
  | {
      state: "ready";
      part: {
        id: string; title: string; chapterTitle: string; slot: string;
        formats: { key: string; label: string; needsBeneficiaries: boolean }[];
        format: string | null; beneficiaries: string[]; assistMode: DraftAssistMode;
      };
      picked: CardSourceRow[];
      /** "read" counts toward Structure and Draft, the editor's own rule. */
      assigned: CardSourceRow<SourceReadState>[];
      /** Only on the newest card with no outcome; null on older cards. */
      assist: SectionAssist | null;
      /** What reading one paper may use: the hold a source card reserves. */
      readCredits: number;
    };

export type LiveSectionCard = SectionCard & { live: SectionCardLive };

/** A section card in a chat turn: `live` is missing only when the server could not read it. */
export type ChatTurnSectionCard = SectionCard & { live?: SectionCardLive };

/** How a part is named in the card's part lists (`Which part?`, `Change part`). */
export function partChoiceLabel(title: string, chapterTitle: string) {
  return chapterTitle ? `${title} · ${chapterTitle}` : title;
}

export const SAVE_QUESTION_FIRST = "Save a research question first.";

/** The line under a picked paper that is not ready to write from. */
export const PICKED_STATE_NOTES: Record<Exclude<PickedState, "read">, string> = {
  unread: "Not read by Thales yet.",
  unmarked: "Not marked read yet.",
  excluded: "You excluded it from the review.",
  "no-text": "No full text yet.",
  removed: "Removed from project",
};

/** An unread paper while a batch is reading it. */
export const READING_NOTE = "Reading…";

export const NO_OUTLINE_STEP = "This project has no outline yet.";

/** "Read it · up to N credits": the cost on the button, before anything runs. */
export function readItLabel(credits: number) {
  return `Read it · ${formatAssistCost(credits)}`;
}

function papers(count: number) {
  return `${count} ${count === 1 ? "paper" : "papers"}`;
}

/**
 * Why Structure and Draft have no read paper, naming what would give them one:
 * papers to read, to mark read, or to give a PDF. Null when the card lists none
 * of those, so the editor's own no-sources sentence is said instead.
 */
export function missingSourcesReason(rows: readonly { state: PickedState }[]) {
  const count = (state: PickedState) => rows.filter((row) => row.state === state).length;
  const steps = [
    count("unread") > 0 ? `read ${papers(count("unread"))} with Thales` : null,
    count("unmarked") > 0 ? `mark ${papers(count("unmarked"))} read` : null,
    count("no-text") > 0 ? `add the PDF for ${papers(count("no-text"))}` : null,
  ].filter((step): step is string => step !== null);
  return steps.length > 0 ? `Needs a read paper first: ${steps.join(", or ")}.` : null;
}

/** A paper with no text, one the student excluded, or one gone from the project, cannot be written from. */
// An unread paper can: ticking it assigns it, and it counts once read.
export function isTickable(state: PickedState) {
  return state !== "no-text" && state !== "excluded" && state !== "removed";
}

export type CardModeOffer = { mode: DraftAssistMode; available: boolean; reason: string | null };

/**
 * The three modes for the papers still ticked. `offeredModes` decides from the
 * preference and whether any read source remains. Papers a batch is reading
 * right now hold Structure and Draft back; otherwise the reason names what is
 * missing (`missingSourcesReason`) before the editor's no-sources sentence. A
 * missing research question is said once by the card, not per mode.
 */
export function sectionCardModes(input: {
  assist: Pick<SectionAssist, "preference" | "hasResearchQuestion">;
  assigned: readonly { id: string; state: SourceReadState }[];
  ticked: readonly { id: string; state: PickedState }[];
  /** Sources a card-reading batch on this page is reading now. */
  reading: ReadonlySet<string>;
  /** Picks that cannot be ticked until they get a PDF: named in the reason only. */
  untickable?: readonly { id: string; state: PickedState }[];
  formatBlocked: string | null;
}): CardModeOffer[] {
  const rows = [...input.assigned, ...input.ticked];
  const hasSources = rows.some(({ state }) => state === "read");
  const waiting = rows.filter(({ id, state }) => state === "unread" && input.reading.has(id)).length;
  const missing = missingSourcesReason([...rows, ...(input.untickable ?? [])]
    .filter(({ id, state }) => !(state === "unread" && input.reading.has(id))));
  const offered = new Map(offeredModes({ preference: input.assist.preference, hasAssignedSources: hasSources })
    .map((entry) => [entry.mode, entry]));

  return ASSIST_MODE_ORDER.map((mode) => {
    const offer = offered.get(mode);
    const writes = mode !== "COACH";
    const reason = !offer
      ? unavailableReason(mode, "preference")
      : writes && waiting > 0
        ? waitingForPapers(waiting)
        : !offer.available
          ? (offer.reason === "no-sources" ? missing : null) ?? unavailableReason(mode, offer.reason)
          : writes
            ? input.formatBlocked
            : null;
    return { mode, available: input.assist.hasResearchQuestion && reason === null, reason };
  });
}

/** `Up to <N> credits · …`, the card's one cost line. */
export function sectionCardCostLine(mode: DraftAssistMode, hold: number, partTitle: string) {
  const cost = formatAssistCost(hold);
  const upTo = cost.charAt(0).toUpperCase() + cost.slice(1);
  return mode === "COACH"
    ? `${upTo} · Coach asks questions and writes nothing into your part`
    : `${upTo} · Goes to the AI column of ${partTitle}, never into your text`;
}

/** What a finished Structure or Draft run says. Coach shows its points instead. */
export function sectionCardDoneLine(mode: Extract<SectionCardOutcome, { status: "written" }>["mode"], partTitle: string) {
  return `Done. ${ASSIST_MODE_LABELS[mode]} is in the AI column of ${partTitle}.`;
}
