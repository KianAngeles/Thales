# Progress Log

Canonical source of truth: `docs/project-roadmap.md`

Use this file as a manual running log of implementation milestones after work is completed.

## Template

| Date | Phase | Update |
| --- | --- | --- |
| 2026-03-31 | Phase 1 | Replaced the starter UI with shared design tokens, reusable primitives, grouped marketing/auth/app layouts, and placeholder routes for the MVP shell. |
| 2026-03-31 | Phase 2 | Wired Supabase Auth with App Router server actions, session-aware redirects, protected route gating, sign-out, and a Prisma `authUserId` bridge on `User`. |
| 2026-04-01 | Phase 3 | Replaced the document placeholder routes with ownership-aware create/list/detail/edit/delete flows, added loading and not-found states, and surfaced live document state in the dashboard. |
| 2026-04-01 | Phase 4 | Added Supabase Storage-backed PDF upload, document file metadata fields, secure attachment access from the detail route, and upload-aware document surfaces in the app shell. |
| 2026-04-01 | Phase 5 | Added Gemini-backed summary generation with persisted `Summary` records, regenerate handling, and a live summary panel in the document detail route. |
| 2026-04-02 | Phase 6 | Added Gemini-backed flashcard generation with persisted `FlashcardSet` and `Flashcard` records, document-level regenerate handling, and a dedicated `/flashcards` review surface. |
| 2026-04-02 | Phase 7 | Added Gemini-backed quiz generation with persisted `QuizSet`, `QuizQuestion`, and `QuizAttempt` records, document-level regenerate handling, and a dedicated `/quizzes` scored review surface. |
| 2026-04-02 | Phase 8 | Rebuilt the protected dashboard around recent documents, saved study outputs, and next-step actions so repeat study sessions have a coherent starting point. |
| 2026-04-02 | Phase 9 | Added persistent Study Partner chat with optional document attachment, a dedicated `/study-partner` sidebar route, and shared document-grounded conversations from the document detail page. |
| 2026-04-04 | Phase 10 | Added a lightweight `ProgressEvent` model, recorded summary/flashcard/quiz activity from existing server actions, and surfaced recent study activity plus completion summaries on the dashboard. |
| 2026-08-27 | Phase 12.1 | Added the `UserPreference` model and made settings General live: editable time zone backed by a `timeZoneAuto` flag that `syncTimeZoneAction` honours, plus language, start page, and week start. The start page now decides where a post-login redirect lands, and the week start groups the dashboard streak grid. |
| 2026-08-27 | Phase 12.2 | Made settings Appearance live. The dark palette now has two triggers — an explicit `data-theme` and a `:not([data-theme])`-guarded `prefers-color-scheme` query — stamped on `<html>` in the root layout from an `appearance` cookie, so a chosen theme is correct on first paint with no script. Density drives a row-padding custom property, and reduce motion joins `prefers-reduced-motion` as a second trigger. |
| 2026-08-28 | Phase 12.3 | Made settings Notifications live. All five choices — daily review reminder, reminder hour, streak at risk, weekly summary, product updates — now persist on `UserPreference`, and the `Coming soon` badge is replaced by copy saying they are saved but not delivered, since there is still no mail or push layer. The reminder hour is an `Int` offering all 24 hours, gated on the reminder toggle through a control the two rows share so the gate tracks the optimistic value rather than lagging a round trip. Study reminders default on; the digest and product updates default off. |
| 2026-08-30 | Phase 12.4 | Made settings Study & review live. Six choices persist on `UserPreference` — daily review target, new cards per day, default quiz mode, length, shuffle, and reveal answers — and `Flashcard.firstReviewedAt` was added so the new-card cap is a daily allowance rather than one a page reload resets. The review queue is assembled server side: due reviews fill it first, new cards take what is left, and the due-count banner is capped the same way instead of counting every due row. `QuizModeChooser` now opens already answered and starts on one click. Reset scheduling clears the five SM-2 columns behind a confirmation that names the card count, leaving decks and hand edits intact. |
| YYYY-MM-DD | Phase X | Short implementation note |
