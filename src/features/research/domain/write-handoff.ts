import { DraftAssistMode } from "@prisma/client";

export type HandoffSection = { id: string; title: string };
export type DraftRequest =
  | { kind: "none" }
  | { kind: "whole-paper" }
  | { kind: "section"; section: HandoffSection | null };

// Match a direct request at the start, including polite imperatives. Advice
// questions ("how do I…", "can you explain…") never reach the target checks.
const request = /^(?:please\s+|(?:could|can|would|will) you\s+(?:please\s+)?)?(?:write|draft|finish|complete|generate|compose)\s+(?:me\s+)?(?:(?:my|our|the|an?|this)\s+)?/i;
const wholePaper = /^(?:(?:whole|entire|full|complete)\s+)?(?:research paper|paper|essay|report|manuscript|thesis|dissertation|assignment)(?=$|[\s.,!?])/i;
const standardSection = /^(?:(?:whole|entire|full)\s+)?(?:introduction|abstract|background|literature review|review of related literature|methods?|methodology|results?|findings|discussion|conclusions?|recommendations?|chapter\s+(?:\d+|one|two|three|four|five)|section)(?=$|[\s.,!?])/i;
const questionOrAdvice = /^(?:how|why|what|when|where|whether|if|about|an? example|examples?|a guide|a plan|a summary)\b/i;
const planningSuffix = /^\s+(?:outline|title|summary|plan|template|examples?)\b/i;

export function detectDraftRequest(message: string, sections: readonly HandoffSection[] = []): DraftRequest {
  const text = message.trim().replace(/\s+/g, " ");
  const prefix = request.exec(text);
  if (!prefix) return { kind: "none" };
  const target = text.slice(prefix[0].length).toLowerCase();
  if (questionOrAdvice.test(target)) return { kind: "none" };

  // Prefer the longest real title when one title is a prefix of another.
  const match = sections
    .filter(({ title }) => {
      const normalized = title.trim().replace(/\s+/g, " ").toLowerCase().replace(/^(?:the|an?)\s+/, "");
      const suffix = target.slice(normalized.length);
      return normalized && target.startsWith(normalized) && /^(?:$|[\s.,!?])/.test(suffix) && !planningSuffix.test(suffix);
    })
    .sort((a, b) => b.title.length - a.title.length)[0];
  if (match) return { kind: "section", section: match };
  const section = standardSection.exec(target);
  if (section && !planningSuffix.test(target.slice(section[0].length))) return { kind: "section", section: null };
  if (/^(?:paper|essay|report|thesis)(?:\s+|['’]s\s+)(?:section|chapter)\b/i.test(target)) return { kind: "section", section: null };
  const paper = wholePaper.exec(target);
  if (paper && !planningSuffix.test(target.slice(paper[0].length))) {
    return { kind: "whole-paper" };
  }
  return { kind: "none" };
}

export const WRITE_HANDOFF_INTENT = "write-handoff";
export const WRITE_HANDOFF_REPLY = "Drafting happens one section at a time in the editor. Choose a section below to get started.";

export function draftHandoffHref(projectId: string, sectionId: string, mode: DraftAssistMode = DraftAssistMode.COACH) {
  const query = new URLSearchParams({ tab: "draft", section: sectionId, mode });
  return "/research/" + encodeURIComponent(projectId) + "?" + query + "#research-draft-section";
}
