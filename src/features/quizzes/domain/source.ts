// A quiz is written from one document or from a whole collection. Everything
// that displays a quiz needs a name for that source and somewhere to link
// back to, so the choice is resolved here once rather than at each call site.
//
// Kept out of quizzes.ts deliberately: this is the one piece of that module
// the client needs, and quizzes.ts reaches Prisma — importing it from a
// client component pulls the Postgres driver into the browser bundle.

export type QuizSetSource = {
  kind: "document" | "collection";
  id: string;
  label: string;
  href: string;
};

export function getQuizSetSource(quizSet: {
  document: { id: string; title: string } | null;
  collection: { id: string; name: string } | null;
}): QuizSetSource | null {
  if (quizSet.document) {
    return {
      kind: "document",
      id: quizSet.document.id,
      label: quizSet.document.title,
      href: `/documents/${quizSet.document.id}`,
    };
  }

  if (quizSet.collection) {
    return {
      kind: "collection",
      id: quizSet.collection.id,
      label: quizSet.collection.name,
      // The library has no per-collection route — the chip row is client
      // state — so this lands on the library itself.
      href: "/documents",
    };
  }

  // Unreachable: QuizSet_single_source_check guarantees exactly one source.
  // Typed as nullable anyway so callers fall back rather than crash.
  return null;
}
