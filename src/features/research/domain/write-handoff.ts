import { DraftAssistMode } from "@prisma/client";

export type HandoffSection = { id: string; title: string };
export type DraftRequest =
  | { kind: "none" }
  | { kind: "whole-paper" }
  | { kind: "section"; section: HandoffSection | null; missingTitle?: string };

// Match a direct request at the start, including polite imperatives. Advice
// questions ("how do I…", "can you explain…") never reach the target checks.
const request = /^(?:please\s+|(?:could|can|would|will) you\s+(?:please\s+)?)?(?:write|draft|finish|complete|generate|compose)\s+(?:me\s+)?(?:(?:my|our|the|an?|this)\s+)?/i;
const wholePaper = /^(?:(?:whole|entire|full|complete)\s+)?(?:research paper|paper|essay|report|manuscript|thesis|dissertation|assignment)(?=$|[\s.,!?])/i;
const standardSectionTitles = {
  introduction: "Introduction",
  abstract: "Abstract",
  background: "Background",
  "literature review": "Literature Review",
  "review of related literature": "Review of Related Literature",
  method: "Methods",
  methods: "Methods",
  methodology: "Methodology",
  result: "Results",
  results: "Results",
  findings: "Findings",
  discussion: "Discussion",
  conclusion: "Conclusion",
  conclusions: "Conclusion",
  recommendation: "Recommendations",
  recommendations: "Recommendations",
  limitations: "Limitations",
  appendix: "Appendix",
};
const genericSection = /^(?:chapter\s+(?:\d+|one|two|three|four|five)|section)(?=$|[\s.,!?])/i;
const questionOrAdvice = /^(?:how|why|what|when|where|whether|if|about|an? example|examples?|a guide|a plan|a summary)\b/i;
const planningSuffix = /^\s+(?:section\s+)?(?:outline|title|summary|plan|template|examples?)\b/i;

function normalizeSectionTitle(title: string) {
  return title.trim().replace(/\s+/g, " ").toLowerCase().replace(/^(?:the|an?)\s+/, "");
}

function startsWithSection(target: string, name: string) {
  const suffix = target.slice(name.length);
  return name && target.startsWith(name) && /^(?:$|[\s.,!?])/.test(suffix) && !planningSuffix.test(suffix);
}

export function detectDraftRequest(message: string, sections: readonly HandoffSection[] = []): DraftRequest {
  const text = message.trim().replace(/\s+/g, " ");
  const prefix = request.exec(text);
  if (!prefix) return { kind: "none" };
  const target = text.slice(prefix[0].length).toLowerCase();
  if (questionOrAdvice.test(target)) return { kind: "none" };

  const sectionTarget = target.replace(/^(?:whole|entire|full)\s+/, "");
  // Prefer the longest real title when one title is a prefix of another.
  const match = sections
    .filter(({ title }) => {
      const name = normalizeSectionTitle(title);
      return startsWithSection(target, name) || startsWithSection(sectionTarget, name);
    })
    .sort((a, b) => b.title.length - a.title.length)[0];
  if (match) return { kind: "section", section: match };
  const standard = Object.entries(standardSectionTitles).find(([name]) => startsWithSection(sectionTarget, name));
  if (standard) {
    const [, title] = standard;
    const aliases = Object.entries(standardSectionTitles)
      .filter(([, candidate]) => candidate === title)
      .map(([name]) => name);
    const section = sections.find((entry) => aliases.includes(normalizeSectionTitle(entry.title)));
    return section ? { kind: "section", section } : { kind: "section", section: null, missingTitle: title };
  }
  const section = genericSection.exec(sectionTarget);
  if (section && !planningSuffix.test(sectionTarget.slice(section[0].length))) return { kind: "section", section: null };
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
