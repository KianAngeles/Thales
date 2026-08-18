// Shape of QuizAttempt.answers, and the single place that reads it.
//
// Attempts originally stored a bare choice index per question:
//
//   { "questionId": 2 }
//
// They now also carry how sure the student was, which is the part a score
// cannot show — answering correctly by guessing is a gap, and answering
// correctly with confidence is not:
//
//   { "questionId": { "choice": 2, "confidence": "guessed" } }
//
// Both forms are read here so attempts saved before this keep working. The
// column is Json, so widening it needed no migration.

export type AnswerConfidence = "knew" | "guessed";

export type StoredAnswer = {
  choice: number;
  confidence: AnswerConfidence | null;
  /** Milliseconds spent on the question, when it was measured. */
  elapsedMs: number | null;
};

export function isAnswerConfidence(value: unknown): value is AnswerConfidence {
  return value === "knew" || value === "guessed";
}

export function normalizeStoredAnswers(
  value: unknown,
): Record<string, StoredAnswer> {
  if (!value || Array.isArray(value) || typeof value !== "object") {
    return {};
  }

  return Object.entries(value).reduce<Record<string, StoredAnswer>>(
    (accumulator, [questionId, raw]) => {
      // Legacy rows: the value is the choice index itself.
      if (Number.isInteger(raw)) {
        accumulator[questionId] = {
          choice: Number(raw),
          confidence: null,
          elapsedMs: null,
        };
        return accumulator;
      }

      if (raw && typeof raw === "object" && !Array.isArray(raw)) {
        const entry = raw as Record<string, unknown>;

        if (Number.isInteger(entry.choice)) {
          accumulator[questionId] = {
            choice: Number(entry.choice),
            confidence: isAnswerConfidence(entry.confidence)
              ? entry.confidence
              : null,
            elapsedMs:
              Number.isInteger(entry.elapsedMs) && Number(entry.elapsedMs) >= 0
                ? Number(entry.elapsedMs)
                : null,
          };
        }
      }

      return accumulator;
    },
    {},
  );
}

/** Just the chosen indices, for the places that only score. */
export function getChoiceMap(value: unknown): Record<string, number> {
  return Object.entries(normalizeStoredAnswers(value)).reduce<
    Record<string, number>
  >((accumulator, [questionId, answer]) => {
    accumulator[questionId] = answer.choice;
    return accumulator;
  }, {});
}
