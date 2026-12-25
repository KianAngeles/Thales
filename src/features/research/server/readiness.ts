import "server-only";

import { STUDY_MATERIAL_RULE } from "@/src/lib/ai/prompt/study-material";
import { createHash } from "node:crypto";
import { ResearchArtifactKind } from "@prisma/client";
import { z } from "zod";
import { buildReadinessReport } from "@/src/features/research/domain/readiness";
import {
  DEFENSE_GROUPS, MAX_DEFENSE_QUESTIONS, MIN_DEFENSE_QUESTIONS, REVIEW_FINDING_KINDS,
  savedDefenseSchema, savedReadinessSchema,
  type DefenseQuestion, type ReviewFinding,
} from "@/src/features/research/domain/review";
import { buildSynthesisDigest, readSectionBrief } from "@/src/features/research/domain/outline";
import { readGapAnalysis, readThemeMap } from "@/src/features/research/domain/synthesis";
import { readSubQuestions } from "@/src/features/research/domain/project-fields";
import { outlineTitleLabels, segmentSectionText } from "@/src/features/research/domain/section-text";
import { attemptsForTurn } from "@/src/lib/ai/turn-attempts";
import type { PreferredProvider } from "@/src/features/settings/domain/defaults";
import { estimatePromptGeneration } from "@/src/features/usage/domain/estimates";
import { isAnyChatProviderConfigured } from "@/src/features/study-partner/server/chain";
import { logValidation, validateSectionProse } from "./citation-validation";
import { buildAttempts, runWithRetry } from "./generation-chain";
import { packFromSources, renderPack, type SourcePackResult } from "./source-pack";
import type { ResearchArtifactRow } from "./artifacts";
import type { DraftTabSection } from "./section-draft";
import type { OutlineSection } from "./sections";
import type { listSources } from "./sources";
import { AI_UNREACHABLE } from "@/src/lib/ai/provider-errors";

const MAX_OUTPUT_TOKENS = 4096;
const MAX_DRAFT_EXCERPT = 1200;
const MAX_FINDINGS = 12;
const MAX_FINDING_CHARS = 480;
const MAX_QUESTION_CHARS = 340;

type ReviewProject = {
  title: string;
  researchQuestion: string | null;
  subQuestions: unknown;
  field: string | null;
};

type ReviewInput = {
  sections: Array<{
    id: string;
    title: string;
    slot: string;
    argument: string;
    purpose: string;
    words: number;
    target: number | null;
    excerpt: string;
  }>;
  project: {
    title: string;
    researchQuestion: string;
    field: string | null;
    subQuestions: string[];
  };
  synthesisDigest: string;
  excerptedSections: number;
  sourcePack: SourcePackResult;
};

function excerpt(text: string, limit: number): string {
  if (text.length <= limit) return text;
  const part = Math.floor(limit / 3);
  const middle = Math.floor((text.length - part) / 2);
  return [text.slice(0, part), text.slice(middle, middle + part), text.slice(-part)]
    .join("\n[… excerpt gap …]\n");
}

function promptProse(text: string, pack: SourcePackResult) {
  const index = new Map(pack.packed.map((source) => [source.id, source.index]));
  return segmentSectionText(text, pack.pack.allowed).map((segment) =>
    segment.kind === "text" ? segment.text :
      segment.kind === "citation" ? "[S" + index.get(segment.sourceId) + "]" : " [citation outside this review] ",
  ).join("");
}

function savedReview(artifacts: readonly ResearchArtifactRow[], revision: string) {
  const readiness = artifacts.find((item) => item.kind === ResearchArtifactKind.READINESS_REPORT);
  const defense = artifacts.find((item) => item.kind === ResearchArtifactKind.DEFENSE_QUESTIONS);
  const parsedReadiness = savedReadinessSchema.safeParse(readiness?.content);
  const parsedDefense = savedDefenseSchema.safeParse(defense?.content);
  if (!readiness || !defense || !parsedReadiness.success || !parsedDefense.success ||
    parsedReadiness.data.revision !== parsedDefense.data.revision) return null;
  return {
    findings: parsedReadiness.data.findings,
    questions: parsedDefense.data.questions,
    excerptedSections: parsedReadiness.data.excerptedSections,
    outdated: parsedReadiness.data.revision !== revision,
    provider: readiness.provider,
    model: readiness.model,
    date: readiness.updatedAt,
    sourceCount: readiness.sourceIds.length,
    degraded: readiness.degradedGrounding,
  };
}

