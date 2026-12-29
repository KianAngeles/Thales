"use server";

import { revalidatePath } from "next/cache";
import { DraftAssistMode } from "@prisma/client";
import { prisma } from "@/src/lib/db/client";
import { getErrorMessage } from "@/src/lib/errors";
import { requireOnboardedAppUser } from "@/src/server/auth/session";
import { readPreferences } from "@/src/features/settings/server/read";
import type { GuidancePoint } from "@/src/features/research/domain/advice-mood";
import { modeAvailability, unavailableReason } from "@/src/features/research/domain/assist-mode";
import {
  SECTION_CARD_MAX_CONSIDERATIONS,
  SECTION_CARD_MAX_POINT_TEXT,
  SECTION_CARD_MAX_POINTS,
  type SectionCardOutcome,
} from "@/src/features/research/domain/chat-reply";
import { panelHrefKeepingChat } from "@/src/features/research/domain/panel-param";
import { isPartFormat, readFormatOptions } from "@/src/features/research/domain/part-formats";
import type { DraftFormState } from "@/src/features/research/actions/draft";
import { readOwnedChatCard, writeChatCard } from "@/src/features/research/server/chat-card-message";
import { addPartAction } from "@/src/features/research/actions/outline";
import { findPartForMissing, isUsablePart, resolveCardSectionId } from "@/src/features/research/server/chat-section-card";
import {
  generateSectionDraft,
  readDraftMode,
  RESEARCH_QUESTION_REQUIRED,
} from "@/src/features/research/server/generate-section-draft";
import { readOwnedProject } from "@/src/features/research/server/projects";
import {
  setPartAssistMode,
  setPartFormat,
  setSourceAssignment,
} from "@/src/features/research/server/sections";

// The chat's section card (research piece 5): choosing its part, and running it.
//
// A Server Action is a public endpoint, so nothing posted is trusted. The card
// is read back from the stored message, owner-, project- and session-scoped;
// the part is re-checked with the same rule the card uses to say `Part
// removed.`; a posted source is used only when it is one of the card's own
// picks. The run then goes through the editor's generation core, which applies
// every editor rule again (sources, format, the price shown).
//
// Every refusal of our own (steps 1–4 below) comes before anything is written:
// no source is assigned, no format saved, nothing metered. A format the save
// itself refuses (step 6) stops the run before the core, keeping the free
// assignments, as a refusal from the core would.

export type SectionCardFormState = DraftFormState & { done?: { href: string } };

const CARD_NOT_FOUND = "That card could not be found.";
const SECTION_NOT_FOUND = "That section could not be found.";
const FORMAT_NOT_AVAILABLE = "That format is not available for this part.";

function field(formData: FormData, name: string) {
  return String(formData.get(name) ?? "").trim();
}

/** The part a card points at, when it is still a usable part of this project. */
async function readCardPart(userId: string, projectId: string, sectionId: string) {
  const part = await prisma.researchSection.findFirst({
    where: { id: sectionId, userId },
    select: { id: true, projectId: true, parentId: true, slot: true, format: true, formatOptions: true },
  });

  return isUsablePart(part, projectId) ? part : null;
}

// The stored card's caps: a longer answer is trimmed so the card stays
// readable, never dropped.
function storablePoints(points: GuidancePoint[]): GuidancePoint[] {
  return points.slice(0, SECTION_CARD_MAX_POINTS).map((point) => ({
    decision: point.decision.slice(0, SECTION_CARD_MAX_POINT_TEXT),
    considerations: point.considerations.slice(0, SECTION_CARD_MAX_CONSIDERATIONS).map((item) => item.slice(0, SECTION_CARD_MAX_POINT_TEXT)),
    justifyAgainst: point.justifyAgainst.slice(0, SECTION_CARD_MAX_POINT_TEXT),
  }));
}

function sameList(a: readonly string[], b: readonly string[]) {
  return a.length === b.length && a.every((entry, index) => entry === b[index]);
}

/**
 * Points an unresolved card (several matching parts, or a part just added) at
 * one part of this project. Free: nothing is generated or metered.
 */
