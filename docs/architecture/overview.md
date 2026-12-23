# Architecture Overview

Canonical source of truth for scope and phasing: `docs/project-roadmap.md`.
This describes how the code is arranged and why.

## What the app is

A document-centered study assistant. A student uploads a PDF or writes a note,
and the app generates a summary, a flashcard deck, and quizzes from it, tracks
what they have reviewed, and answers questions about it in chat.

| Concern | Choice |
| --- | --- |
| Framework | Next.js 16 App Router, React 19, TypeScript strict |
| Data | Prisma 7 + `@prisma/adapter-pg` over Supabase Postgres |
| Auth | Supabase Auth (email/password and Google), cookie sessions |
| Files | Supabase Storage, one bucket, keyed by auth user id |
| AI | Gemini first, falling back to Groq, then OpenRouter if a model is set for it |
| Styling | Tailwind v4 |

Two constraints shape more of this codebase than anything else:

1. **`DATABASE_URL` points at Supabase's transaction pooler.** No session
   outlives a statement there, so `pg_advisory_lock` and interactive
   transactions are both unsafe. Anything needing atomicity is written as a
   single conditional statement — see `features/usage/server/period.ts` and
   `server/guards/rate-limit.ts`.
2. **There is no scheduler.** Expiry and cleanup ride along on traffic that was
   happening anyway (`sweepExpiredReservations`, `sweepExpiredWidgetSessions`,
   `sweepExpiredRateLimits`).

## The shape

```
app/          routes and nothing else
proxy.ts      session refresh + signed-out redirects (framework requires root)
prisma/       schema and migrations
src/
  features/   one folder per product area
  lib/        infrastructure with no feature knowledge
  server/     cross-cutting server concerns
  ui/         design system and app shell
```

`app/` holds only what the framework routes: pages, layouts, and route
handlers. Everything they call lives in `src/`. That separation is the reason
you can tell what a URL does by looking at one small file.

## Features

```
src/features/<name>/
  domain/    pure logic, DTOs, zod schemas   — client-safe
  server/    Prisma queries, AI calls         — "server-only"
  actions/   "use server" entry points        — thin
  ui/        React components
```

The eight features are `auth`, `dashboard`, `documents`, `flashcards`,
`quizzes`, `settings`, `study-partner`, and `usage`.

**The import rule, in one line:** `ui/` may import `domain/` and `actions/`,
never `server/`.

That rule is the server/client boundary, and `domain/` is what makes it
liveable. A component needs the *shape* of what a query returns; without
`domain/types.ts` it would have to import that type out of the module holding
the database connection. See `security.md` for why that mattered.

## Layering

```
app/ route
  └─ features/*/actions   validate → authorize → delegate
       └─ features/*/server   ownership-scoped queries, AI calls
            └─ lib/          db, ai, storage, config, logging
```

- **Routes stay thin.** A page reads its data and renders; a route handler
  authenticates through `server/guards/require-api-user.ts` and delegates.
- **Actions are entry points, not logic.** Parse input, confirm the caller, call
  into `server/`, revalidate.
- **`server/` owns the database.** Every query filters on `userId`. Keeping
  queries in one layer per feature is what makes that auditable.

Cross-feature rule: a feature may import `lib/`, `server/`, `ui/`, and another
feature's `domain/`. It may **not** import another feature's `server/`. If two
features need the same query, it belongs in `src/server/` (as `progress.ts`
does) or the boundary is drawn wrong.

## Where things go

| Adding… | Goes in |
| --- | --- |
| A page or route handler | `app/` |
| A database query | `features/<x>/server/` |
| A form submission or mutation | `features/<x>/actions/` |
| A React component for one feature | `features/<x>/ui/` |
| A reusable button, card, dialog | `src/ui/` |
| Pure logic, a DTO, a zod schema | `features/<x>/domain/` |
| An external service client | `src/lib/` |
| An environment variable | `src/lib/config/env.ts` (or `public-env.ts`) |
| Something two features both need | `src/lib/` or `src/server/` — see below |

**Before putting anything in `lib/`:** it belongs there only if two or more
features genuinely use it, *and* it has no knowledge of any feature. One
consumer means it belongs with that consumer. `collection-grounding.ts` looked
like AI infrastructure and was actually document work that happens to call a
model; it lives in `features/documents/server/`.

## Naming

- Folders and files are `kebab-case`. No `index.ts` barrels — import the module
  you need, so the dependency is visible.
- Server actions end in `Action`. Guards start with `require` or `check`.
- `domain/types.ts` holds the shapes a feature's UI consumes.
- Modules are named for what they hold, not their layer: `sessions.ts`, not
  `study-partner-service.ts`.

## Verification

```bash
npm run typecheck    # tsc --noEmit
npm run lint         # eslint
npm run build        # next build
```

There is no test runner. The type checker, the linter, and the build are the
whole safety net, which is worth knowing before changing anything subtle.

Boundary checks worth running after structural work:

```bash
# No client component may name a server path
for f in $(grep -rl '"use client"' src/ app/); do \
  grep -Ho 'from "@/src/\(features/[a-z-]*/server\|server/\|lib/db\|lib/config/env\)' "$f"; done

# Imports stay absolute
grep -rn 'from "\.\.\?/' app/ src/
```

Both should return nothing.

## Further reading

- `file-structure.md` — the full tree, folder by folder
- `security.md` — auth, authorization, rate limiting, secrets, and the
  server/client boundary
