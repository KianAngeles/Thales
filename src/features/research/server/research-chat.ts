import "server-only";

import { STUDY_MATERIAL_RULE } from "@/src/lib/ai/prompt/study-material";
import { DocumentExtractionStatus } from "@prisma/client";
import type { AiDocumentContext } from "@/src/lib/ai/grounding/fallback";
import { RESEARCH_CHAT_CITATION_RULE } from "@/src/features/research/domain/chat-citations";
import { MIN_SYNTHESIS_SOURCES } from "@/src/features/research/domain/limits";
import {
  chatSourceCite,
  chatSourceLabel,
} from "@/src/features/research/domain/chat-source-labels";
import {
  rankChatSources,
  selectChatSources,
  type ChatSourceSelection,
  type SelectableSource,
} from "@/src/features/research/domain/chat-source-selection";
import { readSourceCard } from "@/src/features/research/domain/source-card";
import { formatAuthorList, readAuthors } from "@/src/features/research/domain/source-fields";
import {
  loadProjectSourceRows,
  packFromSources,
  renderPack,
  restrictPack,
  type SourcePackResult,
} from "@/src/features/research/server/source-pack";

// The project chat's grounding: the whole source pack, as one context.
//
// Folded into a single synthetic `AiDocumentContext` rather than given its own
// chain — the same trick `collection-grounding.ts` uses for a collection quiz
// and `generateRemediationFlashcardsAction` before it. The study-partner chain
// already handles streaming, provider fallback and degraded-grounding reporting;
// a second chain for research would be all of that
// again, drifting.
//
// Grounding is `PROJECT` level forced to `strict`, whatever the student's
// preference. §3's rule for cached-and-reused output does not quite cover a
// chat reply, but §5's last row does: asked for a citation the project does
// not contain, the assistant must say so and offer to add a source rather than
// produce one. An "open" grounding preference would licence exactly the
// opposite.

export type ResearchChatContext = {
  document: AiDocumentContext;
  sourceCount: number;
  sourceIds: string[];
  /** Finding ids per source id, by the number the chat was told to cite. */
  findingIdsBySource: Record<string, string[]>;
  /** Papers whose notes the project could send: the all-papers pack's size. */
  availableCount: number;
  /** Which papers were chosen, and why. */
  selection: ChatSourceSelection;
  /** Readable papers whose notes were not sent, in project order. `cite` is the history form. */
  notSent: Array<{ id: string; label: string; cite: string }>;
  /** Sources that could not take part, for the reply to be honest about. */
  excluded: Array<{ title: string; reason: string }>;
  /**
   * This turn with fewer papers, for when no provider can take them all:
   * largest first, the least useful paper gone each time. Whole papers only,
   * and never without one the question names.
   */
  smaller?: () => ResearchChatContext[];
};

const CHAT_RULES = [
  "You are helping a student think about the papers they have collected for a literature review.",
  "You have their structured notes on each paper, numbered below — not the papers themselves.",
  STUDY_MATERIAL_RULE,
  "",
  "Rules:",
  RESEARCH_CHAT_CITATION_RULE,
  "- Keep answers short by default: a short paragraph or up to three brief bullets. Give the most useful points and say \"Ask me to expand\" instead of writing a full outline.",
  "- Answer only from the notes below. If they do not cover something, say so plainly.",
  "- Do not draft a whole paper or write submission-ready section text in chat. For direct drafting requests, offer guidance and direct the student to the Draft editor to choose one section.",
  "- A paper in neither list is not in this project: say so and offer to add it. A paper in the 'Also in this project' list is in the project but its notes weren't included: say so and suggest Ask again using all. Never describe a paper from memory or cite one that isn't in the notes.",
  "- You may reason across the sources — that is the point — but every claim about what a paper says must be traceable to its notes.",
];

/** Header of the list of papers whose notes were left out of this turn. */
export const NOT_SENT_HEADER = "Also in this project (notes not included for this question):";

/**
 * How many papers a chat turn could send: the all-papers pack's size. The one
 * definition `availableCount` and the page's "N of M" share.
 */
export async function countChatSources(userId: string, projectId: string): Promise<number> {
  return packFromSources(await loadProjectSourceRows(userId, projectId)).packed.length;
}

/**
 * The context for one chat turn, or null when there is nothing to ground on.
 *
 * Null rather than an empty pack: a project chat with no readable sources
 * would be a general-purpose assistant wearing a research label, which is the
 * one thing `PROJECT` level exists to prevent.
 *
 * One query per turn. The all-papers pack is built once; the chosen papers are
 * cut out of it, so each card is exactly what it would be with every paper
 * sent. `reuseSourceIds` (a Continue) skips selection and takes those papers
 * that are still readable, or all when none is. With `all`, or no question to select on, every paper is sent and the
 * selection says `whole-project`. Callers passing no options get all papers.
 * Logging is the route's, not this function's: the quote route calls it too.
 */
