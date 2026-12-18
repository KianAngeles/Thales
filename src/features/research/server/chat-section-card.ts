import "server-only";

import {
  ChatSessionMode, ChatSessionSurface, ResearchSourceAccess, ResearchSourceState,
  type ResearchLevel, type ResearchPaperType,
} from "@prisma/client";
import {
  readResearchCard,
  SECTION_CARD_MAX_PICKED,
  type SectionCard,
} from "@/src/features/research/domain/chat-reply";
import type { CardSourceRow, LiveSectionCard, SourceReadState } from "@/src/features/research/domain/chat-section-card";
import type { MissingPart } from "@/src/features/research/domain/write-handoff";
import { sourceCardEstimate } from "@/src/features/research/server/source-card-cost";
import { exclusionReason, type MatrixSource } from "@/src/features/research/domain/matrix";
import {
  draftFormat,
  formatsFor,
  isPartFormat,
  readFormatOptions,
  resolveFormat,
} from "@/src/features/research/domain/part-formats";
import { paperPageUrl } from "@/src/features/research/domain/reference-fields";
import { readSourceCard } from "@/src/features/research/domain/source-card";
import { annotateResearchCards } from "@/src/features/research/server/chat-search";
import { describeSectionAssist } from "@/src/features/research/server/draft-assist";
import { readDraftSection } from "@/src/features/research/server/section-draft";
import { packFromSources } from "@/src/features/research/server/source-pack";
import { readPreferences } from "@/src/features/settings/server/read";
import { prisma } from "@/src/lib/db/client";

export type { LiveSectionCard };

const LAST_MESSAGES = 10;

/**
 * Whether a part a card points at can still be used: it exists for this
 * project and is a part, not a chapter (a chapter holds no writing). The one
 * rule behind `Part removed.` on the card and the refusal of a stale run.
 */
export function isUsablePart(
  section: { projectId: string; parentId: string | null } | null | undefined,
  projectId: string,
): section is { projectId: string; parentId: string } {
  return Boolean(section && section.projectId === projectId && section.parentId !== null);
}

const sourceSelect = {
  id: true, title: true, url: true, doi: true, authors: true, year: true, publication: true, access: true, state: true,
  sourceCard: true, cardPartialRead: true, position: true, cardEditedAt: true, relevance: true, exclusionReason: true,
  document: { select: { extractionStatus: true } },
} as const;

type SourceRow = {
  id: string; title: string; url: string | null; doi: string | null; authors: unknown; year: number | null; publication: string | null;
  access: MatrixSource["access"]; state: MatrixSource["state"]; sourceCard: unknown; cardPartialRead: boolean;
  position: number; cardEditedAt: Date | null; relevance: number | null; exclusionReason: string | null;
  document: { extractionStatus: string } | null;
};

// "read" is the editor's own pack rule (FULL_TEXT + state READ + a card), so the
// card cannot disagree with the server gate. "unmarked" is a row that marking
// Read would make count: full text and a card, not yet READ. A source the
// student excluded says so. A card without full text has no text to write
// from. With no card, extracted text is "unread": the batch's own rule for a
// source still needing a card (listSourcesNeedingCards), so "Read it" can
// always read it. Anything else (no document, extraction failed or never run)
// has no text. Nothing here is "reading": no reading runs between requests.
function readState(source: SourceRow): SourceReadState {
  if (exclusionReason(source as MatrixSource) === "") return "read";
  if (source.state === ResearchSourceState.EXCLUDED) return "excluded";
  if (readSourceCard(source.sourceCard)) {
    return source.access === ResearchSourceAccess.FULL_TEXT ? "unmarked" : "no-text";
  }
  return source.document?.extractionStatus === "READY" ? "unread" : "no-text";
}

type PartCandidate = { id: string; slot: string; title: string; parentId: string | null; parent: { slot: string } | null };

/**
 * The part a stored missing part now names, once the project has it: by slot,
 * in the template's chapter first, then in any chapter; else a part added by
 * the missing part's title (the template's chapter was gone, so it got a
 * derived slot). Null while the project still has none.
 */
export function pickMissingPart<T extends PartCandidate>(missing: MissingPart, sections: readonly T[]): T | null {
  const parts = sections.filter((section) => section.parentId !== null);
  const bySlot = parts.filter((section) => section.slot === missing.slot);
  return bySlot.find((section) => section.parent?.slot === missing.chapterSlot)
    ?? bySlot[0]
    ?? parts.find((section) => section.title === missing.title)
    ?? null;
}

/** The project's part for a stored missing part, if it has one now (one read). */
export async function findPartForMissing(userId: string, projectId: string, missing: MissingPart) {
  const sections = await prisma.researchSection.findMany({
    where: { userId, projectId, parentId: { not: null }, OR: [{ slot: missing.slot }, { title: missing.title }] },
    orderBy: [{ order: "asc" }, { id: "asc" }],
    select: { id: true, slot: true, title: true, parentId: true, parent: { select: { slot: true } } },
  });
  return pickMissingPart(missing, sections);
}

