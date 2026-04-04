# Architecture Notes

Canonical source of truth: `docs/project-roadmap.md`

This file supports the roadmap with implementation architecture notes.

Current focus:

- App Router structure now uses route groups for `(marketing)`, `(auth)`, and `(app)`
- protected app routes share a single shell with sidebar navigation and a top-level content frame
- shared support code now lives under private app folders such as `app/_components` and `app/_lib`
- Supabase Auth session handling now uses App Router server actions, server helpers, and a root `proxy.ts` for redirect and cookie refresh behavior
- auth route handlers now include a Google OAuth start/callback path under `app/api/auth/*`, with popup completion signaling back to the auth page
- onboarding is enforced server-side so incomplete authenticated users are routed through `/onboarding` before the protected app shell
- document CRUD now uses ownership-scoped Prisma helpers in `app/_lib/documents.ts` and server actions in `app/_actions/documents.ts`
- Phase 4 PDF uploads now store source files in Supabase Storage, keep file metadata on `Document`, and expose a secure `app/api/uploads/*` route for opening attached PDFs
- Phase 5 summaries now use a server-side Gemini helper plus a `Summary` Prisma model so each document can store and regenerate a persisted summary in place
- Phase 6 flashcards now use a server-side Gemini helper plus `FlashcardSet` and `Flashcard` Prisma models so each document can persist and reopen a study deck on `/flashcards`
- Phase 7 quizzes now use the same Gemini helper pattern plus `QuizSet`, `QuizQuestion`, and `QuizAttempt` Prisma models so each document can persist self-test questions and scored attempts on `/quizzes`
- Phase 8 dashboard polish now consolidates recent documents, saved outputs, and next-step actions through a server-side dashboard snapshot helper instead of placeholder panels
- Phase 9 conversational study tools now use shared `ChatSession` and `ChatMessage` models so a document-attached thread on the document page and the standalone `/study-partner` route can share persistent conversation state
- Phase 10 progress tracking now uses a lightweight `ProgressEvent` model plus dashboard snapshot extensions so study activity can be recorded from existing summary, flashcard, and quiz actions without introducing a separate analytics subsystem
- document detail routes resolve non-owned records through `notFound()` so only the current user's documents are accessible
- Prisma health routing remains separate under `app/api/health/db`, while feature routes stay ready for later Supabase and Gemini integration
- conversational UI is intentionally split between the document detail surface for source-grounded chat and a dedicated `/study-partner` protected route for universal study support, with explicit document attachment instead of implicit grounding