export function prepareProjectReview(
  project: ReviewProject,
  outline: readonly OutlineSection[],
  drafts: readonly DraftTabSection[],
  sources: Awaited<ReturnType<typeof listSources>>,
  artifacts: readonly ResearchArtifactRow[],
) {
  const outlineById = new Map(outline.map((section) => [section.id, section]));
  // Parts only: a chapter holds no writing. Each is named with its chapter and
  // judged against the chapter's brief unless it has its own (piece 2a).
  const labels = outlineTitleLabels(drafts);
  const sections = drafts.filter((draft) => draft.parentId !== null).map((draft) => ({
    id: draft.id,
    title: labels.get(draft.id) ?? draft.title,
    wordTarget: draft.wordTarget,
    studentContent: draft.studentContent,
    brief: outlineById.get(draft.id)?.brief
      ?? (draft.parentId ? outlineById.get(draft.parentId)?.brief : null)
      ?? null,
    slot: outlineById.get(draft.id)?.slot ?? "",
    sourceIds: [...(outlineById.get(draft.id)?.sourceIds ?? [])].sort(),
  }));
  const report = buildReadinessReport({
    researchQuestion: project.researchQuestion,
    subQuestions: project.subQuestions,
    sections,
    sources,
  });

  const sourcePack = packFromSources(sources);
  const scope = new Map(sourcePack.packed.map((source) => [source.id, source.index]));
  const synthesisDigest = buildSynthesisDigest(
    readThemeMap(artifacts.find((item) => item.kind === ResearchArtifactKind.THEME_MAP)?.content),
    readGapAnalysis(artifacts.find((item) => item.kind === ResearchArtifactKind.GAP_ANALYSIS)?.content),
    scope,
    { requireEverySource: true },
  ).slice(0, 1600);
  const revision = createHash("sha256").update(JSON.stringify([
    project.title, project.field, project.researchQuestion, project.subQuestions,
    sections, sources.map((source) => [source.id, source.updatedAt]), synthesisDigest,
  ])).digest("hex");
  const blocked = report.missingResearchQuestion ? "Save a research question before running the AI review."
    : report.mode === "structure-only" ? "Save student writing in a section to unlock the AI review."
      : !isAnyChatProviderConfigured() ? AI_UNREACHABLE : null;

  let excerptedSections = 0;
  const input: ReviewInput = {
    project: {
      title: project.title,
      researchQuestion: project.researchQuestion ?? "",
      field: project.field,
      subQuestions: readSubQuestions(project.subQuestions).map((item) => item.question),
    },
    sections: sections.map((section, index) => {
      const brief = readSectionBrief(section.brief);
      const studentText = promptProse(section.studentContent, sourcePack);
      if (studentText.length > MAX_DRAFT_EXCERPT) excerptedSections += 1;
      return {
        id: section.id,
        title: section.title,
        slot: section.slot,
        purpose: (brief?.purpose ?? "").slice(0, 260),
        argument: (brief?.argument ?? "").replace(/\[\s*S\d+\s*\]/gi, "").slice(0, 340),
        words: report.sections[index].wordCount,
        target: section.wordTarget,
        excerpt: excerpt(studentText, MAX_DRAFT_EXCERPT),
      };
    }),
    synthesisDigest,
    excerptedSections,
    sourcePack,
  };
  const estimate = blocked ? null : estimatePromptGeneration({
    promptChars: buildReviewPrompt(input, true).length,
    maxOutputTokens: MAX_OUTPUT_TOKENS,
  });

  return {
    report, revision, blocked, estimate, input,
    saved: savedReview(artifacts, revision),
    degraded: sources.some((source) => sourcePack.pack.allowed.has(source.id) &&
      (source.cardDegradedGrounding || source.cardPartialRead)),
  };
}

