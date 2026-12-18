import { DraftAssistMode } from "@prisma/client";

import type { ResearchDraftMode } from "@/src/features/settings/domain/defaults";

// Which assist modes a section may use — decision D4 (roadmap.md §11) as one
// pure rule. The picker (R5-9) and the server-side mode gate (R5-7) both read
// it, so the mode a student is offered and the mode the server accepts cannot
// disagree.
//
// Two things narrow the three modes:
//
// - The preference, whose values name what they permit: `coach_only`,
//   `up_to_structure`, and `up_to_draft`, with Draft still opted into section
//   by section. A mode the preference excludes is not offered at all.
// - The section's sources. Structure and Draft write into `aiContent` from the
//   sources assigned to the section (D11), so with none assigned they are shown
//   but disabled, with the reason (roadmap.md §8, error states).
//
// Coach survives both: it writes no prose and needs no source, so every
// section can open in Coach.
//
// Critique is not a mode. It is available in every one, and nothing here
// governs it.

export type AssistModeContext = {
  preference: ResearchDraftMode;
  hasAssignedSources: boolean;
};

export type ModeAvailability =
  | { available: true }
  | { available: false; reason: "preference" | "no-sources" };

/** A mode the picker shows. One the preference excludes is never in the list. */
export type OfferedMode =
  | { mode: DraftAssistMode; available: true }
  | { mode: DraftAssistMode; available: false; reason: "no-sources" };

export const ASSIST_MODE_LABELS: Record<DraftAssistMode, string> = {
  COACH: "Coach",
  STRUCTURE: "Structure",
  DRAFT: "Draft",
};

export const ASSIST_MODE_DESCRIPTIONS: Record<DraftAssistMode, string> = {
  COACH: "Questions about your own writing, and what to weigh. Writes nothing into your section.",
  STRUCTURE: "Topic sentences and a paragraph plan from this section's sources, written beside your text as a scaffold.",
  DRAFT: "Full prose from this section's sources, written beside your text as an AI draft.",
};

/** The same modes where the student is writing a part: the chat's cards, which say "part" throughout. */
export const PART_MODE_DESCRIPTIONS: Record<DraftAssistMode, string> = {
  ...ASSIST_MODE_DESCRIPTIONS,
  COACH: "Questions about your own writing, and what to weigh. Writes nothing into your part.",
};

/** The body of Draft's per-part confirmation: the editor's picker and the chat's section card. */
export const DRAFT_CONFIRM_BODY =
  "Draft writes full prose for this one section, from its own sources, into the AI column, never into your writing. If you generate a draft, this section's AI-use record says Draft from then on, even if you switch back.";

const creditFormat = new Intl.NumberFormat("en-US");

export function formatAssistCost(hold: number) {
  return `up to ${formatCredits(hold)} credits`;
}

/** A credit count as every screen writes it: 1,000. */
export function formatCredits(credits: number) {
  return creditFormat.format(credits);
}

/**
 * Why a mode is unavailable, in the words the student sees. One wording, read
 * by the picker before a click and by the server gate after one, so the reason
 * a mode is shown disabled is the reason a request for it is refused.
 */
export function unavailableReason(
  mode: DraftAssistMode,
  reason: "preference" | "no-sources",
): string {
  return reason === "preference"
    ? `${ASSIST_MODE_LABELS[mode]} is turned off by your AI writing help setting. You can change it in Settings › Research.`
    : `${ASSIST_MODE_LABELS[mode]} writes from this section's own sources, and none of them can be used yet. Assign a read source to the section first.`;
}

/** Picker order: from least the model writes to most. */
export const ASSIST_MODE_ORDER = [
  DraftAssistMode.COACH,
  DraftAssistMode.STRUCTURE,
  DraftAssistMode.DRAFT,
] as const satisfies readonly DraftAssistMode[];

const PERMITTED: Record<ResearchDraftMode, readonly DraftAssistMode[]> = {
  coach_only: [DraftAssistMode.COACH],
  up_to_structure: [DraftAssistMode.COACH, DraftAssistMode.STRUCTURE],
  up_to_draft: [
    DraftAssistMode.COACH,
    DraftAssistMode.STRUCTURE,
    DraftAssistMode.DRAFT,
  ],
};

/** The modes that write into `aiContent` from the section's sources. */
const NEEDS_SOURCES: readonly DraftAssistMode[] = [
  DraftAssistMode.STRUCTURE,
  DraftAssistMode.DRAFT,
];

function permittedModes(preference: ResearchDraftMode) {
  // The strictest preference, not the column's default. Falling back to
  // "up_to_draft" would hand Draft to any value this code cannot read: a
  // hand-edited row, a pre-rename spelling, or one a later release adds that
  // an older deploy still serves. `hasOwn` rather than a plain lookup, so a
  // key such as "constructor" cannot resolve to something on Object's
  // prototype.
  return Object.hasOwn(PERMITTED, preference)
    ? PERMITTED[preference]
    : PERMITTED.coach_only;
}

/**
 * Whether a section may use `mode`, and if not, why. The preference is
 * checked first: a mode it excludes is not offered at all, so whether the
 * section has sources does not matter to it.
 */
export function modeAvailability(
  mode: DraftAssistMode,
  context: AssistModeContext,
): ModeAvailability {
  if (!permittedModes(context.preference).includes(mode)) {
    return { available: false, reason: "preference" };
  }

  if (!context.hasAssignedSources && NEEDS_SOURCES.includes(mode)) {
    return { available: false, reason: "no-sources" };
  }

  return { available: true };
}

/** The modes the picker shows, in order, with the reason any is disabled. */
export function offeredModes(context: AssistModeContext): OfferedMode[] {
  return ASSIST_MODE_ORDER.flatMap((mode): OfferedMode[] => {
    const availability = modeAvailability(mode, context);

    if (availability.available) {
      return [{ mode, available: true }];
    }

    return availability.reason === "no-sources"
      ? [{ mode, available: false, reason: "no-sources" }]
      : [];
  });
}

/** Client-safe view of one section?s assistance controls. */
export type SectionAssist = {
  /** The modes the picker shows. One the preference excludes is not here. */
  offered: OfferedMode[];
  preference: ResearchDraftMode;
  /** Each offered mode's hold, in credits, for this section as it stands. */
  holds: Partial<Record<DraftAssistMode, number>>;
  hasResearchQuestion: boolean;
};

/** An available linked mode applies to the section the page actually opens. */
export function readInitialAssistMode(
  value: unknown,
  requestedSection: unknown,
  selectedId: string | null,
  assist: Pick<SectionAssist, "offered"> | null,
) {
  if (!selectedId || (requestedSection !== undefined && requestedSection !== selectedId)) return undefined;
  return assist?.offered.find(({ mode, available }) => available && mode === value)?.mode;
}
