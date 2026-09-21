# Thales AI Study Assistant Docs

Thales AI Study Assistant is a document-centered AI study product built on Next.js, Prisma, Supabase, and Gemini.

## Source of Truth

- Canonical file: `docs/project-roadmap.md`
- Treat `docs/project-roadmap.md` as the single source of truth for scope, phasing, implementation direction, and progress status.

## Docs Available

- `docs/handoff.md` - **start here after a break or on a new machine**: work in flight, environment setup, loose ends, and what to build next
- `docs/project-roadmap.md` - canonical product roadmap, MVP scope, phase planning, and progress tracker
- `docs/settings-implementation.md` - phase plan for turning the settings sections into working controls
- `docs/docs-index.md` - lightweight docs entrypoint
- `docs/design-system.md` - supporting design direction notes
- `docs/architecture/overview.md` - **start here for the codebase**: how the code is arranged, where new code goes
- `docs/architecture/file-structure.md` - every folder and what belongs in it
- `docs/architecture/security.md` - auth, authorization, rate limiting, secrets, server/client boundary
- `docs/api-plan.md` - supporting API planning notes
- `docs/progress-log.md` - manual progress log template

## Feature Documentation

Feature areas large enough to need several documents get their own folder with a
`README.md` entrypoint. Read the folder's README first; it indexes the rest.

- `docs/research/` - **Research Workspace** (in progress: R0-R4 shipped, R5-R7
  planned): product spec, the detailed R0-R7 implementation roadmap,
  architecture, data model, grounding and citation rules, scholar search
  design, and testing. Start at `docs/research/README.md`.

## How to Use These Docs with Codex

- Read `docs/project-roadmap.md` first before implementing product work.
- Use the roadmap phase definitions to scope changes and avoid jumping ahead.
- Update the progress tracker when a phase meaningfully changes state.
- Keep supporting docs aligned to the roadmap; if a supporting doc conflicts, the roadmap wins.
- When prompting Codex for implementation, reference the active phase and the relevant roadmap sections explicitly.
