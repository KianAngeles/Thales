import "server-only";

import type { DraftAssistMode } from "@prisma/client";
import { ChatSessionMode, ChatSessionSurface } from "@prisma/client";
import type { OfferedMode, SectionAssist } from "@/src/features/research/domain/assist-mode";
import {
  readResearchCard,
  SECTION_CARD_MAX_PICKED,
  waitingForPapers,
  type SectionCard,
} from "@/src/features/research/domain/chat-reply";
import { exclusionReason, type MatrixSource } from "@/src/features/research/domain/matrix";
import { formatsFor, resolveFormat, readFormatOptions } from "@/src/features/research/domain/part-formats";
import { readSourceCard } from "@/src/features/research/domain/source-card";
import { annotateResearchCards } from "@/src/features/research/server/chat-search";
import { describeSectionAssist } from "@/src/features/research/server/draft-assist";
import { readDraftSection } from "@/src/features/research/server/section-draft";
import { packFromSources } from "@/src/features/research/server/source-pack";
import { readPreferences } from "@/src/features/settings/server/read";
import { prisma } from "@/src/lib/db/client";

export type LiveSectionCard = SectionCard & {
  live:
    | { state: "removed" }
    | { state: "choose"; candidates: { id: string; title: string; chapterTitle: string }[] }
    | { state: "missing"; chapterId: string | null; chapterTitle: string | null }
    | {
        state: "ready";
        part: {
          id: string; title: string; chapterTitle: string; slot: string;
          formats: { key: string; label: string; needsBeneficiaries: boolean }[];
          format: string | null; beneficiaries: string[]; assistMode: DraftAssistMode;
        };
        picked: { id: string; title: string; state: "read" | "reading" | "unmarked" | "no-text" | "removed" }[];
        /** read: the source counts toward Structure and Draft, the editor's own rule. */
        assigned: { id: string; title: string; read: boolean }[];
        /** Only on the newest card with no outcome; null on older cards. */
        assist: (SectionAssist & { waitingCount: number; waitingReason: string | null }) | null;
      };
};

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
  id: true, title: true, authors: true, year: true, publication: true, access: true, state: true,
  sourceCard: true, cardPartialRead: true, position: true, cardEditedAt: true,
  document: { select: { extractionStatus: true } },
} as const;

type SourceRow = {
  id: string; title: string; authors: unknown; year: number | null; publication: string | null;
  access: MatrixSource["access"]; state: MatrixSource["state"]; sourceCard: unknown; cardPartialRead: boolean;
  position: number; cardEditedAt: Date | null; document: { extractionStatus: string } | null;
};

