"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import {
  ResearchArtifactKind,
  UsageFeature,
  type Prisma,
} from "@prisma/client";
import { requireOnboardedAppUser } from "@/src/server/auth/session";
import { prisma } from "@/src/lib/db/client";
import { isAnyChatProviderConfigured } from "@/src/features/study-partner/server/chain";
import { readPreferences } from "@/src/features/settings/server/read";
import { estimatePromptGeneration } from "@/src/features/usage/domain/estimates";
import { runMetered } from "@/src/features/usage/server/meter";
import {
  MAX_PARTS_PER_CHAPTER,
  MAX_SECTIONS_PER_PROJECT,
} from "@/src/features/research/domain/limits";
import { isChapter } from "@/src/features/research/domain/outline-tree";
import { menuParts, OPENING_PART } from "@/src/features/research/domain/template-parts";
import {
  buildSynthesisDigest,
  readSectionBrief,
  type SectionBrief,
} from "@/src/features/research/domain/outline";
import {
  readGapAnalysis,
  readThemeMap,
} from "@/src/features/research/domain/synthesis";
import {
  addPartSchema,
  assignNoteSchema,
  assignSourceSchema,
  createSectionSchema,
  editBriefSchema,
  renameSectionSchema,
  wordTargetSchema,
} from "@/src/features/research/domain/schemas";
import {
  addedSectionWordTarget,
  defaultWordTarget,
  deriveSlot,
  getTemplateSlots,
  sectionWordTarget,
} from "@/src/features/research/domain/templates";
import { readOwnedProject } from "@/src/features/research/server/projects";
import { getArtifact, listArtifacts } from "@/src/features/research/server/artifacts";
import {
  assembleSectionPack,
  assembleSourcePack,
} from "@/src/features/research/server/source-pack";
import {
  createSkeleton,
  outlineRequestSize,
  runOutlineBriefs,
  runSingleBrief,
  type BriefTarget,
} from "@/src/features/research/server/outline";
import {
  addStandardParts,
  refreshFindingsParts,
  refreshThemeParts,
  createChapter,
  createPart,
  deleteSection,
  listSections,
  renameSection,
  reorderSections,
  saveBriefs,
  setNoteAssignment,
  setSourceAssignment,
  setWordTarget,
  updateBrief,
} from "@/src/features/research/server/sections";
import { getErrorMessage } from "@/src/lib/errors";

// Building the outline, and everything a student can do to it afterwards.
//
// **Only one action in this file spends anything.** Creating the skeleton,
// renaming, reordering, deleting, assigning a source and correcting a brief by
// hand are all free. `generateBriefsAction` is the metered one, and it is
// deliberately a separate button from "create the outline" so a student gets the
// shape of their paper without paying for it — and so a failed generation leaves
// a usable outline behind instead of nothing.
//
// Two refusals here make no AI call at all, and that is the property worth
// testing rather than the message: no research question (the outline has nothing
// to be about), and no sections (there is nothing to write a brief for).

export type OutlineFormState = {
  message?: string;
  saved?: boolean;
  createdSectionId?: string;
  /** Set when the outline existed already, so the UI can say so quietly. */
  alreadyPresent?: boolean;
  /** Briefs skipped because the student had edited them. */
  preservedEdits?: number;
  /** A neutral outcome to show, e.g. "Added 2 parts." or "Already up to date." */
  notice?: string;
};

/**
 * Create the skeleton from the project's template.
 *
 * Free, and idempotent: `createSkeleton` relies on `@@unique([projectId, order])`
 * plus `skipDuplicates`, so a double-submit produces one outline.
 */
