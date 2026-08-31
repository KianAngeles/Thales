// Reading a stored quiz attempt, shared by the server actions that grade and
// aggregate and by the client surfaces that render a scored attempt.
//
// Deliberately free of Prisma imports: `quiz-taking-surface.tsx` is a client
// component, and pulling this out of `quizzes.ts` would drag the Postgres
// driver into the browser bundle — the same trap `quiz-set-source.ts` exists
// to avoid.
//
// `QuizAttempt.answers` has held two shapes. Attempts originally stored a bare
// choice index per question:
//
//   { "questionId": 2 }
//
// They now also carry how sure the student was and how long the question took —
// the parts a score cannot show, since answering correctly by guessing is a gap
// and answering correctly with confidence is not:
//
//   { "questionId": { "choice": 2, "confidence": "guessed", "elapsedMs": 4100 } }
//
// Both forms are read here, so attempts saved before the change keep working.
// The column is Json, so widening it needed no migration.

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

/** `QuizAttempt.answers` reduced to what most callers need: id → choice index. */
export type AttemptAnswerMap = Record<string, number>;

// Derived from the normalizer rather than reading the Json directly, so it
// understands both stored shapes. Reading only bare integers here would make
// every attempt saved with confidence or timing look unanswered.
export function getAttemptAnswerMap(value: unknown): AttemptAnswerMap {
  return Object.entries(normalizeStoredAnswers(value)).reduce<AttemptAnswerMap>(
    (accumulator, [questionId, answer]) => {
      accumulator[questionId] = answer.choice;
      return accumulator;
    },
    {},
  );
}

/**
 * Whether this attempt actually holds an answer for the question.
 *
 * Worth its own function because a missing key reads as `undefined`, and
 * `undefined !== correctChoice` is true — so "not answered" and "answered
 * wrongly" look identical to a naive comparison. That is harmless when
 * rendering one attempt (submitting rejects partial answers, so the map is
 * complete), but scoring absence as a miss would quietly bias any aggregate
 * built across many attempts.
 */
export function wasAsked(
  map: AttemptAnswerMap | Record<string, StoredAnswer>,
  questionId: string,
) {
  return Object.hasOwn(map, questionId);
}

export function wasMissed(
  map: AttemptAnswerMap,
  question: { id: string; correctChoice: number },
) {
  return wasAsked(map, question.id) && map[question.id] !== question.correctChoice;
}
