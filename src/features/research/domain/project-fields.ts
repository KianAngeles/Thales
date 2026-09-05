// Safe readers for the four Json columns R0 created and R1 is the first to
// write: `subQuestions`, `scope`, `variables`, `hypotheses`.
//
// The contract is `readProgressEventMetadata`'s, and it is a contract rather
// than a style: a Json column has no schema behind it, so what comes back is
// genuinely unknown. It can be a half-written model response, a row written by
// an older shape of this code, or something typed by hand. A reader that
// throws takes the whole Question tab down, and the row that did it cannot be
// edited to fix it — the editor is inside the tab that will not render.
//
// So: never throw, always return the declared shape, and drop what does not
// fit rather than guessing at it. Partial data survives wherever losing it
// would lose the student's work.

export type SubQuestion = {
  question: string;
  /** Why this sub-question earns its place. May be empty. */
  rationale: string;
};

export type ProjectScope = {
  inScope: string[];
  delimitations: string[];
};

export type ProjectVariables = {
  independent: string[];
  dependent: string[];
  mediating: string[];
};

export type ProjectHypotheses = {
  nullHypothesis: string;
  alternativeHypothesis: string;
};

export type QuestionFields = {
  subQuestions: SubQuestion[];
  scope: ProjectScope;
  variables: ProjectVariables;
  hypotheses: ProjectHypotheses;
};

function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || Array.isArray(value) || typeof value !== "object") {
    return null;
  }

  return value as Record<string, unknown>;
}

/** A string, or "" for anything else. Never null, so the UI needs no guard. */
function readString(value: unknown): string {
  return typeof value === "string" ? value : "";
}

/** The string members of an array, in order. Anything else yields []. */
function readStringList(value: unknown): string[] {
  if (!Array.isArray(value)) {
    return [];
  }

  return value.filter((entry): entry is string => typeof entry === "string");
}

/**
 * Sub-questions, dropping any entry with no question text.
 *
 * The question is the entry; the rationale is commentary on it. An entry
 * carrying only a rationale is not a sub-question missing a field, it is
 * debris — rendering it would put a blank row in the editor with a
 * justification attached to nothing.
 */
export function readSubQuestions(value: unknown): SubQuestion[] {
  if (!Array.isArray(value)) {
    return [];
  }

  const subQuestions: SubQuestion[] = [];

  for (const entry of value) {
    const record = asRecord(entry);
    const question = readString(record?.question).trim();

    if (!question) {
      continue;
    }

    subQuestions.push({ question, rationale: readString(record?.rationale) });
  }

  return subQuestions;
}

export function readScope(value: unknown): ProjectScope {
  const record = asRecord(value);

  return {
    inScope: readStringList(record?.inScope),
    delimitations: readStringList(record?.delimitations),
  };
}

export function readVariables(value: unknown): ProjectVariables {
  const record = asRecord(value);

  return {
    independent: readStringList(record?.independent),
    dependent: readStringList(record?.dependent),
    mediating: readStringList(record?.mediating),
  };
}

export function readHypotheses(value: unknown): ProjectHypotheses {
  const record = asRecord(value);

  return {
    nullHypothesis: readString(record?.nullHypothesis),
    alternativeHypothesis: readString(record?.alternativeHypothesis),
  };
}

/** All four at once, for the tab that renders them together. */
export function readQuestionFields(project: {
  subQuestions: unknown;
  scope: unknown;
  variables: unknown;
  hypotheses: unknown;
}): QuestionFields {
  return {
    subQuestions: readSubQuestions(project.subQuestions),
    scope: readScope(project.scope),
    variables: readVariables(project.variables),
    hypotheses: readHypotheses(project.hypotheses),
  };
}

/**
 * What a project with nothing saved reads as.
 *
 * Derived from the readers rather than written out, so it cannot drift from
 * what an actual empty row produces.
 */
export const EMPTY_QUESTION_FIELDS: QuestionFields = readQuestionFields({
  subQuestions: null,
  scope: null,
  variables: null,
  hypotheses: null,
});