export async function createOutlineAction(
  _prevState: OutlineFormState,
  formData: FormData,
): Promise<OutlineFormState> {
  const appUser = await requireOnboardedAppUser();
  const projectId = String(formData.get("projectId") ?? "").trim();

  if (!projectId) {
    return { message: "Project reference is missing." };
  }

  const project = await readOwnedProject(appUser.id, projectId);

  if (!project) {
    return { message: "That project could not be found." };
  }

  // After Synthesis, the literature chapter starts with a part per theme.
  const themeArtifact = await getArtifact(appUser.id, projectId, ResearchArtifactKind.THEME_MAP);
  const result = await createSkeleton(appUser.id, {
    projectId,
    template: project.template,
    wordTarget: defaultWordTarget(project.level, project.paperType),
    themeNames: themeArtifact ? readThemeMap(themeArtifact.content).themes.map((theme) => theme.name) : [],
  });

  if (!result) {
    return { message: "That project could not be found." };
  }

  revalidatePath(`/research/${projectId}`);

  return {
    saved: true,
    alreadyPresent: result.created === 0 && result.alreadyPresent,
  };
}

/**
 * The pack, the digest, and the targets one brief generation needs.
 *
 * `sectionId` decides the grounding (#108, approved 21 September 2026):
 * with it, only the sources assigned to that section, and only the synthesis
 * claims those sources wholly support; without it, the whole project pack.
 */
async function buildBriefInput(
  userId: string,
  projectId: string,
  targets: BriefTarget[],
  sectionId?: string,
) {
  const [project, pack, artifacts] = await Promise.all([
    readOwnedProject(userId, projectId),
    sectionId
      ? assembleSectionPack(userId, projectId, sectionId)
      : assembleSourcePack(userId, projectId),
    listArtifacts(userId, projectId),
  ]);

  if (!project) {
    return null;
  }

  // Renumbered against *this* pack rather than reusing the ids the artifact
  // stored: a source excluded from this pack shifts every index after it, and a
  // digest citing the old numbering would hand the model markers that resolve
  // to the wrong paper.
  const packIndexById = new Map(
    pack.packed.map((entry) => [entry.id, entry.index]),
  );

  const themeMap = artifacts.find(
    (artifact) => artifact.kind === ResearchArtifactKind.THEME_MAP,
  );
  const gapAnalysis = artifacts.find(
    (artifact) => artifact.kind === ResearchArtifactKind.GAP_ANALYSIS,
  );

  const digest =
    themeMap || gapAnalysis
      ? buildSynthesisDigest(
          readThemeMap(themeMap?.content),
          readGapAnalysis(gapAnalysis?.content),
          packIndexById,
          { requireEverySource: sectionId !== undefined },
        )
      : "";

  const degraded = await prisma.researchSource.count({
    where: {
      id: { in: pack.sourceIds },
      userId,
      cardDegradedGrounding: true,
    },
  });

  return {
    project,
    degraded: degraded > 0,
    input: {
      sections: targets,
      packed: pack.packed,
      pack: pack.pack,
      researchQuestion: project.researchQuestion,
      field: project.field,
      level: project.level,
      paperType: project.paperType,
      synthesisDigest: digest,
      ...(sectionId
        ? { sectionScope: { hasSynthesis: Boolean(themeMap || gapAnalysis) } }
        : {}),
    },
  };
}

type TargetRow = { id: string; slot: string; title: string; order: number; parentId: string | null };

/**
 * What a brief generator is told each target must accomplish.
 *
 * A chapter takes its template slot's purpose. A part (piece 2a — only ever
 * one at a time, on request) takes its template part's, and the opening of a
 * chapter a fixed sentence; a part the student named gets the generic one.
 */