/** The part a card points at: its chosen part, else its missing part once it exists. */
export async function resolveCardSectionId(userId: string, projectId: string, card: SectionCard) {
  if (card.sectionId) return card.sectionId;
  return card.missingPart ? (await findPartForMissing(userId, projectId, card.missingPart))?.id ?? null : null;
}

/** A `Using` row: with its triage when not marked read ("Mark read"), or the paper's page when it has no full text. */
function sourceRow(source: SourceRow): CardSourceRow<SourceReadState> {
  const state = readState(source);
  if (state === "no-text") {
    const url = paperPageUrl(source.url, source.doi);
    return { id: source.id, title: source.title, state, ...(url ? { url } : {}) };
  }
  return state === "unmarked"
    ? { id: source.id, title: source.title, state, triage: { relevance: source.relevance, exclusionReason: source.exclusionReason ?? "" } }
    : { id: source.id, title: source.title, state };
}

/**
 * The papers the student just added from the newest papers card in the last
 * ten messages: rows whose live match is the same paper and whose source was
 * created after that card's message. Empty when there is no such card.
 */
export async function pickSourcesForSectionCard(
  userId: string,
  projectId: string,
  sessionId: string,
  now: Date,
): Promise<string[]> {
  const messages = await prisma.chatMessage.findMany({
    where: {
      sessionId,
      session: { id: sessionId, userId, researchProjectId: projectId, mode: ChatSessionMode.RESEARCH, surface: ChatSessionSurface.WORKSPACE, researchProject: { userId } },
    },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: LAST_MESSAGES,
    select: { id: true, content: true, createdAt: true },
  });
  for (const message of messages) {
    const card = readResearchCard(message.content);
    if (card?.kind !== "papers") continue;
    const [annotated] = await annotateResearchCards(userId, projectId, [card]);
    if (annotated?.kind !== "papers") return [];
    const candidateIds = [...new Set(annotated.results.flatMap((row) => (row.projectMatch?.kind === "same" ? [row.projectMatch.sourceId] : [])))];
    if (candidateIds.length === 0) return [];
    const sources = await prisma.researchSource.findMany({
      where: { userId, projectId, id: { in: candidateIds } },
      select: { id: true, createdAt: true },
    });
    return sources
      .filter((source) => source.createdAt > message.createdAt && source.createdAt <= now)
      .map((source) => source.id)
      .slice(0, SECTION_CARD_MAX_PICKED);
  }
  return [];
}

/**
 * Fill each section card's `live` view. Everything is read in one batch for
 * all the cards given (parts, their assigned sources, picked papers); only the
 * newest card with no outcome is priced. A card waiting on a missing part is
 * re-resolved here, so once the project has the part the card is that part.
 */
