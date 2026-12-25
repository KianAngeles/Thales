import type { QuestionFields } from "@/src/features/research/domain/project-fields";

// What a part is told from the project's Question phase (research piece 2b;
// docs/superpowers/specs/2026-12-04-research-chat-workspace-design.md §2,
// "Question phase feed").
//
// Only the parts that restate those answers get them: Statement of the Problem
// and Objectives (the specific questions), Hypotheses, Scope and Delimitations,
// and the Conceptual Framework (the variables). A missing answer is named in
// one line rather than left out, so Coach can point at the gap and Structure
// and Draft fall back on the prompt's bracketed-placeholder rule instead of
// inventing a delimitation or a variable. Project context, never student text.

const join = (items: readonly string[], separator: string) =>
  items.map((item) => item.trim()).filter(Boolean).join(separator);

function specificQuestions(fields: QuestionFields): string[] {
  const questions = fields.subQuestions.map((entry) => entry.question.trim()).filter(Boolean);

  return questions.length > 0
    ? [`The student's specific questions (from their Question phase): ${questions.map((question, index) => `${index + 1}. ${question}`).join(" ")}`]
    : ["Their Question phase has no specific questions yet."];
}

function hypotheses(fields: QuestionFields): string[] {
  const parts = [
    fields.hypotheses.nullHypothesis.trim() ? `Null: ${fields.hypotheses.nullHypothesis.trim()}` : "",
    fields.hypotheses.alternativeHypothesis.trim() ? `Alternative: ${fields.hypotheses.alternativeHypothesis.trim()}` : "",
  ].filter(Boolean);

  return parts.length > 0
    ? [`Their hypotheses: ${parts.join(" ")}`]
    : ["Their Question phase has no hypotheses yet."];
}

function scope(fields: QuestionFields): string[] {
  const inScope = join(fields.scope.inScope, "; ");
  const delimitations = join(fields.scope.delimitations, "; ");

  if (inScope && delimitations) {
    return [`Their scope: ${inScope}; delimitations: ${delimitations}.`];
  }

  return [
    ...(inScope ? [`Their scope: ${inScope}.`] : []),
    ...(delimitations ? [`Their delimitations: ${delimitations}.`] : ["Their Question phase has no delimitations yet."]),
  ];
}

function variables(fields: QuestionFields): string[] {
  const groups = (["independent", "dependent", "mediating"] as const)
    .map((group) => [group, join(fields.variables[group], ", ")] as const)
    .filter(([, names]) => names);

  return groups.length > 0
    ? [`Their variables: ${groups.map(([group, names]) => `${group}: ${names}`).join("; ")}.`]
    : ["Their Question phase has no variables yet."];
}

const FEEDS: Record<string, (fields: QuestionFields) => string[]> = {
  "problem-statement": specificQuestions,
  objectives: specificQuestions,
  hypotheses,
  "scope-delimitations": scope,
  "conceptual-framework": variables,
};

/** The Question-phase lines a part's prompt gets; [] for every other part. */
export function questionLines(slot: string, fields: QuestionFields): string[] {
  return Object.hasOwn(FEEDS, slot) ? FEEDS[slot](fields) : [];
}