function toTargets(
  sections: TargetRow[],
  template: Parameters<typeof getTemplateSlots>[0],
  outline: readonly TargetRow[] = sections,
): BriefTarget[] {
  const bySlot = new Map(
    getTemplateSlots(template).map((slot) => [slot.slot, slot]),
  );

  return sections.map((section) => {
    if (section.parentId !== null) {
      const chapter = outline.find((row) => row.id === section.parentId);
      const part = chapter
        ? menuParts(template, chapter.slot).find((entry) => entry.slot === section.slot)
        : undefined;
      const opening = section.slot === OPENING_PART.slot;

      return {
        id: section.id,
        slot: section.slot,
        title: opening && chapter ? `${chapter.title} (opening)` : section.title,
        order: section.order,
        purpose:
          part?.purpose ??
          (opening
            ? "Open the chapter: say what it covers and how its parts lead into each other."
            : "A part the student added themselves. Infer what it has to accomplish from its title and its chapter."),
        avoid: part?.avoid ?? "Anything another part of this chapter already covers.",
      };
    }

    const slot = bySlot.get(section.slot);

    return {
      id: section.id,
      slot: section.slot,
      title: section.title,
      order: section.order,
      // A section the student added has no template entry, so it gets a generic
      // structural purpose rather than nothing. The model still writes its
      // argument and its literature points; only this framing is absent.
      purpose:
        slot?.purpose ??
        "A section the student added themselves. Infer what it has to accomplish from its title and its position in the paper.",
      avoid: slot?.avoid ?? "Anything another section already covers.",
    };
  });
}

/**
 * Generate every section's brief — **one AI call, not one per section.**
 *
 * Roadmap §7 is explicit about that, and the cost is why: splitting it would
 * multiply the spend by the section count for no gain, since the model needs the
 * same pack and question in context for all of them.
 *
 * Regeneration preserves hand-edited briefs by default. `replaceEdits` is the
 * explicit override, and the UI has to warn before sending it.
 */
export async function generateBriefsAction(
  _prevState: OutlineFormState,
  formData: FormData,
): Promise<OutlineFormState> {
  const appUser = await requireOnboardedAppUser();
  const projectId = String(formData.get("projectId") ?? "").trim();
  const replaceEdits = formData.get("replaceEdits") === "on";

  if (!projectId) {
    return { message: "Project reference is missing." };
  }

  if (!isAnyChatProviderConfigured()) {
    return {
      message:
        "No AI provider is configured yet. Add GEMINI_API_KEY, GROQ_API_KEY, or OPENROUTER_API_KEY before generating briefs.",
    };
  }

  const project = await readOwnedProject(appUser.id, projectId);

  if (!project) {
    return { message: "That project could not be found." };
  }

  // Refused before the meter, and no provider is touched. An outline with no
  // question behind it would be a plan for a paper nobody has decided on.
  if (!project.researchQuestion) {
    return {
      message:
        "Save a research question first. A brief has to be about something, and nothing was generated.",
    };
  }

  // One brief per chapter (piece 2a): parts inherit their chapter's brief, so
  // the call does not grow with the number of parts.
  const chapters = (await listSections(appUser.id, projectId)).filter(isChapter);

  if (chapters.length === 0) {
    return {
      message:
        "Create the outline first. There are no sections to write briefs for, so nothing was generated.",
    };
  }

  const prepared = await buildBriefInput(
    appUser.id,
    projectId,
    toTargets(chapters, project.template),
  );

  if (!prepared) {
    return { message: "That project could not be found." };
  }

  try {
    const metered = await runMetered(
      {
        userId: appUser.id,
        timeZone: appUser.timeZone,
        feature: UsageFeature.RESEARCH_WRITING,
        // Sized from the prompt this run will send, pack included (#101).
        estimate: estimatePromptGeneration(outlineRequestSize(prepared.input)),
      },
      // Inside the callback rather than beside it: called next to runMetered the
      // allowance would be checked while the request was already away.
      async () =>
        runOutlineBriefs(
          prepared.input,
          (await readPreferences(appUser.id)).preferredProvider,
          prepared.degraded,
        ),
    );

    const run = metered.value;
    const written = await saveBriefs(
      appUser.id,
      [...run.briefs.entries()].map(([sectionId, brief]) => ({
        sectionId,
        brief: brief as unknown as Prisma.InputJsonValue,
      })),
      { preserveEdited: !replaceEdits },
    );

    revalidatePath(`/research/${projectId}`);

    return {
      saved: true,
      preservedEdits: run.briefs.size - written,
    };
  } catch (error) {
    // A usage limit, a fabricated citation, or an unreadable response all arrive
    // here and leave as the form's normal message. The outline itself is
    // untouched, because nothing was written.
    return {
      message: getErrorMessage(
        error,
        "The briefs could not be generated. Your outline is untouched — try again in a moment.",
      ),
    };
  }
}

