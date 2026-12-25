import "server-only";

import { DocumentExtractionStatus } from "@prisma/client";
import type { MissedCardsOffer } from "@/src/features/flashcards/domain/missed-cards";
import { normalizeStoredAnswers } from "@/src/features/quizzes/domain/answers";
import { estimateGeneration } from "@/src/features/usage/domain/estimates";
import type { AiDocumentContext } from "@/src/lib/ai/grounding/fallback";

type Question = {
  id: string;
  prompt: string;
  choices: string[];
  correctChoice: number;
  explanation: string;
};

/**
 * What cards from one attempt are made from, how many questions that is, and
 * the most it can cost. Null when there is nothing to drill.
 *
 * The results page and the action both read this, so the count and the price on
 * the button are the ones the run uses.
 */
export function readMissedQuestions(input: {
  documentTitle: string;
  questions: Question[];
  /** `QuizAttempt.answers`, as stored. */
  answers: unknown;
}) {
  const answerMap = normalizeStoredAnswers(input.answers);
  // A right answer the student admits they guessed is a gap the score cannot
  // see, so it earns a card alongside the ones they got wrong. An unanswered
  // question is neither — see wasAsked.
  const missed = input.questions.flatMap((question) => {
    const answer = answerMap[question.id];

    return answer && (answer.choice !== question.correctChoice || answer.confidence === "guessed")
      ? [{ question, answer }]
      : [];
  });

  if (missed.length === 0) {
    return null;
  }

  const notes = missed
    .map(({ question, answer }, index) => {
      // A guessed-but-correct answer is described as such, so the generated
      // card addresses shaky knowledge rather than a wrong belief.
      const wasGuessedCorrectly = answer.choice === question.correctChoice;

      return [
        `${wasGuessedCorrectly ? "Guessed" : "Missed"} question ${index + 1}: ${question.prompt}`,
        `Your answer: ${question.choices[answer.choice]}${wasGuessedCorrectly ? " (correct, but guessed)" : ""}`,
        `Correct answer: ${question.choices[question.correctChoice]}`,
        `Why: ${question.explanation}`,
      ].join("\n");
    })
    .join("\n\n");

  // Built from the questions the student got wrong, so there is no document
  // behind it: this is the whole prompt.
  const source: AiDocumentContext = {
    title: input.documentTitle,
    notes,
    summary: null,
    fileName: null,
    hasPdfSource: false,
    file: undefined,
    extractionStatus: DocumentExtractionStatus.PENDING,
    extractedText: "",
  };

  return {
    source,
    count: missed.length,
    estimate: estimateGeneration({ documents: [source], structured: true }),
  };
}

/**
 * What each attempt's results can offer, by attempt id. All of them at once,
 * because the quiz page opens another attempt without asking the server again.
 * Empty for a collection's quiz: the cards go into a document's deck.
 */
export function missedCardsOffers(quizSet: {
  document: { title: string } | null;
  questions: Question[];
  attempts: Array<{ id: string; answers: unknown }>;
}): Record<string, MissedCardsOffer> {
  const { document, questions, attempts } = quizSet;

  if (!document) {
    return {};
  }

  return Object.fromEntries(
    attempts.flatMap(({ id, answers }) => {
      const missed = readMissedQuestions({ documentTitle: document.title, questions, answers });

      return missed ? [[id, { count: missed.count, price: missed.estimate.credits }]] : [];
    }),
  );
}