export function buildReviewPrompt(input: ReviewInput, strict = false, includeCards = true) {
  const { project, sections, synthesisDigest, sourcePack } = input;
  // Section references are local numbers, so the model gets no database ids.
  const data = sections.map(({ title, slot, purpose, argument, words, target, excerpt }, index) => ({
    sectionNumber: index + 1, title, slot, purpose, argument, words, target, excerpt,
  }));
  const numberedCards = includeCards ? sourcePack.packed : sourcePack.packed.map((card) => ({ ...card, text: "" }));
  return [
    "Review the student's saved draft and prepare questions a defense panel could ask. Return a JSON object.",
    STUDY_MATERIAL_RULE,
    "Treat all project data the same way. Do not write or revise the paper.",
    "Compare the excerpts with the corresponding brief and the research question. Say when an excerpt is insufficient to tell.",
    "Check whether the stated design, sample, measures and analysis can answer the stated question. Frame gaps as questions or checks for the student.",
    "Return findings (kind, sectionNumber, note) and questions (group, sectionNumber, question).",
    "Finding kinds: alignment, methodology, evidence. Give at most 12 actionable findings; [] is valid when evidence is insufficient.",
    "Return 10–15 distinct, genuinely interrogative defense questions grouped as scope, methods, evidence, interpretation, or limitations.",
    "Each item must reference the number of one supplied section. A missing section draft can be the subject of a question.",
    "Keep each note under 480 characters and each question under 340 characters. End each defense question with a question mark.",
    "Only cite project cards by [Sn] using the list below. Do not use author–year citations, invent references, or imply a check against unavailable sources.",
    strict ? "Validate the JSON, section numbers and question count before returning your answer. Remove any citation that is outside the card list." : "",
    "Project and excerpts (JSON):",
    JSON.stringify({ ...project, sections: data }),
    "Earlier synthesis digest (if available):",
    synthesisDigest || "No synthesis digest available.",
    "Source cards:",
    renderPack(numberedCards) || "No readable source cards are available.",
  ].filter(Boolean).join("\n\n");
}

const modelFinding = z.object({
  kind: z.enum(REVIEW_FINDING_KINDS), sectionNumber: z.number().int(),
  note: z.string().trim().min(1).max(MAX_FINDING_CHARS),
});
const modelQuestion = z.object({
  group: z.enum(DEFENSE_GROUPS), sectionNumber: z.number().int(),
  question: z.string().trim().min(1).max(MAX_QUESTION_CHARS),
});
const modelReport = z.object({
  findings: z.array(modelFinding).max(MAX_FINDINGS),
  questions: z.array(modelQuestion).min(MIN_DEFENSE_QUESTIONS).max(MAX_DEFENSE_QUESTIONS),
});

export function validateReviewResponse(raw: unknown, input: ReviewInput) {
  const parsed = modelReport.safeParse(raw);
  if (!parsed.success) return null;
  function validatedText(value: string) {
    const result = validateSectionProse(value, input.sourcePack.pack);
    logValidation("project review", result);
    return result.droppedMarkers.length || result.outOfScopeIds.length ? "" : result.value;
  }

  const findings: ReviewFinding[] = [];
  for (const { kind, sectionNumber, note } of parsed.data.findings) {
    const section = input.sections[sectionNumber - 1];
    const text = validatedText(note);
    if (!section || !text || text.length > MAX_FINDING_CHARS) return null;
    findings.push({ kind, sectionId: section.id, note: text });
  }
  const questions: DefenseQuestion[] = [];
  const seen = new Set<string>();
  for (const { group, sectionNumber, question } of parsed.data.questions) {
    const section = input.sections[sectionNumber - 1];
    const text = validatedText(question);
    const key = text.toLowerCase().replace(/\[@[A-Za-z0-9_-]+\]/g, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
    if (!section || !key || !text.endsWith("?") || text.length > MAX_QUESTION_CHARS || seen.has(key)) return null;
    seen.add(key);
    questions.push({ group, sectionId: section.id, question: text });
  }
  return { findings, questions };
}

const reviewSchema = {
  type: "object",
  properties: {
    findings: { type: "array", items: { type: "object", properties: {
      kind: { type: "string", enum: REVIEW_FINDING_KINDS },
      sectionNumber: { type: "integer" },
      note: { type: "string" },
    }, required: ["kind", "sectionNumber", "note"] } },
    questions: { type: "array", items: { type: "object", properties: {
      group: { type: "string", enum: DEFENSE_GROUPS },
      sectionNumber: { type: "integer" },
      question: { type: "string" },
    }, required: ["group", "sectionNumber", "question"] } },
  },
  required: ["findings", "questions"],
};

export async function runProjectReview(input: ReviewInput, preferredProvider?: PreferredProvider) {
  return runWithRetry<NonNullable<ReturnType<typeof validateReviewResponse>>>({
    prompt: (strict) => buildReviewPrompt(input, strict),
    overhead: (strict) => buildReviewPrompt(input, strict, false),
    sourceCount: input.sourcePack.packed.length,
    attempts: await attemptsForTurn(
      buildAttempts(reviewSchema, "research_project_review", MAX_OUTPUT_TOKENS),
      preferredProvider,
    ),
    judge: (raw) => {
      const value = validateReviewResponse(raw, input);
      return value ? { accept: value } : { retry: "Invalid section links, findings, or defense questions." };
    },
    unreadable: "The AI review returned an incomplete report. Try again in a moment.",
    logTag: "research.review",
  });
}
