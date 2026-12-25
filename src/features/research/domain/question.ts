import type { AiProvider } from "@prisma/client";
import { readAiProvider } from "@/src/features/research/domain/written-by";
import { z } from "zod";

import {
  MAX_RESEARCH_LIST_ITEMS,
  MAX_SUB_QUESTIONS,
  RESEARCH_LIST_ITEM_MAX_LENGTH,
  RESEARCH_QUESTION_MAX_LENGTH,
  RESEARCH_TOPIC_MAX_LENGTH,
} from "@/src/features/research/domain/limits";
import {
  readHypotheses,
  readScope,
  readSubQuestions,
  readVariables,
  type ProjectHypotheses,
  type ProjectScope,
  type ProjectVariables,
  type SubQuestion,
} from "@/src/features/research/domain/project-fields";
import { normalizeTopic } from "@/src/features/research/domain/topic";

// Two boundaries live here, and neither trusts its input.
//
// The save schema guards a Server Action, which is a public endpoint reachable
// by direct POST — the form is a convenience, never a control. The coach
// parser guards the model's JSON, which is whatever the provider returned:
// structured output makes the shape likely, not certain, and a provider under
// load truncates.
//
// Client-safe: these describe shapes, not secrets, so the editor and the
// action validate against one definition instead of two that drift.

function collapseWhitespace(value: string) {
  return value.replace(/\s+/g, " ").trim();
}

/** The topic box. Trimmed and collapsed before it is measured or prompted with. */
export const topicSchema = z
  .string()
  .transform(collapseWhitespace)
  .pipe(
    z
      .string()
      .min(1, "Describe your topic before asking the coach.")
      .max(
        RESEARCH_TOPIC_MAX_LENGTH,
        `Keep the topic under ${RESEARCH_TOPIC_MAX_LENGTH} characters — a sentence or two is enough.`,
      ),
  );

const listItem = z
  .string()
  .transform(collapseWhitespace)
  .pipe(z.string().max(RESEARCH_LIST_ITEM_MAX_LENGTH));

/** A short list of phrases: scope entries, variables, warnings. */
const phraseList = z
  .array(listItem)
  .max(MAX_RESEARCH_LIST_ITEMS)
  .default([])
  // Blank rows are how someone abandons a field they started. They are the
  // student's own doing, so they are dropped rather than rejected.
  .transform((entries) => entries.filter((entry) => entry.length > 0));

const subQuestionSchema = z.object({
  question: z
    .string()
    .transform(collapseWhitespace)
    .pipe(z.string().max(RESEARCH_QUESTION_MAX_LENGTH)),
  rationale: z
    .string()
    .transform(collapseWhitespace)
    .pipe(z.string().max(RESEARCH_LIST_ITEM_MAX_LENGTH))
    .default(""),
});

/**
 * What `saveQuestionAction` accepts.
 *
 * Only the research question is required. §4 makes everything else skippable
 * on purpose: qualitative work has no hypotheses and no variables, and a
 * student who has settled a question but not yet its scope should be able to
 * save the part they have. The tab shows what is missing instead of the form
 * refusing.
 */
export const saveQuestionSchema = z.object({
  researchQuestion: z
    .string()
    .transform(collapseWhitespace)
    .pipe(
      z
        .string()
        .min(1, "Enter the research question you are saving.")
        .max(
          RESEARCH_QUESTION_MAX_LENGTH,
          `Keep the question under ${RESEARCH_QUESTION_MAX_LENGTH} characters.`,
        ),
    ),
  subQuestions: z
    .array(subQuestionSchema)
    .max(MAX_SUB_QUESTIONS, `Keep it to ${MAX_SUB_QUESTIONS} sub-questions.`)
    .default([])
    .transform((entries) => entries.filter((entry) => entry.question.length > 0)),
  scope: z
    .object({ inScope: phraseList, delimitations: phraseList })
    .default({ inScope: [], delimitations: [] }),
  variables: z
    .object({
      independent: phraseList,
      dependent: phraseList,
      mediating: phraseList,
    })
    .default({ independent: [], dependent: [], mediating: [] }),
  hypotheses: z
    .object({
      nullHypothesis: listItem.default(""),
      alternativeHypothesis: listItem.default(""),
    })
    .default({ nullHypothesis: "", alternativeHypothesis: "" }),
});