/**
 * Write or regenerate one section's brief, from that section's assigned
 * sources only (#108).
 *
 * Still metered, still one call. Its prompt carries one section and that
 * section's sources, so it is held and charged for that rather than for the
 * whole pack.
 */
export async function regenerateBriefAction(
  _prevState: OutlineFormState,
  formData: FormData,
): Promise<OutlineFormState> {
  const appUser = await requireOnboardedAppUser();
  const projectId = String(formData.get("projectId") ?? "").trim();
  const sectionId = String(formData.get("sectionId") ?? "").trim();

  if (!projectId || !sectionId) {
    return { message: "Section reference is missing." };
  }

  if (!isAnyChatProviderConfigured()) {
    return {
      message:
        "No AI provider is configured yet. Add GEMINI_API_KEY, GROQ_API_KEY, or OPENROUTER_API_KEY before generating briefs.",
    };
  }

  const project = await readOwnedProject(appUser.id, projectId);

  if (!project) {
    return { message: "That project could not be found." };
  }

  if (!project.researchQuestion) {
    return {
      message:
        "Save a research question first. A brief has to be about something, and nothing was generated.",
    };
  }

  // Owner-scoped, and the section has to be in *this* project: a sectionId from
  // another of the student's papers would otherwise have its brief rewritten
  // from this project's sources.
  const sections = await listSections(appUser.id, projectId);
  const section = sections.find((entry) => entry.id === sectionId);

  if (!section) {
    return { message: "That section could not be found." };
  }

  // Only this section's assigned sources (#108). A section with none still
  // gets a brief, structural only and marked so; the row says that before
  // the button is pressed.
  const prepared = await buildBriefInput(
    appUser.id,
    projectId,
    toTargets([section], project.template, sections),
    section.id,
  );

  if (!prepared) {
    return { message: "That project could not be found." };
  }

  try {
    const metered = await runMetered(
      {
        userId: appUser.id,
        timeZone: appUser.timeZone,
        feature: UsageFeature.RESEARCH_WRITING,
        // Sized from the prompt this run will send, pack included (#101).
        estimate: estimatePromptGeneration(outlineRequestSize(prepared.input)),
      },
      async () =>
        runSingleBrief(
          prepared.input,
          (await readPreferences(appUser.id)).preferredProvider,
          prepared.degraded,
        ),
    );

    // An explicit regeneration of one brief replaces it, edit or not: the
    // student pressed the button on that section, which is the consent the
    // whole-outline path cannot assume.
    await saveBriefs(
      appUser.id,
      [...metered.value.briefs.entries()].map(([id, brief]) => ({
        sectionId: id,
        brief: brief as unknown as Prisma.InputJsonValue,
      })),
      { preserveEdited: false },
    );

    revalidatePath(`/research/${projectId}`);

    return { saved: true };
  } catch (error) {
    return {
      message: getErrorMessage(
        error,
        "That brief could not be regenerated. It is untouched — try again in a moment.",
      ),
    };
  }
}

// --- Free operations -------------------------------------------------------

