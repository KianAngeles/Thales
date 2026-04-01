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
| YYYY-MM-DD | Phase X | Short implementation note |