export async function setSectionCardTargetAction(
  _prevState: SectionCardFormState,
  formData: FormData,
): Promise<SectionCardFormState> {
  const appUser = await requireOnboardedAppUser();
  const projectId = field(formData, "projectId");
  const messageId = field(formData, "messageId");
  const sectionId = field(formData, "sectionId");
  const owned = await readOwnedChatCard(appUser.id, projectId, field(formData, "sessionId"), messageId, "section");

  if (!owned) {
    return { message: CARD_NOT_FOUND };
  }

  const part = sectionId ? await readCardPart(appUser.id, projectId, sectionId) : null;

  if (!part) {
    return { message: SECTION_NOT_FOUND };
  }

  // A named format and any outcome belonged to the old target.
  await writeChatCard(appUser.id, owned.messageId, {
    ...owned.card, sectionId: part.id, candidateIds: [], missingPart: null, format: null, outcome: null,
  });
  revalidatePath(`/research/${projectId}`);

  return { saved: true };
}

/**
 * "Add <Part> to <Chapter>" on a card whose part the project lacks. Free.
 * Never a second copy: when the project already has the part (the outline
 * was created since, or an earlier click added it) the card is pointed at
 * that part and nothing is added. Otherwise the outline's own add-part action
 * adds it, by slot to the template's chapter or by title to another, and the
 * card is pointed at the new part.
 */
export async function addSectionCardPartAction(
  _prevState: SectionCardFormState,
  formData: FormData,
): Promise<SectionCardFormState> {
  const appUser = await requireOnboardedAppUser();
  const projectId = field(formData, "projectId");
  const owned = await readOwnedChatCard(appUser.id, projectId, field(formData, "sessionId"), field(formData, "messageId"), "section");
  const missing = owned?.card.sectionId === null ? owned.card.missingPart : null;

  if (!owned || !missing) {
    return { message: CARD_NOT_FOUND };
  }

  const point = async (sectionId: string) => {
    await writeChatCard(appUser.id, owned.messageId, {
      ...owned.card, sectionId, candidateIds: [], missingPart: null, format: null, outcome: null,
    });
    revalidatePath(`/research/${projectId}`);
    return { saved: true };
  };

  const existing = await findPartForMissing(appUser.id, projectId, missing);
  if (existing) {
    return point(existing.id);
  }

  const chapterId = field(formData, "chapterId");
  const chapter = chapterId
    ? await prisma.researchSection.findFirst({
        where: { id: chapterId, userId: appUser.id, projectId, parentId: null },
        select: { id: true, projectId: true, parentId: true, slot: true },
      })
    : null;

  if (!chapter || chapter.projectId !== projectId || chapter.parentId !== null) {
    return { message: "That chapter could not be found." };
  }

  const add = new FormData();
  add.set("projectId", projectId);
  add.set("chapterId", chapter.id);
  if (chapter.slot === missing.chapterSlot) add.set("slot", missing.slot); else add.set("title", missing.title);
  const added = await addPartAction({}, add);

  if (!added.createdSectionId) {
    return { message: added.message ?? "That part could not be added." };
  }

  return point(added.createdSectionId);
}

/**
 * Runs a section card in one mode, for the one part it points at. Order:
 * (1) the owned card and a usable part; (2) a saved research question; (3) the
 * preference allows the mode; (4) Draft confirmed in the card; (5) the kept
 * picks assigned; (6) the format saved when it changed; (7) the editor's core.
 */