export type SaveQuestionInput = z.infer<typeof saveQuestionSchema>;

// --- What the coach returns ------------------------------------------------

export const FEASIBILITY_LEVELS = ["STRONG", "MODERATE", "WEAK"] as const;

export type Feasibility = (typeof FEASIBILITY_LEVELS)[number];

export type QuestionCandidate = {
  question: string;
  /** What this framing buys and what it costs. The reason to show 3-5. */
  tradeOff: string;
  feasibility: Feasibility;
};

export type QuestionCoachResult = {
  critique: string;
  candidates: QuestionCandidate[];
  /** Data a student is unlikely to be able to reach. May be empty. */
  warnings: string[];
};

/** §4 promises 3-5 candidates; fewer than three is a suggestion, not a choice. */
export const MIN_QUESTION_CANDIDATES = 3;
export const MAX_QUESTION_CANDIDATES = 5;

function readText(value: unknown): string {
  return typeof value === "string" ? collapseWhitespace(value) : "";
}

function readFeasibility(value: unknown): Feasibility {
  const upper = typeof value === "string" ? value.toUpperCase() : "";

  return (
    FEASIBILITY_LEVELS.find((level) => level === upper) ??
    // Unrecognised means the model improvised a word, not that the option is
    // bad. Dropping the candidate over a label would throw away the question
    // itself; the middle flag is the honest reading of "unknown".
    "MODERATE"
  );
}

/**
 * The model's JSON, or null when there is nothing usable in it.
 *
 * Null is the retry signal: §4's error states call for one retry on
 * unparseable output, then an honest failure that does not lose the typed
 * topic. Everything recoverable is recovered instead — a malformed candidate
 * is dropped, a missing warnings array is empty, an invented feasibility flag
 * becomes MODERATE — because a retry costs the student another provider call
 * out of a daily allowance.
 */
export function parseCoachResponse(value: unknown): QuestionCoachResult | null {
  if (!value || Array.isArray(value) || typeof value !== "object") {
    return null;
  }

  const record = value as Record<string, unknown>;
  const critique = readText(record.critique);
  const candidates: QuestionCandidate[] = [];

  if (Array.isArray(record.candidates)) {
    for (const entry of record.candidates) {
      if (candidates.length >= MAX_QUESTION_CANDIDATES) {
        break;
      }

      if (!entry || Array.isArray(entry) || typeof entry !== "object") {
        continue;
      }

      const candidate = entry as Record<string, unknown>;
      const question = readText(candidate.question);

      if (!question) {
        continue;
      }

      candidates.push({
        question,
        tradeOff: readText(candidate.tradeOff),
        feasibility: readFeasibility(candidate.feasibility),
      });
    }
  }

  if (!critique || candidates.length < MIN_QUESTION_CANDIDATES) {
    return null;
  }

  return {
    critique,
    candidates,
    warnings: Array.isArray(record.warnings)
      ? record.warnings.map(readText).filter((warning) => warning.length > 0)
      : [],
  };
}

// --- The saved question, as the tab reads it back --------------------------

export type SavedQuestion = {
  researchQuestion: string;
  subQuestions: SubQuestion[];
  scope: ProjectScope;
  variables: ProjectVariables;
  hypotheses: ProjectHypotheses;
  /** Set when the student edited by hand; cleared by a regeneration. */
  questionEditedAt: Date | null;
};

/**
 * Null until a question is saved, which is what the Question tab switches on:
 * the research question is the anchor, and the other four columns describe a
 * question that does not exist yet without it.
 */