export async function addSectionAction(
  _prevState: OutlineFormState,
  formData: FormData,
): Promise<OutlineFormState> {
  const appUser = await requireOnboardedAppUser();
  const parsed = createSectionSchema.safeParse({
    projectId: formData.get("projectId"),
    title: formData.get("title"),
    wordTarget: formData.get("wordTarget") || null,
  });

  if (!parsed.success) {
    return {
      message:
        parsed.error.issues[0]?.message ?? "That section could not be added.",
    };
  }

  const [sections, project] = await Promise.all([
    listSections(appUser.id, parsed.data.projectId),
    readOwnedProject(appUser.id, parsed.data.projectId),
  ]);

  if (!project) {
    return { message: "That project could not be found." };
  }

  // Chapters: briefs are written one per chapter, so chapters are what bound
  // the outline call (piece 2a). Named rather than silent: a student at the
  // cap is told, not left with a button that does nothing.
  const existing = sections.filter(isChapter);

  if (existing.length >= MAX_SECTIONS_PER_PROJECT) {
    return {
      message: `An outline holds up to ${MAX_SECTIONS_PER_PROJECT} chapters. Delete one before adding another.`,
    };
  }

  // A section added by hand is a chapter with one "Chapter opening" part, so
  // there is somewhere to write straight away.
  const created = await createChapter(appUser.id, {
    projectId: parsed.data.projectId,
    // Derived, never typed: `slot` is a key, and a custom section must not
    // silently acquire a template slot's meaning by being named after it.
    //
    // The suffix is random rather than positional. A count is reused after any
    // deletion, and two sections sharing a slot collapse into one entry in
    // `validateBriefs`'s target map — which does not error, it just means one
    // section never receives a brief. See `deriveSlot`.
    slot: deriveSlot(parsed.data.title, randomUUID().slice(0, 8)),
    title: parsed.data.title,
    // #109: the dialog collects a title and nothing else, and this used to
    // read a `wordTarget` the form never sent — so the one section a student
    // created by hand was the one with an empty target box. Derived from what
    // the outline already has rather than asked for; see
    // `addedSectionWordTarget` for why that way round.
    wordTarget:
      parsed.data.wordTarget ??
      addedSectionWordTarget(
        existing.map((section) => section.wordTarget),
        defaultWordTarget(project.level, project.paperType),
      ),
  });

  if (!created) {
    return { message: "That project could not be found." };
  }

  revalidatePath(`/research/${parsed.data.projectId}`);

  // The opening, not the chapter: callers open what they get back for writing.
  return { saved: true, createdSectionId: created.opening.id };
}

/**
 * Add one part to a chapter: a template part from the chapter's Add-part menu
 * (Objectives, say), or a custom part with a title. Free.
 */
export async function addPartAction(
  _prevState: OutlineFormState,
  formData: FormData,
): Promise<OutlineFormState> {
  const appUser = await requireOnboardedAppUser();
  const parsed = addPartSchema.safeParse({
    projectId: formData.get("projectId"),
    chapterId: formData.get("chapterId"),
    slot: formData.get("slot") || undefined,
    title: formData.get("title") || undefined,
  });

  if (!parsed.success) {
    return {
      message: parsed.error.issues[0]?.message ?? "That part could not be added.",
    };
  }

  const { projectId, chapterId } = parsed.data;
  const [sections, project] = await Promise.all([
    listSections(appUser.id, projectId),
    readOwnedProject(appUser.id, projectId),
  ]);
  const chapter = sections.find((section) => section.id === chapterId && isChapter(section));

  if (!project || !chapter) {
    return { message: "That chapter could not be found." };
  }

  const parts = sections.filter((section) => section.parentId === chapter.id);

  if (parts.length >= MAX_PARTS_PER_CHAPTER) {
    return {
      message: `A chapter holds up to ${MAX_PARTS_PER_CHAPTER} parts. Delete one before adding another.`,
    };
  }

  let part: { slot: string; title: string; wordTarget: number | null };

  if ("slot" in parsed.data) {
    const slot = parsed.data.slot;
    const offered = menuParts(project.template, chapter.slot).find((entry) => entry.slot === slot);

    if (!offered) {
      return { message: "That part is not one this chapter offers." };
    }

    if (parts.some((existing) => existing.slot === offered.slot)) {
      return { message: `This chapter already has ${offered.title}.` };
    }

    part = {
      slot: offered.slot,
      title: offered.title,
      wordTarget: chapter.wordTarget ? sectionWordTarget(offered.wordShare, chapter.wordTarget) : null,
    };
  } else {
    // Derived, never typed, for the same reason as a hand-added section.
    part = {
      slot: deriveSlot(parsed.data.title, randomUUID().slice(0, 8)),
      title: parsed.data.title,
      wordTarget: null,
    };
  }

  const created = await createPart(appUser.id, { chapterId: chapter.id, ...part });

  if (!created) {
    return { message: "That chapter could not be found." };
  }

  revalidatePath(`/research/${projectId}`);

  return { saved: true, createdSectionId: created.id };
}

