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

export type PickedState = "read" | "reading" | "unmarked" | "excluded" | "no-text" | "removed";

/** A source's own state, read from its row (a picked paper may be gone; an assigned one is not). */
export type SourceReadState = Exclude<PickedState, "removed">;

/**
 * A source's triage as stored, carried only on a row not marked read yet. The
 * card's "Mark read" posts it back unchanged beside state READ, exactly what
 * the Sources tab's triage form posts, so marking read keeps the rating.
 */
export type SourceTriage = { relevance: number | null; exclusionReason: string };

/** One source row in `Using`. Only a row not marked read carries its triage, and it always does. */
export type CardSourceRow<State extends PickedState = PickedState> = State extends "unmarked"
  ? { id: string; title: string; state: State; triage: SourceTriage }
  : { id: string; title: string; state: State };

export type UnmarkedSourceRow = CardSourceRow<"unmarked">;

export type SectionCardLive =
  | { state: "removed" }
  | { state: "choose"; candidates: { id: string; title: string; chapterTitle: string }[] }
  | {
      state: "missing";
      chapterId: string | null;
      chapterTitle: string | null;
      /** The project's chapters, for picking one when the template's chapter is gone. */
      chapters: { id: string; title: string }[];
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
      assist: (SectionAssist & { waitingCount: number; waitingReason: string | null }) | null;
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
  reading: "Reading…",
  unmarked: "Not marked read yet.",
  excluded: "You excluded it from the review.",
  "no-text": "No full text yet. Add the PDF in Sources.",
  removed: "Removed from project",
};

/** A paper with no text, one the student excluded, or one gone from the project, cannot be written from. */
export function isTickable(state: PickedState) {
  return state !== "no-text" && state !== "excluded" && state !== "removed";
}

export type CardModeOffer = { mode: DraftAssistMode; available: boolean; reason: string | null };

/**
 * The three modes for the papers still ticked. `offeredModes` decides from the
 * preference and whether any read source remains; papers still being read hold
 * Structure and Draft back, and that reason comes before the no-sources one.
 * A missing research question is said once by the card, not per mode.
 */
export function sectionCardModes(input: {
  assist: Pick<SectionAssist, "preference" | "hasResearchQuestion">;
  assigned: readonly { state: SourceReadState }[];
  ticked: readonly { state: PickedState }[];
  formatBlocked: string | null;
}): CardModeOffer[] {
  const hasSources = [...input.assigned, ...input.ticked].some(({ state }) => state === "read");
  const waiting = input.ticked.filter(({ state }) => state === "reading").length;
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
          ? unavailableReason(mode, offer.reason)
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
