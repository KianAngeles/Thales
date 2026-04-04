# API Plan Notes

Canonical source of truth: `docs/project-roadmap.md`

This file supports the roadmap with route-handler and API planning notes.

Current focus:

- define API route groups by phase
- keep request/response shapes aligned with active roadmap work only
- avoid designing later-phase endpoints until the earlier product phases are implemented
- Phase 2 auth helpers now include `/api/auth/google` and `/api/auth/callback` as the OAuth preparation surface around Supabase Auth
- Phase 3 document CRUD currently uses App Router server actions instead of public `/api/documents/*` handlers, keeping ownership checks close to the protected routes
- Phase 4 upload orchestration now uses a server action for PDF creation plus `/api/uploads/documents/[documentId]/file` for secure attachment access through Supabase Storage
- Phase 5 summary generation now uses a document-scoped server action rather than a public `/api/ai/summary/*` route so ownership checks and UI revalidation stay colocated with the detail page
- Phase 6 flashcard generation now follows the same document-scoped server action pattern, while the dedicated `/flashcards` route reads persisted sets server-side for review
- Phase 7 quiz generation now follows the same document-scoped server action pattern, while the dedicated `/quizzes` route reads persisted quiz sets and scored attempts server-side for review
- Phase 8 dashboard polish keeps the same private server-component data pattern by reading a consolidated dashboard snapshot helper rather than introducing new public `/api/*` endpoints
- Phase 9 study-partner chat currently uses shared server actions and server-component reads rather than public `/api/ai/chat/*` endpoints, keeping ownership checks and document attachment rules colocated with the UI surfaces
- Phase 10 progress tracking follows the same private server-action pattern, recording `ProgressEvent` rows from existing study actions and reading lightweight summaries through the dashboard snapshot helper instead of adding public `/api/progress/*` endpoints