export function readSavedQuestion(project: {
  researchQuestion: string | null;
  subQuestions: unknown;
  scope: unknown;
  variables: unknown;
  hypotheses: unknown;
  questionEditedAt: Date | null;
}): SavedQuestion | null {
  if (!project.researchQuestion) {
    return null;
  }

  return {
    researchQuestion: project.researchQuestion,
    subQuestions: readSubQuestions(project.subQuestions),
    scope: readScope(project.scope),
    variables: readVariables(project.variables),
    hypotheses: readHypotheses(project.hypotheses),
    questionEditedAt: project.questionEditedAt,
  };
}

/**
 * What the coach is told to aim for, as a phrase for the prompt.
 *
 * The editor's ceiling is `MAX_SUB_QUESTIONS`; this is the range the roadmap
 * asks the coach to produce, which is narrower.
 */
export const MAX_SUB_QUESTIONS_HINT = `2-${MAX_SUB_QUESTIONS}`;

// --- When the coach breaks the level ---------------------------------------

/**
 * Thrown when the model cited something.
 *
 * It lives here rather than beside the chain that throws it because it is part
 * of the coach's contract, not part of any provider's: the message is what a
 * student reads, the action reports it unchanged, and the tab may want to say
 * the same thing without pulling the provider chain in behind it.
 */
export class FabricatedCitationError extends Error {
  constructor(examples: string[]) {
    super(
      "The coach tried to cite sources it has not read, so the run was discarded. Nothing was saved. Try again, or rephrase your topic.",
    );
    this.name = "FabricatedCitationError";
    this.examples = examples;
  }

  /** What tripped the backstop, for the log line rather than for the student. */
  readonly examples: string[];
}

// --- The run, kept across a reload -----------------------------------------

/**
 * What `coachOutput` holds: the run, plus the topic it answered.
 *
 * The topic travels inside the blob rather than beside it because the two are
 * only meaningful together. A separate column could disagree with the output
 * it was supposed to describe; a field inside it cannot.
 */
export type CoachRunOutput = QuestionCoachResult & {
  topic: string;
  provider?: AiProvider;
  wasBackup?: boolean;
};

export type SavedCoachRun = {
  /** The topic this answered, which may no longer be the project's. */
  topic: string;
  result: QuestionCoachResult;
  generatedAt: Date;
  /** Who answered; absent on a run saved before this was recorded. */
  provider?: AiProvider;
  wasBackup?: boolean;
  /**
   * The project's topic has changed since the run.
   *
   * Not a reason to hide the candidates — the student paid a generation for
   * them — but a reason to say what they are proposals *for*. Silently showing
   * questions about an abandoned topic as though they answered the current one
   * is the failure this exists to prevent.
   */
  stale: boolean;
};

/**
 * The persisted run, or null when there is nothing usable to show.
 *
 * `readProgressEventMetadata`'s contract, and it earns it here: this runs
 * during the Question tab's server render, so a throw takes down the page
 * holding the editor that could fix the offending row. Null covers the run
 * that never happened and the blob that cannot be read, because the tab does
 * the same thing for both — shows the coach, ready to run.
 *
 * A timestamp is required, not incidental. The panel's claim is that the
 * output is dated rather than current, and it cannot make that claim without
 * one.
 */
export function readCoachRun(project: {
  topic: string | null;
  coachOutput: unknown;
  coachGeneratedAt: Date | null;
}): SavedCoachRun | null {
  if (!project.coachGeneratedAt) {
    return null;
  }

  const result = parseCoachResponse(project.coachOutput);

  if (!result) {
    return null;
  }

  // Safe: parseCoachResponse returns null for anything that is not a record.
  const stored = project.coachOutput as Record<string, unknown>;
  const topic = readText(stored.topic);
  const provider = readAiProvider(stored.provider);

  return {
    topic,
    ...(provider ? { provider } : {}),
    ...(typeof stored.wasBackup === "boolean" ? { wasBackup: stored.wasBackup } : {}),
    result,
    generatedAt: project.coachGeneratedAt,
    stale: normalizeTopic(project.topic) !== normalizeTopic(topic),
  };
}
