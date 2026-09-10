"use server";

import { prisma } from "@/src/lib/db/client";
import {
  normalizeStoredAnswers,
} from "@/src/features/quizzes/domain/answers";
import { requireOnboardedAppUser } from "@/src/server/auth/session";
import {
  revalidateQuizRoutes,
} from "@/src/features/quizzes/server/generation";
import { getErrorMessage } from "@/src/lib/errors";

// Hand-editing a saved quiz: adding, rewriting, and removing questions.
//
// The only part of quizzes that never calls a model. A question written by hand
// has to match what the generator produces, which is why the field limits and
// the four-choice count live here with it.


// --- Hand-editing a saved quiz -------------------------------------------
//
// The app already tells the student when a fallback model wrote the answer
// key and that it may be wrong. Until now it offered no way to act on that:
// regenerating is the only other lever and it clears every saved attempt.
// Correcting one question keeps the history and, once every question has been
// read by a human, retires the unverified warning entirely.

const MAX_QUIZ_PROMPT = 600;
const MAX_QUIZ_CHOICE = 300;
const MAX_QUIZ_EXPLANATION = 2000;

/** What the generator produces, and so what a hand-written question needs. */
const QUIZ_CHOICE_COUNT = 4;

export type QuizQuestionEditFormState = {
  message?: string;
  /** Set only on a completed write, so the form knows to close itself.
   *  A bare `{}` cannot say that: it is also the initial state. */
  saved?: boolean;
  fieldErrors?: {
    prompt?: string;
    choices?: string;
    correctChoice?: string;
    explanation?: string;
  };
};

/**
 * `expectedChoiceCount` is the number of choice inputs the form must post
 * back. On an edit it is the question's current count rather than a constant:
 * shrinking the list could strand a saved attempt's stored choice index
 * outside the array, which every review surface indexes into directly.
 */
function readQuizQuestionFields(formData: FormData, expectedChoiceCount: number) {
  const prompt = String(formData.get("prompt") ?? "").trim();
  const explanation = String(formData.get("explanation") ?? "").trim();
  const choices = Array.from({ length: expectedChoiceCount }, (_, index) =>
    String(formData.get(`choice-${index}`) ?? "").trim(),
  );
  const correctChoice = Number.parseInt(
    String(formData.get("correctChoice") ?? ""),
    10,
  );
  const fieldErrors: NonNullable<QuizQuestionEditFormState["fieldErrors"]> = {};

  if (!prompt) {
    fieldErrors.prompt = "Add a question.";
  } else if (prompt.length > MAX_QUIZ_PROMPT) {
    fieldErrors.prompt = `Keep the question under ${MAX_QUIZ_PROMPT} characters.`;
  }

  if (choices.some((choice) => !choice)) {
    fieldErrors.choices = "Fill in every answer choice.";
  } else if (choices.some((choice) => choice.length > MAX_QUIZ_CHOICE)) {
    fieldErrors.choices = `Keep each choice under ${MAX_QUIZ_CHOICE} characters.`;
  } else if (new Set(choices).size !== choices.length) {
    fieldErrors.choices = "Answer choices have to be different from each other.";
  }

  if (
    !Number.isInteger(correctChoice) ||
    correctChoice < 0 ||
    correctChoice >= expectedChoiceCount
  ) {
    fieldErrors.correctChoice = "Mark which choice is correct.";
  }

  if (!explanation) {
    fieldErrors.explanation = "Add an explanation.";
  } else if (explanation.length > MAX_QUIZ_EXPLANATION) {
    fieldErrors.explanation = `Keep the explanation under ${MAX_QUIZ_EXPLANATION} characters.`;
  }

  return {
    prompt,
    choices,
    correctChoice,
    explanation,
    fieldErrors: Object.keys(fieldErrors).length > 0 ? fieldErrors : undefined,
  };
}

