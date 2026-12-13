import "server-only";

import { DocumentExtractionStatus } from "@prisma/client";
import type { AiDocumentContext } from "@/src/lib/ai/grounding/fallback";
import { RESEARCH_CHAT_CITATION_RULE } from "@/src/features/research/domain/chat-citations";
import { MIN_SYNTHESIS_SOURCES } from "@/src/features/research/domain/limits";
import {
  assembleSourcePack,
  renderPack,
} from "@/src/features/research/server/source-pack";

// The project chat's grounding: the whole source pack, as one context.
//
// Folded into a single synthetic `AiDocumentContext` rather than given its own
// chain — the same trick `collection-grounding.ts` uses for a collection quiz
// and `generateRemediationFlashcardsAction` before it. The study-partner chain
// already handles streaming, provider fallback, degraded-grounding reporting
// and the reformat pass; a second chain for research would be all of that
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
  /** Sources that could not take part, for the reply to be honest about. */
  excluded: Array<{ title: string; reason: string }>;
};

const CHAT_RULES = [
  "You are helping a student think about the papers they have collected for a literature review.",
  "You have their structured notes on each paper, numbered below — not the papers themselves.",
  "",
  "Rules:",
  RESEARCH_CHAT_CITATION_RULE,
  "- Keep answers short by default: a short paragraph or up to three brief bullets. Give the most useful points and say \"Ask me to expand\" instead of writing a full outline.",
  "- Answer only from the notes below. If they do not cover something, say so plainly.",
  "- Do not draft a whole paper or write submission-ready section text in chat. For direct drafting requests, offer guidance and direct the student to the Draft editor to choose one section.",
  "- If the student asks about a paper that is not in this list, say it is not in the project and offer to add it. Do NOT describe it from memory, and do not produce a citation for it.",
  "- You may reason across the sources — that is the point — but every claim about what a paper says must be traceable to its notes.",
];

/**
 * The context for one chat turn, or null when there is nothing to ground on.
 *
 * Null rather than an empty pack: a project chat with no readable sources
 * would be a general-purpose assistant wearing a research label, which is the
 * one thing `PROJECT` level exists to prevent.
 */
export async function buildResearchChatContext(
  userId: string,
  projectId: string,
  projectTitle: string,
): Promise<ResearchChatContext | null> {
  const pack = await assembleSourcePack(userId, projectId);

  if (pack.packed.length === 0) {
    return null;
  }

  const text = [
    ...CHAT_RULES,
    "",
    `The project: ${projectTitle}`,
    `The ${pack.packed.length} sources:`,
    renderPack(pack.packed, { numberFindings: true }),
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
    },
    sourceCount: pack.packed.length,
    sourceIds: pack.packed.map(({ id }) => id),
    findingIdsBySource: Object.fromEntries(pack.packed.map(({ id, findingIds }) => [id, findingIds ?? []])),
    excluded: pack.excluded.map((entry) => ({
      title: entry.title,
      reason: entry.reason,
    })),
  };
}

/** Whether the project has enough to be worth a synthesis, for the UI's copy. */
export function hasEnoughForSynthesis(sourceCount: number): boolean {
  return sourceCount >= MIN_SYNTHESIS_SOURCES;
}