export async function buildResearchChatContext(
  userId: string,
  projectId: string,
  projectTitle: string,
  options: { question?: string; recentCitedIds?: string[]; all?: boolean; reuseSourceIds?: string[] } = {},
): Promise<ResearchChatContext | null> {
  const rows = await loadProjectSourceRows(userId, projectId);
  const full = packFromSources(rows);

  if (full.packed.length === 0) {
    return null;
  }

  const rowById = new Map(rows.map((row) => [row.id, row]));
  const labelled = (id: string) => {
    const row = rowById.get(id);

    return {
      title: row?.title ?? "",
      firstAuthorFamily: readAuthors(row?.authors)[0]?.family ?? null,
      year: row?.year ?? null,
    };
  };

  const selectable = () => full.packed.map(({ id }): SelectableSource => {
    const card = readSourceCard(rowById.get(id)?.sourceCard);

    return {
      ...labelled(id),
      id,
      objective: card?.objective ?? "",
      findings: card?.findings.map((finding) => finding.claim) ?? [],
      relevance: card?.relevanceToQuestion ?? "",
    };
  });

  let selection: ChatSourceSelection;

  const readable = new Set(full.packed.map(({ id }) => id));
  const reused = (options.reuseSourceIds ?? []).filter((id) => readable.has(id));

  if (options.all || !options.question || (options.reuseSourceIds && reused.length === 0)) {
    selection = { ids: full.packed.map(({ id }) => id), mode: "all", reason: "whole-project" };
  } else if (options.reuseSourceIds) {
    selection = reused.length < full.packed.length
      ? { ids: reused, mode: "subset", reason: "subset" }
      : { ids: full.packed.map(({ id }) => id), mode: "all", reason: "whole-project" };
  } else {
    selection = selectChatSources({
      question: options.question,
      recentCitedIds: options.recentCitedIds ?? [],
      sources: selectable(),
    });
  }

  const compose = (pack: SourcePackResult, selection: ChatSourceSelection): ResearchChatContext => {
    const chosen = new Set(pack.sourceIds);
    const notSent = full.packed
      .filter(({ id }) => !chosen.has(id))
      .map(({ id }) => ({
        id,
        label: chatSourceLabel(labelled(id)),
        cite: chatSourceCite(labelled(id)),
      }));

    // The model must be able to see a named author on the card itself; the
    // "Also in this project" list shows authors, so without this a sent paper
    // looks absent when asked about by author. Outside the card budget.
    const authorLines = new Map<string, string>();

    for (const { id } of pack.packed) {
      const names = formatAuthorList(readAuthors(rowById.get(id)?.authors));

      if (names) {
        authorLines.set(id, `Authors: ${names}`);
      }
    }

    const text = [
      ...CHAT_RULES,
      "",
      `The project: ${projectTitle}`,
      `The ${pack.packed.length} sources:`,
      renderPack(pack.packed, { numberFindings: true, headerLines: authorLines }),
      ...(selection.mode === "subset" && notSent.length > 0
        ? ["", NOT_SENT_HEADER, ...notSent.map((entry) => entry.label)]
        : []),
    ].join("\n");

    return {
      // `extractedText` rather than a file: there is no PDF here, and every
      // provider in the chain can read this. `hasPdfSource: false` keeps the
      // degraded-grounding badge off a reply that is not degraded — it read
      // exactly what it was meant to.
      document: {
        title: `${projectTitle} — sources`,
        notes: "",
        hasPdfSource: false,
        extractionStatus: DocumentExtractionStatus.READY,
        extractedText: text,
        hasOwnRules: true,
      },
      sourceCount: pack.packed.length,
      sourceIds: pack.sourceIds,
      findingIdsBySource: Object.fromEntries(pack.packed.map(({ id, findingIds }) => [id, findingIds ?? []])),
      availableCount: full.packed.length,
      selection,
      notSent,
      excluded: full.excluded.map((entry) => ({
        title: entry.title,
        reason: entry.reason,
      })),
    };
  };

  const pack = selection.mode === "all" ? full : restrictPack(full, selection.ids);

  return {
    ...compose(pack, selection),
    smaller: () => {
      const { named, others } = rankChatSources({ question: options.question ?? "", sources: selectable() });
      const ranked = [...named, ...others].filter((id) => pack.sourceIds.includes(id));
      const fewest = Math.max(1, named.filter((id) => pack.sourceIds.includes(id)).length);

      return Array.from({ length: Math.max(0, ranked.length - fewest) }, (_, dropped) => {
        const kept = new Set(ranked.slice(0, ranked.length - 1 - dropped));

        // Packed afresh from the rows, so a card the whole project's budget
        // had shortened is whole here. In project order, like the full pack.
        return compose(packFromSources(rows.filter((row) => kept.has(row.id))), {
          ids: [...kept],
          mode: "subset",
          reason: "request-size",
        });
      });
    },
  };
}

/** Whether the project has enough to be worth a synthesis, for the UI's copy. */
export function hasEnoughForSynthesis(sourceCount: number): boolean {
  return sourceCount >= MIN_SYNTHESIS_SOURCES;
}