/**
 * "Add standard parts": the chapter's template parts it does not have yet.
 * Free — no AI call — so the button carries no cost line.
 */
export async function addStandardPartsAction(
  _prevState: OutlineFormState,
  formData: FormData,
): Promise<OutlineFormState> {
  const appUser = await requireOnboardedAppUser();
  const projectId = String(formData.get("projectId") ?? "").trim();
  const chapterId = String(formData.get("chapterId") ?? "").trim();

  if (!projectId || !chapterId) {
    return { message: "Chapter reference is missing." };
  }

  const sections = await listSections(appUser.id, projectId);
  const chapter = sections.find((section) => section.id === chapterId && isChapter(section));

  if (!chapter) {
    return { message: "That chapter could not be found." };
  }

  const result = await addStandardParts(appUser.id, chapter.id);

  if (!result) {
    return { message: "That chapter could not be found." };
  }

  if (result.created === 0) {
    return { message: "This chapter already has its standard parts." };
  }

  revalidatePath(`/research/${projectId}`);

  return { saved: true };
}

/** "Added 1 part." / "Added 3 parts." */
function addedNotice(count: number): string {
  return `Added ${count} ${count === 1 ? "part" : "parts"}.`;
}

async function refreshAction(
  formData: FormData,
  refresh: (userId: string, chapterId: string) => Promise<{ created: number } | null>,
): Promise<OutlineFormState> {
  const appUser = await requireOnboardedAppUser();
  const projectId = String(formData.get("projectId") ?? "").trim();
  const chapterId = String(formData.get("chapterId") ?? "").trim();

  if (!projectId || !chapterId) {
    return { message: "Chapter reference is missing." };
  }

  const sections = await listSections(appUser.id, projectId);
  const chapter = sections.find((section) => section.id === chapterId && isChapter(section));
  const result = chapter ? await refresh(appUser.id, chapter.id) : null;

  if (!result) {
    return { message: "That chapter could not be refreshed." };
  }

  if (result.created === 0) {
    return { notice: "Already up to date." };
  }

  revalidatePath(`/research/${projectId}`);

  return { saved: true, notice: addedNotice(result.created) };
}

/** "Refresh from Synthesis": free, adds parts only (piece 2b). */
export async function refreshThemePartsAction(
  _prevState: OutlineFormState,
  formData: FormData,
): Promise<OutlineFormState> {
  return refreshAction(formData, refreshThemeParts);
}

/** "Refresh from questions": free, adds parts only (piece 2b). */
export async function refreshFindingsPartsAction(
  _prevState: OutlineFormState,
  formData: FormData,
): Promise<OutlineFormState> {
  return refreshAction(formData, refreshFindingsParts);
}

export async function renameSectionAction(
  _prevState: OutlineFormState,
  formData: FormData,
): Promise<OutlineFormState> {
  const appUser = await requireOnboardedAppUser();
  const parsed = renameSectionSchema.safeParse({
    projectId: formData.get("projectId"),
    sectionId: formData.get("sectionId"),
    title: formData.get("title"),
  });

  if (!parsed.success) {
    return {
      message:
        parsed.error.issues[0]?.message ?? "That section could not be renamed.",
    };
  }

  if (!(await renameSection(appUser.id, parsed.data.sectionId, parsed.data.title))) {
    return { message: "That section could not be found." };
  }

  revalidatePath(`/research/${parsed.data.projectId}`);

  return { saved: true };
}

