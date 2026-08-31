// The shapes this feature's UI consumes.
//
// The definitions are derived from the queries that produce them —
// `Awaited<ReturnType<…>>` over a Prisma select — rather than hand-copied,
// because a hand-copied shape drifts the first time a select gains a column
// and nothing tells you. What this module changes is *where the UI names them*.
//
// Before, a client component imported its prop types straight out of the
// module that opens the database connection. That was safe only because each
// import said `import type` and was therefore erased, and it made the rule
// unenforceable: "no ui/ file may name a server/ path" is a grep, and it could
// not be run while thirteen legitimate type imports looked exactly like the
// illegal value import that would ship Prisma to a browser.
//
// The `import type` below is erased the same way, so this file carries no
// runtime dependency on server/ and stays client-safe.

export type { QuizSetSnapshot } from "@/src/features/quizzes/server/quizzes";
export type {
  WeakSpotGroup,
  WeakSpotQuestion,
  WeakSpotState,
} from "@/src/features/quizzes/server/weak-spots";