export async function annotateSectionCards(
  userId: string,
  projectId: string,
  cards: readonly (SectionCard | undefined)[],
): Promise<(LiveSectionCard | undefined)[]> {
  const sectionCards = cards.filter((card): card is SectionCard => card?.kind === "section");
  if (sectionCards.length === 0) return [...cards] as (LiveSectionCard | undefined)[];

  const sectionIds = [...new Set(sectionCards.flatMap((card) => [...(card.sectionId ? [card.sectionId] : []), ...card.candidateIds]))];
  // A missing part needs every chapter (its own may be gone), and any part
  // that now stands for it: by slot, or by title for one added by name.
  const missing = sectionCards.flatMap((card) => (card.sectionId === null && card.missingPart ? [card.missingPart] : []));
  const missingSlots = [...new Set(missing.map(({ slot }) => slot))];
  const missingTitles = [...new Set(missing.map(({ title }) => title))];
  const pickedIds = [...new Set(sectionCards.flatMap((card) => card.pickedSourceIds))];

  const [sections, pickedRows] = await Promise.all([
    prisma.researchSection.findMany({
      where: {
        userId, projectId,
        OR: [
          ...(sectionIds.length ? [{ id: { in: sectionIds } }] : []),
          ...(missing.length ? [
            { parentId: null },
            { parentId: { not: null }, slot: { in: missingSlots } },
            { parentId: { not: null }, title: { in: missingTitles } },
          ] : []),
        ],
      },
      // Chapters in outline order: a missing part's chapter list starts with the first.
      orderBy: [{ order: "asc" }, { id: "asc" }],
      select: {
        id: true, projectId: true, parentId: true, slot: true, title: true, format: true, formatOptions: true, assistMode: true,
        parent: { select: { title: true, slot: true } },
        sources: { orderBy: { position: "asc" }, select: sourceSelect },
      },
    }),
    pickedIds.length
      ? prisma.researchSource.findMany({ where: { userId, projectId, id: { in: pickedIds } }, orderBy: { position: "asc" }, select: sourceSelect })
      : Promise.resolve([]),
  ]);
  const sectionById = new Map(sections.map((section) => [section.id, section]));
  const pickedById = new Map((pickedRows as SourceRow[]).map((row) => [row.id, row]));
  const chapters = sections.filter((section) => section.parentId === null);

  // Each card's part: its own, or the part its missing part now names.
  const targets = new Map(sectionCards.map((card) => [card, card.sectionId
    ?? (card.missingPart ? pickMissingPart(card.missingPart, sections)?.id ?? null : null)]));

  // The newest card nobody has run is the only one priced, and only when its part is usable.
  const newestUnrun = [...sectionCards].reverse().find((card) => card.outcome === null);
  // Read once, only when some card needs it: the price, or a step naming the question.
  let projectRead: Promise<ProjectRow | null> | null = null;
  const readProject = () => (projectRead ??= Promise.resolve(prisma.researchProject.findFirst({
    where: { id: projectId, userId },
    select: { researchQuestion: true, field: true, level: true, paperType: true },
  })));
  const hasQuestion = async () => Boolean((await readProject())?.researchQuestion?.trim());

  return Promise.all(cards.map(async (card): Promise<LiveSectionCard | undefined> => {
    if (card?.kind !== "section") return card as undefined;
    const targetId = targets.get(card) ?? null;
    if (targetId === null) {
      const candidates = card.candidateIds.flatMap((id) => {
        const part = sectionById.get(id);
        return isUsablePart(part, projectId) ? [{ id, title: part!.title, chapterTitle: part!.parent?.title ?? "" }] : [];
      });
      if (candidates.length > 0) return { ...card, live: { state: "choose", candidates } };
      if (card.missingPart) {
        // No sections at all: the outline is what is missing, not the part.
        if (chapters.length === 0) return { ...card, live: { state: "no-outline", hasResearchQuestion: await hasQuestion() } };
        const chapter = chapters.find((section) => section.slot === card.missingPart!.chapterSlot);
        return {
          ...card,
          live: {
            state: "missing", chapterId: chapter?.id ?? null, chapterTitle: chapter?.title ?? null,
            chapters: chapters.map(({ id, title }) => ({ id, title })), hasResearchQuestion: await hasQuestion(),
          },
        };
      }
      return { ...card, live: { state: "removed" } };
    }
    const part = sectionById.get(targetId);
    if (!isUsablePart(part, projectId)) return { ...card, live: { state: "removed" } };
    const row = part as typeof sections[number];
    // A re-resolved missing part reads as a card pointed at it.
    const resolved = card.sectionId === targetId ? card : { ...card, sectionId: targetId, candidateIds: [], missingPart: null };

    const picked = card.pickedSourceIds.map((id) => {
      const source = pickedById.get(id);
      return { row: source ? sourceRow(source) : { id, title: "", state: "removed" as const }, source };
    });
    const pickedIdSet = new Set(card.pickedSourceIds);
    const assignedRows = (row.sources as SourceRow[]).filter((source) => !pickedIdSet.has(source.id));
    const assigned = assignedRows.map(sourceRow);

    const slot = row.slot;
    // The part's own saved format and groups; the card preselects its request's
    // format over them, and shows the saved groups if Per beneficiary is chosen.
    const ready: Extract<LiveSectionCard["live"], { state: "ready" }> = {
      state: "ready",
      part: {
        id: row.id, title: row.title, chapterTitle: row.parent?.title ?? "", slot,
        formats: formatsFor(slot).map((format) => ({ key: format.key, label: format.label, needsBeneficiaries: Boolean(format.needsBeneficiaries) })),
        format: resolveFormat(slot, row.format)?.key ?? null,
        beneficiaries: readFormatOptions(row.formatOptions).beneficiaries,
        assistMode: row.assistMode,
      },
      picked: picked.map(({ row: pickedRow }) => pickedRow),
      assigned,
      assist: null,
      readCredits: sourceCardEstimate().credits,
    };
    if (card === newestUnrun) {
      const readPicked = picked.flatMap(({ row: { state }, source }) => (state === "read" && source ? [source] : []));
      const pack = packFromSources([...assignedRows, ...readPicked] as never);
      // Priced in the format the card will run: its request's when this part
      // offers it, else the saved one.
      const runFormat = draftFormat(slot, isPartFormat(slot, card.format) ? card.format : row.format, row.formatOptions);
      ready.assist = await priceCard(userId, projectId, row.id, runFormat, pack, readProject);
    }
    return { ...resolved, live: ready };
  }));
}

type ProjectRow = { researchQuestion: string | null; field: string | null; level: ResearchLevel; paperType: ResearchPaperType };

async function priceCard(
  userId: string,
  projectId: string,
  sectionId: string,
  runFormat: ReturnType<typeof draftFormat>,
  pack: ReturnType<typeof packFromSources>,
  readProject: () => Promise<ProjectRow | null>,
) {
  const [section, project, preferences] = await Promise.all([
    readDraftSection(userId, projectId, sectionId),
    readProject(),
    readPreferences(userId),
  ]);
  if (!section || !project) return null;
  const sectionPack = { ...pack, assignedCount: pack.packed.length };
  return describeSectionAssist(project, { ...section, ...runFormat }, sectionPack, preferences.researchDraftMode);
}
