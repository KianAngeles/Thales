# Architecture Notes

Canonical source of truth: `docs/project-roadmap.md`

This file supports the roadmap with implementation architecture notes.

Current focus:

- App Router structure now uses route groups for `(marketing)`, `(auth)`, and `(app)`
- protected app routes share a single shell with sidebar navigation and a top-level content frame
- shared support code now lives under private app folders such as `app/_components` and `app/_lib`
- Prisma health routing remains separate under `app/api/health/db`, while feature routes stay ready for later Supabase and Gemini integration
