// A quiz that a chat reply actually created, as the thread renders it.
//
// Kept out of quizzes.ts and quiz-generation.ts deliberately, for the same
// reason quiz-set-source.ts is: this is the one piece the client needs, and
// those modules reach Prisma — importing either from a client component
// pulls the Postgres driver into the browser bundle.
//
// Every field here is written by the server from the saved quiz. Nothing on
// this type is ever taken from model output, which is what guarantees the
// "Start quiz" action cannot point at a route the model made up.

export type QuizChatAction = {
  quizSetId: string;
  /** The saved quiz's own title, used when its source is gone. */
  title: string;
  questionCount: number;
  /** The document or collection the questions were written from. */
  sourceLabel: string | null;
  sourceKind: "document" | "collection" | null;
  /** Built by buildQuizHref on the server; never sent by the client. */
  href: string;
};

/**
 * The existing quiz surface, opened on one saved set — the same route
 * `generateCollectionQuizAction` redirects to and QuizzesWorkspace reads
 * its `set` param from.
 */
export function buildQuizHref(quizSetId: string) {
  return `/quizzes?set=${encodeURIComponent(quizSetId)}`;
}

export function describeQuizSource(action: QuizChatAction) {
  const questions = `${action.questionCount} ${
    action.questionCount === 1 ? "question" : "questions"
  }`;

  if (!action.sourceLabel) {
    return questions;
  }

  return action.sourceKind === "collection"
    ? `${questions} · from the ${action.sourceLabel} collection`
    : `${questions} · from ${action.sourceLabel}`;
}