export async function deleteSectionAction(
  _prevState: OutlineFormState,
  formData: FormData,
): Promise<OutlineFormState> {
  const appUser = await requireOnboardedAppUser();
  const projectId = String(formData.get("projectId") ?? "").trim();
  const sectionId = String(formData.get("sectionId") ?? "").trim();

  if (!projectId || !sectionId) {
    return { message: "Section reference is missing." };
  }

  if (!(await deleteSection(appUser.id, sectionId))) {
    return { message: "That section could not be found." };
  }

  // Notes filed under it survive — `ResearchNote.sectionId` is SetNull — and
  // return to the project-level list. The confirmation dialog says so.
  revalidatePath(`/research/${projectId}`);

  return { saved: true };
}

/**
 * Reorder the outline.
 *
 * Takes the whole order rather than a swap, for the reason the source list
 * does: `order` is unique per project, so "these are the ids, in this order"
 * lets the server renumber in one batched transaction. The two-pass renumber
 * that makes that safe under a non-deferrable unique index lives in
 * `server/sections.ts`.
 */
export async function reorderSectionsAction(
  _prevState: OutlineFormState,
  formData: FormData,
): Promise<OutlineFormState> {
  const appUser = await requireOnboardedAppUser();
  const projectId = String(formData.get("projectId") ?? "").trim();
  const rawOrder = String(formData.get("orderedIds") ?? "");

  if (!projectId) {
    return { message: "Project reference is missing." };
  }

  const orderedIds = rawOrder.split(",").filter((id) => id.length > 0);

  // Refused when the order would split a chapter from its parts, or does not
  // name exactly this outline's rows (piece 2a).
  if (!(await reorderSections(appUser.id, projectId, orderedIds))) {
    return {
      message: "That order would separate a part from its chapter, so nothing moved.",
    };
  }

  revalidatePath(`/research/${projectId}`);

  return { saved: true };
}

/**
 * Assign a source to a section, or take it off.
 *
 * The cross-project rejection lives in `setSourceAssignment`, which compares
 * both rows rather than trusting either one's parent chain.
 */
export async function assignSourceAction(
  _prevState: OutlineFormState,
  formData: FormData,
): Promise<OutlineFormState> {
  const appUser = await requireOnboardedAppUser();
  const parsed = assignSourceSchema.safeParse({
    projectId: formData.get("projectId"),
    sectionId: formData.get("sectionId"),
    sourceId: formData.get("sourceId"),
    assigned: formData.get("assigned") === "on",
  });

  if (!parsed.success) {
    return { message: "That assignment could not be made." };
  }

  const outcome = await setSourceAssignment(appUser.id, {
    sectionId: parsed.data.sectionId,
    sourceId: parsed.data.sourceId,
    assigned: parsed.data.assigned,
  });

  if (!outcome.ok) {
    return { message: outcome.message };
  }

  revalidatePath(`/research/${parsed.data.projectId}`);

  return { saved: true };
}

/**
 * File a note under a section, or return it to the project-level list.
 *
 * Free — no provider, no meter. The cross-project rejection lives in
 * `setNoteAssignment`, which compares both rows rather than trusting either
 * one's parent chain.
 */
export async function assignNoteAction(
  _prevState: OutlineFormState,
  formData: FormData,
): Promise<OutlineFormState> {
  const appUser = await requireOnboardedAppUser();
  const parsed = assignNoteSchema.safeParse({
    projectId: formData.get("projectId"),
    noteId: formData.get("noteId"),
    sectionId: formData.get("sectionId") ?? "",
  });

  if (!parsed.success) {
    return { message: "That note could not be filed." };
  }

  const outcome = await setNoteAssignment(appUser.id, {
    noteId: parsed.data.noteId,
    sectionId: parsed.data.sectionId,
  });

  if (!outcome.ok) {
    return { message: outcome.message };
  }

  revalidatePath(`/research/${parsed.data.projectId}`);

  return { saved: true };
}

