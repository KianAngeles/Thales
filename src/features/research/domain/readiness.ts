import type { ResearchSourceState } from "@prisma/client";
import { readSectionBrief } from "./outline";
import { readSubQuestions } from "./project-fields";
import {
  classifySectionCitations,
  countSectionWords,
  segmentSectionText,
} from "./section-text";
import { MIN_TOPIC_TERM_LENGTH, TOPIC_STOP_WORDS } from "./topic-terms";

type ReadinessSection = {
  id: string;
  title: string;
  brief: unknown;
  wordTarget: number | null;
  sourceIds: readonly string[];
  /** Saved student text, the same column the Draft editor counts. */
  studentContent: string;
};

type ReadinessSource = {
  id: string;
  state: ResearchSourceState;
};

type ReadinessInput = {
  researchQuestion: string | null;
  /** The saved, potentially old or malformed, project JSON. */
  subQuestions: unknown;
  sections: readonly ReadinessSection[];
  sources: readonly ReadinessSource[];
};

type ReadinessSectionResult = {
  sectionId: string;
  title: string;
  wordCount: number;
  wordTarget: number | null;
  hasBrief: boolean;
  /** Word overlap with the brief's argument or purpose, where comparable. */
  briefTerms: "terms-found" | "no-matching-terms" | "not-checked";
  assignedSourceIds: string[];
  citedSourceIds: string[];
  unresolvedCitations: string[];
};

export type ReadinessReport = {
  mode: "structure-only" | "student-draft";
  missingResearchQuestion: boolean;
  sections: ReadinessSectionResult[];
  unassignedSourceIds: string[];
  /** Null until there is student prose. Assignment alone never counts as citation. */
  uncitedSourceIds: string[] | null;
  subQuestions: Array<{
    question: string;
    /** Null when there is no student prose or no usable question term. */
    sectionIdsWithMatchingTerms: string[] | null;
  }>;
};

function topicTerms(text: string): Set<string> {
  const words = text.normalize("NFC").toLowerCase().match(/[\p{L}\p{M}\p{N}]+/gu) ?? [];
  return new Set(words.filter((word) =>
    word.length >= MIN_TOPIC_TERM_LENGTH && /\p{L}/u.test(word) && !TOPIC_STOP_WORDS.has(word),
  ));
}

function proseTerms(text: string, projectSourceIds: ReadonlySet<string>): Set<string> {
  const prose = segmentSectionText(text, projectSourceIds)
    .map((segment) => segment.kind === "text" ? segment.text : " ")
    .join("");
  return topicTerms(prose);
}

function hasTermOverlap(left: ReadonlySet<string>, right: ReadonlySet<string>): boolean {
  for (const term of left) {
    if (right.has(term)) return true;
  }
  return false;
}

function checkSection(section: ReadinessSection, projectSourceIds: ReadonlySet<string>) {
  const brief = readSectionBrief(section.brief);
  const wordCount = countSectionWords(section.studentContent);
  const terms = wordCount > 0
    ? proseTerms(section.studentContent, projectSourceIds)
    : new Set<string>();
  const briefTerms = brief
    ? proseTerms(brief.argument || brief.purpose, projectSourceIds)
    : new Set<string>();
  const citations = classifySectionCitations(section.studentContent, projectSourceIds);
  const result: ReadinessSectionResult = {
    sectionId: section.id,
    title: section.title,
    wordCount,
    wordTarget: section.wordTarget,
    hasBrief: brief !== null,
    briefTerms: wordCount === 0 || briefTerms.size === 0 ? "not-checked"
      : hasTermOverlap(briefTerms, terms) ? "terms-found" : "no-matching-terms",
    assignedSourceIds: [...new Set(section.sourceIds.filter((id) => projectSourceIds.has(id)))],
    citedSourceIds: citations.resolved,
    unresolvedCitations: citations.unresolved,
  };
  return { result, terms };
}

/**
 * Inspect saved project data without scoring the paper or making an AI call.
 * Term overlap is a prompt for review. Whether a section fulfils its brief or
 * the methodology answers the question needs a qualitative check.
 */
export function buildReadinessReport(input: ReadinessInput): ReadinessReport {
  const projectSourceIds = new Set(input.sources.map(({ id }) => id));
  const candidates = input.sources.filter(({ state }) => state !== "EXCLUDED");
  const checks = input.sections.map((section) => checkSection(section, projectSourceIds));
  const sections = checks.map(({ result }) => result);
  const written = checks.filter(({ result }) => result.wordCount > 0);
  const assigned = new Set(sections.flatMap((section) => section.assignedSourceIds));
  const cited = new Set(written.flatMap(({ result }) => result.citedSourceIds));
  const researchQuestion = input.researchQuestion?.trim() ?? "";
  const mainTerms = topicTerms(researchQuestion);

  return {
    mode: written.length ? "student-draft" : "structure-only",
    missingResearchQuestion: !researchQuestion,
    sections,
    unassignedSourceIds: candidates.filter(({ id }) => !assigned.has(id)).map(({ id }) => id),
    uncitedSourceIds: written.length
      ? candidates.filter(({ id }) => !cited.has(id)).map(({ id }) => id)
      : null,
    subQuestions: readSubQuestions(input.subQuestions).map(({ question }) => {
      const terms = topicTerms(question);
      // A term from the main question can occur throughout the paper without
      // saying anything about this particular sub-question.
      for (const term of mainTerms) terms.delete(term);
      return {
        question,
        sectionIdsWithMatchingTerms: !written.length || terms.size === 0 ? null
          : written.filter((section) => hasTermOverlap(terms, section.terms))
            .map(({ result }) => result.sectionId),
      };
    }),
  };
}