// "read" is the editor's own pack rule (FULL_TEXT + state READ + a card), so the
// card cannot disagree with the server gate. A card the student has not marked
// read is "unmarked"; no card yet with text extracted or being extracted is
// still "reading" (the needsCard rule, plus PENDING); the rest has no text.
function readState(source: SourceRow): "read" | "reading" | "unmarked" | "no-text" {
  if (exclusionReason(source as MatrixSource) === "") return "read";
  if (readSourceCard(source.sourceCard)) return "unmarked";
  const extraction = source.document?.extractionStatus;
  return extraction === "READY" || extraction === "PENDING" ? "reading" : "no-text";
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
 * newest card with no outcome is priced.
 */
export async function annotateSectionCards(
  userId: string,
  projectId: string,
  cards: readonly (SectionCard | undefined)[],
): Promise<(LiveSectionCard | undefined)[]> {
  const sectionCards = cards.filter((card): card is SectionCard => card?.kind === "section");
  if (sectionCards.length === 0) return [...cards] as (LiveSectionCard | undefined)[];

  const sectionIds = [...new Set(sectionCards.flatMap((card) => [...(card.sectionId ? [card.sectionId] : []), ...card.candidateIds]))];
  const chapterSlots = [...new Set(sectionCards.flatMap((card) => (card.missingPart ? [card.missingPart.chapterSlot] : [])))];
  const pickedIds = [...new Set(sectionCards.flatMap((card) => card.pickedSourceIds))];

  const [sections, pickedRows] = await Promise.all([
    prisma.researchSection.findMany({
      where: {
        userId, projectId,
        OR: [...(sectionIds.length ? [{ id: { in: sectionIds } }] : []), ...(chapterSlots.length ? [{ parentId: null, slot: { in: chapterSlots } }] : [])],
      },
      select: {
        id: true, projectId: true, parentId: true, slot: true, title: true, format: true, formatOptions: true, assistMode: true,
        parent: { select: { title: true } },
        sources: { orderBy: { position: "asc" }, select: sourceSelect },
      },
    }),
    pickedIds.length
      ? prisma.researchSource.findMany({ where: { userId, projectId, id: { in: pickedIds } }, orderBy: { position: "asc" }, select: sourceSelect })
      : Promise.resolve([]),
  ]);
  const sectionById = new Map(sections.map((section) => [section.id, section]));
  const pickedById = new Map((pickedRows as SourceRow[]).map((row) => [row.id, row]));

  // The newest card nobody has run is the only one priced, and only when its part is usable.
  const newestUnrun = [...sectionCards].reverse().find((card) => card.outcome === null);

  return Promise.all(cards.map(async (card): Promise<LiveSectionCard | undefined> => {
    if (card?.kind !== "section") return card as undefined;
    if (card.sectionId === null) {
      const candidates = card.candidateIds.flatMap((id) => {
        const part = sectionById.get(id);
        return isUsablePart(part, projectId) ? [{ id, title: part!.title, chapterTitle: part!.parent?.title ?? "" }] : [];
      });
      if (candidates.length > 0) return { ...card, live: { state: "choose", candidates } };
      if (card.missingPart) {
        const chapter = sections.find((section) => section.parentId === null && section.slot === card.missingPart!.chapterSlot);
        return { ...card, live: { state: "missing", chapterId: chapter?.id ?? null, chapterTitle: chapter?.title ?? null } };
      }
      return { ...card, live: { state: "removed" } };
    }
    const part = sectionById.get(card.sectionId);
    if (!isUsablePart(part, projectId)) return { ...card, live: { state: "removed" } };
    const row = part as typeof sections[number];

    const picked = card.pickedSourceIds.map((id) => {
      const source = pickedById.get(id);
      return { id, title: source?.title ?? "", state: source ? readState(source) : ("removed" as const), source };
    });
    const pickedIdSet = new Set(card.pickedSourceIds);
    const assignedRows = (row.sources as SourceRow[]).filter((source) => !pickedIdSet.has(source.id));
    const assigned = assignedRows.map((source) => ({ id: source.id, title: source.title, read: readState(source) === "read" }));

    const slot = row.slot;
    const resolved = resolveFormat(slot, card.format ?? row.format);
    const ready: Extract<LiveSectionCard["live"], { state: "ready" }> = {
      state: "ready",
      part: {
        id: row.id, title: row.title, chapterTitle: row.parent?.title ?? "", slot,
        formats: formatsFor(slot).map((format) => ({ key: format.key, label: format.label, needsBeneficiaries: Boolean(format.needsBeneficiaries) })),
        format: resolved?.key ?? null,
        beneficiaries: resolved?.needsBeneficiaries ? readFormatOptions(row.formatOptions).beneficiaries : [],
        assistMode: row.assistMode,
      },
      picked: picked.map(({ id, title, state }) => ({ id, title, state })),
      assigned,
      assist: null,
    };
    if (card === newestUnrun) {
      const readPicked = picked.flatMap(({ state, source }) => (state === "read" && source ? [source] : []));
      const pack = packFromSources([...assignedRows, ...readPicked] as never);
      ready.assist = await priceCard(userId, projectId, row.id, pack, picked.filter(({ state }) => state === "reading").length);
    }
    return { ...card, live: ready };
  }));
}

async function priceCard(
  userId: string,
  projectId: string,
  sectionId: string,
  pack: ReturnType<typeof packFromSources>,
  waitingCount: number,
) {
  const [section, project, preferences] = await Promise.all([
    readDraftSection(userId, projectId, sectionId),
    prisma.researchProject.findFirst({
      where: { id: projectId, userId },
      select: { researchQuestion: true, field: true, level: true, paperType: true },
    }),
    readPreferences(userId),
  ]);
  if (!section || !project) return null;
  const sectionPack = { ...pack, assignedCount: pack.packed.length };
  const assist = describeSectionAssist(project, section, sectionPack, preferences.researchDraftMode);
  const waitingReason = waitingCount > 0 ? waitingForPapers(waitingCount) : null;
  // Papers still being read keep Structure and Draft off; Coach needs no source.
  const offered: OfferedMode[] = waitingCount > 0
    ? assist.offered.map((entry) => (entry.mode === "COACH" ? entry : { mode: entry.mode, available: false as const, reason: "no-sources" as const }))
    : assist.offered;
  return { ...assist, offered, waitingCount, waitingReason };
}