export async function runSectionCardAction(
  _prevState: SectionCardFormState,
  formData: FormData,
): Promise<SectionCardFormState> {
  const startedAt = Date.now();
  const appUser = await requireOnboardedAppUser();
  const projectId = field(formData, "projectId");
  const sessionId = field(formData, "sessionId");
  const messageId = field(formData, "messageId");
  const mode = readDraftMode(formData.get("mode"));

  if (!mode) {
    return { message: "That is not a mode a section can be drafted in." };
  }

  // (1) The card, read back from the caller's own chat, and its part.
  const owned = await readOwnedChatCard(appUser.id, projectId, sessionId, messageId, "section");

  if (!owned) {
    return { message: CARD_NOT_FOUND };
  }

  const { card } = owned;
  // A card made before its part existed runs on the part it now names.
  const targetId = await resolveCardSectionId(appUser.id, projectId, card);
  const part = targetId ? await readCardPart(appUser.id, projectId, targetId) : null;

  if (!part) {
    return { message: SECTION_NOT_FOUND };
  }

  const sectionId = part.id;

  // (2) The editor's own refusal, in its own words.
  const project = await readOwnedProject(appUser.id, projectId);

  if (!project) {
    return { message: CARD_NOT_FOUND };
  }

  if (!project.researchQuestion) {
    return { message: RESEARCH_QUESTION_REQUIRED };
  }

  // (3) Only the preference is judged here: sources are assigned in (5), and
  // the core judges them after.
  const preferences = await readPreferences(appUser.id);
  const availability = modeAvailability(mode, {
    preference: preferences.researchDraftMode,
    hasAssignedSources: true,
  });

  if (!availability.available) {
    return { message: unavailableReason(mode, "preference") };
  }

  // (4) Draft is turned on for this part inside the card, never implied.
  if (mode === DraftAssistMode.DRAFT && formData.get("confirmDraft") !== "1") {
    return { message: "Turn on Draft for this part before generating." };
  }

  const format = field(formData, "format");
  const beneficiaries = formData.get("setBeneficiaries") === "1"
    ? formData.getAll("beneficiary").map((entry) => String(entry))
    : undefined;

  // Checked before anything is written, so a refused run saves nothing.
  if (format && !isPartFormat(part.slot, format)) {
    return { message: FORMAT_NOT_AVAILABLE };
  }

  // (5) Only the card's own picks, each once. Unticked picks and ids the card
  // never offered are ignored; the assignment itself stays owner-scoped.
  const picked = new Set(card.pickedSourceIds);
  const sourceIds = [...new Set(formData.getAll("sourceId").map((entry) => String(entry).trim()))]
    .filter((sourceId) => picked.has(sourceId));

  await Promise.all(sourceIds.map((sourceId) =>
    setSourceAssignment(appUser.id, { sectionId, sourceId, assigned: true })));

  // (6) The format, and with Per beneficiary its groups, when they changed.
  const formatChanged = format !== "" && (
    format !== part.format ||
    (beneficiaries !== undefined && !sameList(
      readFormatOptions({ beneficiaries }).beneficiaries,
      readFormatOptions(part.formatOptions).beneficiaries,
    ))
  );

  if (formatChanged && !await setPartFormat(appUser.id, sectionId, { format, beneficiaries })) {
    revalidatePath(`/research/${projectId}`);
    return { message: FORMAT_NOT_AVAILABLE };
  }

  // (7) The editor's core, with every one of its rules. Assignments and the
  // format stay if it refuses: both are free and show in the Draft panel.
  const quotedCredits = formData.get("quotedCredits");
  const result = await generateSectionDraft(
    { id: appUser.id, timeZone: appUser.timeZone, startedAt },
    {
      projectId,
      sectionId,
      mode,
      quotedCredits: typeof quotedCredits === "string" ? quotedCredits : null,
      draftConfirmed: true,
    },
  );

  if (result.updatedQuote) {
    return result;
  }

  const succeeded = mode === DraftAssistMode.COACH ? Boolean(result.coach) : result.saved === true;

  if (!succeeded) {
    revalidatePath(`/research/${projectId}`);
    return result;
  }

  const at = new Date().toISOString();
  const outcome: SectionCardOutcome = mode === DraftAssistMode.COACH
    ? {
        status: "coached", sectionId, at, points: storablePoints(result.coach?.points ?? []),
        provider: result.coach?.provider, wasBackup: result.coach?.wasBackup,
      }
    : { status: "written", mode, sectionId, at };

  // Bookkeeping cannot fail work that was generated and paid for.
  try {
    await Promise.all([
      writeChatCard(appUser.id, owned.messageId, { ...card, sectionId, candidateIds: [], missingPart: null, outcome }),
      setPartAssistMode(appUser.id, projectId, sectionId, mode),
    ]);
  } catch (error) {
    console.warn(
      `[research.chat] could not record a section card run: ${getErrorMessage(error, "Unknown error")}`,
    );
  }

  revalidatePath(`/research/${projectId}`);

  return {
    ...result,
    done: {
      href: panelHrefKeepingChat(projectId, sessionId, "draft", { section: sectionId, mode }, "research-draft-section"),
    },
  };
}