/**
 * A brief corrected by hand. Free — no provider, no meter.
 *
 * `purpose` and `avoid` are not accepted from the client and are re-read from
 * the stored brief, so an edit cannot turn the structural half of a brief into a
 * claim about the literature that never passed a citation check.
 */
export async function editBriefAction(
  _prevState: OutlineFormState,
  formData: FormData,
): Promise<OutlineFormState> {
  const appUser = await requireOnboardedAppUser();

  let points: unknown = [];

  try {
    points = JSON.parse(String(formData.get("literaturePoints") ?? "[]"));
  } catch {
    return { message: "That edit could not be read. Nothing was changed." };
  }

  const parsed = editBriefSchema.safeParse({
    projectId: formData.get("projectId"),
    sectionId: formData.get("sectionId"),
    argument: formData.get("argument") ?? "",
    literaturePoints: points,
  });

  if (!parsed.success) {
    return {
      message:
        parsed.error.issues[0]?.message ?? "That edit could not be saved.",
    };
  }

  const sections = await listSections(appUser.id, parsed.data.projectId);
  const section = sections.find((entry) => entry.id === parsed.data.sectionId);

  if (!section) {
    return { message: "That section could not be found." };
  }

  // Through the safe reader, not a cast: the column is Json, and a malformed row
  // must yield a typed default rather than throwing inside a form action.
  const existing = readSectionBrief(section.brief);

  const brief: SectionBrief = {
    // From the stored brief, never from the form.
    purpose: existing?.purpose ?? "",
    avoid: existing?.avoid ?? "",
    argument: parsed.data.argument,
    literaturePoints: parsed.data.literaturePoints.map((point) => ({
      text: point.text,
      sourceIds: point.sourceIds,
      // Set here rather than accepted: §4 puts this decision in code, and a
      // client that could send `kind: "finding"` could dress an unanchored
      // sentence as a cited one.
      kind: point.sourceIds.length > 0 ? "finding" : "interpretation",
    })),
    methodology: existing?.methodology ?? null,
    generic: existing?.generic ?? true,
    genericReason: existing ? existing.genericReason : "no-synthesis",
    // Preserved for `packSourceIds`' reason: an edit does not change what the
    // brief was generated from (#108).
    scope: existing?.scope ?? "project",
    // Preserved, not recomputed: it records the pack this brief was *generated*
    // against, and a hand edit does not change which sources those were. Losing
    // it here would leave every marker in the edited text unresolvable.
    packSourceIds: existing?.packSourceIds ?? [],
  };

  if (
    !(await updateBrief(
      appUser.id,
      parsed.data.sectionId,
      brief as unknown as Prisma.InputJsonValue,
    ))
  ) {
    return { message: "That section could not be found." };
  }

  revalidatePath(`/research/${parsed.data.projectId}`);

  return { saved: true };
}

export async function setWordTargetAction(
  _prevState: OutlineFormState,
  formData: FormData,
): Promise<OutlineFormState> {
  const appUser = await requireOnboardedAppUser();
  const parsed = wordTargetSchema.safeParse({
    projectId: formData.get("projectId"),
    sectionId: formData.get("sectionId"),
    wordTarget: formData.get("wordTarget") ?? "",
  });

  if (!parsed.success) {
    return { message: "That word target could not be saved." };
  }

  if (
    !(await setWordTarget(
      appUser.id,
      parsed.data.sectionId,
      parsed.data.wordTarget,
    ))
  ) {
    return { message: "That section could not be found." };
  }

  revalidatePath(`/research/${parsed.data.projectId}`);

  return { saved: true };
}