export async function updateQuizQuestionAction(
  _prevState: QuizQuestionEditFormState,
  formData: FormData,
): Promise<QuizQuestionEditFormState> {
  const appUser = await requireOnboardedAppUser();
  const questionId = String(formData.get("questionId") ?? "").trim();

  if (!questionId) {
    return { message: "Question reference is missing." };
  }

  // Ownership through the set, never from the posted id alone: Server Actions
  // answer direct POSTs as well as the form that renders them.
  const question = await prisma.quizQuestion.findFirst({
    where: {
      id: questionId,
      quizSet: {
        userId: appUser.id,
      },
    },
    select: {
      id: true,
      quizSetId: true,
      choices: true,
      correctChoice: true,
      quizSet: {
        select: {
          documentId: true,
        },
      },
    },
  });

  if (!question) {
    return { message: "Question not found." };
  }

  const { prompt, choices, correctChoice, explanation, fieldErrors } =
    readQuizQuestionFields(formData, question.choices.length);

  if (fieldErrors) {
    return { fieldErrors };
  }

  const keyChanged = correctChoice !== question.correctChoice;

  try {
    await prisma.$transaction(async (tx) => {
      await tx.quizQuestion.update({
        where: {
          id: question.id,
        },
        data: {
          prompt,
          choices,
          correctChoice,
          explanation,
          editedAt: new Date(),
        },
      });

      if (!keyChanged) {
        return;
      }

      // Every saved attempt was graded against the old key. `QuizAttempt`
      // stores the score as a scalar, but the weak-spots page and the attempt
      // review screen both re-derive "missed" from the *current* key on every
      // load — so leaving the scalar alone would make the score trend and the
      // review of that same attempt disagree about the same answer.
      //
      // Adjusted by delta rather than regraded from scratch: a full regrade
      // would also drop questions deleted since this attempt was taken, which
      // would quietly lower a score for a reason the user never asked for.
      const attempts = await tx.quizAttempt.findMany({
        where: {
          quizSetId: question.quizSetId,
        },
        select: {
          id: true,
          answers: true,
          correctAnswers: true,
        },
      });

      for (const attempt of attempts) {
        const stored = normalizeStoredAnswers(attempt.answers)[question.id];

        if (!stored) {
          continue;
        }

        const wasCorrect = stored.choice === question.correctChoice;
        const isCorrect = stored.choice === correctChoice;

        if (wasCorrect === isCorrect) {
          continue;
        }

        await tx.quizAttempt.update({
          where: {
            id: attempt.id,
          },
          data: {
            correctAnswers: attempt.correctAnswers + (isCorrect ? 1 : -1),
          },
        });
      }
    });
  } catch (error) {
    return {
      message: getErrorMessage(
        error,
        "Quiz generation failed. Try again in a moment.",
        "quiz question creation",
      ),
    };
  }

  revalidateQuizRoutes(question.quizSet.documentId);

  return { saved: true };
}

export async function createQuizQuestionAction(
  _prevState: QuizQuestionEditFormState,
  formData: FormData,
): Promise<QuizQuestionEditFormState> {
  const appUser = await requireOnboardedAppUser();
  const quizSetId = String(formData.get("quizSetId") ?? "").trim();

  if (!quizSetId) {
    return { message: "Quiz reference is missing." };
  }

  const { prompt, choices, correctChoice, explanation, fieldErrors } =
    readQuizQuestionFields(formData, QUIZ_CHOICE_COUNT);

  if (fieldErrors) {
    return { fieldErrors };
  }

  const quizSet = await prisma.quizSet.findFirst({
    where: {
      id: quizSetId,
      userId: appUser.id,
    },
    select: {
      id: true,
      documentId: true,
    },
  });

  if (!quizSet) {
    return { message: "Quiz not found." };
  }

  try {
    await prisma.$transaction(async (tx) => {
      // From the current maximum, not the question count: a deletion leaves a
      // gap, and `position` is unique per set.
      const highest = await tx.quizQuestion.aggregate({
        where: {
          quizSetId: quizSet.id,
        },
        _max: {
          position: true,
        },
      });

      await tx.quizQuestion.create({
        data: {
          quizSetId: quizSet.id,
          prompt,
          choices,
          correctChoice,
          explanation,
          position: (highest._max.position ?? -1) + 1,
          editedAt: new Date(),
        },
      });
    });
  } catch (error) {
    return {
      message: getErrorMessage(
        error,
        "Quiz generation failed. Try again in a moment.",
        "quiz question regeneration",
      ),
    };
  }

  revalidateQuizRoutes(quizSet.documentId);

  return { saved: true };
}

export async function deleteQuizQuestionAction(
  _prevState: QuizQuestionEditFormState,
  formData: FormData,
): Promise<QuizQuestionEditFormState> {
  const appUser = await requireOnboardedAppUser();
  const questionId = String(formData.get("questionId") ?? "").trim();

  if (!questionId) {
    return { message: "Question reference is missing." };
  }

  const question = await prisma.quizQuestion.findFirst({
    where: {
      id: questionId,
      quizSet: {
        userId: appUser.id,
      },
    },
    select: {
      id: true,
      quizSet: {
        select: {
          documentId: true,
        },
      },
    },
  });

  if (!question) {
    return { message: "Question not found." };
  }

  // Saved attempts keep their stored `correctAnswers` and `totalQuestions`:
  // those record what was actually asked that day, which deleting a question
  // now does not change. Everything that reads an attempt walks the quiz's
  // current questions and looks each one up by id, so the orphaned key this
  // leaves in the answers JSON is simply never read.
  await prisma.quizQuestion.delete({
    where: {
      id: question.id,
    },
  });

  revalidateQuizRoutes(question.quizSet.documentId);

  return { saved: true };
}
