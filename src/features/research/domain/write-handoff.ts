import { DraftAssistMode, ResearchTemplate } from "@prisma/client";
import { panelHrefKeepingChat } from "@/src/features/research/domain/panel-param";
import { TEMPLATE_PARTS } from "@/src/features/research/domain/template-parts";

/** A chapter has parentId null; a part has its chapter's id. `slot` is the template slot, when known. */
export type HandoffSection = { id: string; title: string; parentId?: string | null; slot?: string };
export type MissingPart = { slot: string; title: string; chapterSlot: string };
export type DraftRequest =
  | { kind: "none" }
  | { kind: "whole-paper" }
  | {
      kind: "section";
      section: HandoffSection | null;
      missingTitle?: string;
      /** Two or more parts match, or the target is a chapter: its parts. */
      candidates?: HandoffSection[];
      /** A template part this project doesn't have yet. */
      missingPart?: MissingPart;
    };

// Match a direct request at the start, including polite imperatives. Advice
// questions ("how do I…", "can you explain…") never reach the target checks.
const request = /^(?:please\s+|(?:could|can|would|will) you\s+(?:please\s+)?)?(?:write|draft|finish|complete|generate|compose|make|create)\s+(?:me\s+)?(?:(?:my|our|the|an?|this)\s+)?/i;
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
// What students call a template part, by part slot. A part's own title is
// matched too; "rrl" names a chapter, not a part.
const partAliases: Record<string, string> = {
  significance: "significance",
  "problem statement": "problem-statement",
  "statement of the problem": "problem-statement",
  scope: "scope-delimitations",
  "scope and delimitation": "scope-delimitations",
  "scope and delimitations": "scope-delimitations",
  background: "background",
  "background of the study": "background",
  "definition of terms": "definition-of-terms",
  "theoretical framework": "theoretical-framework",
  "conceptual framework": "conceptual-framework",
  objectives: "objectives",
  hypothesis: "hypotheses",
  hypotheses: "hypotheses",
};
const chapterAliases: Record<string, string> = { rrl: "rrl" };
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

function partsOf(chapter: HandoffSection, sections: readonly HandoffSection[]) {
  return sections.filter(({ parentId }) => parentId === chapter.id);
}

function chapterRequest(chapter: HandoffSection, sections: readonly HandoffSection[]): DraftRequest {
  const parts = partsOf(chapter, sections);
  return parts.length > 0 ? { kind: "section", section: null, candidates: parts } : { kind: "section", section: chapter };
}

function requestPrefix(message: string) {
  const text = message.trim().replace(/\s+/g, " ");
  return { text, prefix: request.exec(text) };
}

/**
 * Whether a message opens like a request to write something: the same prefix
 * `detectDraftRequest` starts from, and nothing more. A cheap check that lets
 * the chat skip reading the outline for every other message.
 */
export function looksLikeDraftRequest(message: string) {
  return requestPrefix(message).prefix !== null;
}

export function detectDraftRequest(
  message: string,
  sections: readonly HandoffSection[] = [],
  template?: ResearchTemplate,
): DraftRequest {
  const { text, prefix } = requestPrefix(message);
  if (!prefix) return { kind: "none" };
  const target = text.slice(prefix[0].length).toLowerCase();
  if (questionOrAdvice.test(target)) return { kind: "none" };

  const sectionTarget = target.replace(/^(?:whole|entire|full)\s+/, "");
  const matches = (name: string) => startsWithSection(target, name) || startsWithSection(sectionTarget, name);
  const named = (list: readonly HandoffSection[]) =>
    list
      .map((entry) => ({ entry, name: normalizeSectionTitle(entry.title) }))
      .filter(({ name }) => matches(name))
      .sort((a, b) => b.name.length - a.name.length);

  // 1. The project's own parts (chapters here are only those with parentId null).
  // Prefer the longest real title when one title is a prefix of another.
  const found = named(sections.filter(({ parentId }) => parentId !== null));
  if (found.length > 0) {
    const same = found.filter(({ name }) => name === found[0].name);
    return same.length > 1
      ? { kind: "section", section: null, candidates: same.map(({ entry }) => entry) }
      : { kind: "section", section: found[0].entry };
  }
  // 2. A chapter title: its parts.
  const chapter = named(sections.filter(({ parentId }) => parentId === null))[0];
  if (chapter) return chapterRequest(chapter.entry, sections);

  // 3. A template part, by its title or an alias: the project's part or a missing one.
  if (template) {
    const chapters = Object.entries(TEMPLATE_PARTS[template]);
    const slots = new Map<string, { slot: string; title: string; chapterSlot: string }>();
    for (const [chapterSlot, parts] of chapters) {
      for (const part of parts) {
        if (part.when !== "per-sub-question") slots.set(part.slot, { slot: part.slot, title: part.title, chapterSlot });
      }
    }
    const names = [
      ...[...slots.values()].map(({ slot, title }) => ({ name: normalizeSectionTitle(title), slot })),
      ...Object.entries(partAliases).map(([name, slot]) => ({ name, slot })),
    ]
      .filter(({ slot }) => slots.has(slot))
      .sort((a, b) => b.name.length - a.name.length);
    // The longest name decides: "significance of the study outline" is a planning request, not "significance".
    const longest = names.find(({ name }) => [target, sectionTarget].some((value) => value.startsWith(name) && /^(?:$|[\s.,!?])/.test(value.slice(name.length))));
    const hit = longest && matches(longest.name) ? longest : undefined;
    if (hit) {
      const existing = sections.filter(({ parentId }) => parentId).find(({ slot }) => slot === hit.slot);
      if (existing) return { kind: "section", section: existing };
      return { kind: "section", section: null, missingPart: slots.get(hit.slot)! };
    }
    const chapterHit = Object.entries(chapterAliases).find(([name]) => matches(name));
    const rrl = chapterHit && sections.find(({ parentId, slot }) => parentId === null && slot === chapterHit[1]);
    if (rrl) return chapterRequest(rrl, sections);
  }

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

/** The Draft panel on a part. From inside a chat, its id keeps that chat open. */
export function draftHandoffHref(
  projectId: string, sectionId: string, mode: DraftAssistMode = DraftAssistMode.COACH, chatSessionId: string | null = null,
) {
  return panelHrefKeepingChat(projectId, chatSessionId, "draft", { section: sectionId, mode }, "research-draft-section");
}
