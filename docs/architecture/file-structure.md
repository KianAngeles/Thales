# File Structure

Every folder and what belongs in it. Read `overview.md` first for the reasoning.

## Top level

```
app/            Routes only. Pages, layouts, route handlers.
proxy.ts        Session refresh and signed-out redirects. Root is required.
prisma/         schema.prisma and migrations/.
scripts/        One-off maintenance scripts, run by hand.
public/         Static assets, including the vendored pdf.js worker.
src/            Everything else.
docs/           These files.
```

## `app/` — routes

```
app/
├── (auth)/                 login, signup, onboarding
├── (app)/                  The protected shell
│   ├── layout.tsx          Sidebar, usage context, chat widget
│   ├── @modal/(.)settings/ Intercepts /settings as an overlay
│   ├── dashboard/ documents/ flashcards/ quizzes/ study-partner/ settings/
│   └── ...
├── api/
│   ├── auth/{callback,google,google/link}/
│   ├── export/             Full data export as JSON
│   ├── health/db/
│   ├── study-partner/{messages,widget}/
│   ├── uploads/documents/[documentId]/file/
│   └── usage/
├── layout.tsx  globals.css
├── page.tsx                The public home page
```

Route groups `(auth)`, `(app)` do not appear in URLs; they exist
so each gets its own layout. `@modal` is a parallel slot: `(.)settings`
intercepts a client-side navigation to `/settings` and renders it over whatever
page you were on. A pasted link or a refresh misses the interception and gets
`app/(app)/settings/page.tsx` instead. **Both render the same component**, so
changing settings means changing `features/settings/ui/settings-content.tsx`,
not either route file.

A file in `app/` should read its data, render, and stop.

## `src/features/` — product areas

Each feature has the same four folders.

| Folder | Holds | Rules |
| --- | --- | --- |
| `domain/` | Pure functions, DTOs, zod schemas, constants | No I/O. Client-safe. Imports no `server/`. |
| `server/` | Prisma queries, AI calls, storage | Declares `import "server-only"`. Filters every query on `userId`. |
| `actions/` | `"use server"` entry points | Thin. Exports **only async functions** — see below. |
| `ui/` | React components | May import `domain/` and `actions/`. Never `server/`. |

**A `"use server"` module may export only async functions.** Exporting a
constant or a type alongside them makes the whole module fail to load, and the
build reports `The module has no exports at all`, which names the symptom and
not the cause. Anything shared with the client goes in `domain/`.

```
src/features/
├── auth/
│   ├── domain/     notices, popup-message, schemas
│   ├── actions/    auth, onboarding
│   └── ui/         auth-form-shell, sign-in-prompt
├── dashboard/
│   ├── domain/     streak
│   ├── server/     snapshot
│   └── ui/         study-streak-card, streak-grid-scroller
├── documents/
│   ├── domain/     study-limits, study-set-size, types
│   ├── server/     documents, collections, grounding, collection-grounding
│   ├── actions/    documents, collections, summaries, uploads, revalidate
│   └── ui/         library, upload, PDF viewer, generation forms, study-set-picker
├── flashcards/
│   ├── domain/     spaced-repetition (SM-2), types
│   ├── server/     flashcards
│   ├── actions/    flashcards, remediation
│   └── ui/         workspace, deck editor, review session
├── quizzes/
│   ├── domain/     answers, progress, source, types
│   ├── server/     quizzes, generation, weak-spots
│   ├── actions/    generate, attempts, questions
│   └── ui/         taking surface, mode chooser, editor, weak spots
├── settings/
│   ├── domain/     defaults, data-privacy, display-name
│   ├── server/     read, seed, appearance-cookie
│   ├── actions/    preferences, account, data-privacy
│   └── ui/         settings-content, sections/, individual rows
├── study-partner/
│   ├── domain/     quiz-chat-action, quiz-intent, session-title, types
│   ├── server/     sessions, chain, quiz, navigation-context
│   ├── actions/    study-partner
│   └── ui/         workspace, composer, thread, stream.ts, widget/
└── usage/
    ├── domain/     limits, credits, estimates, types
    ├── server/     period, meter
    └── ui/         usage-panel, usage-summary, usage-context
```

Two placements worth explaining, because both look wrong at a glance:

- **`study-partner/ui/stream.ts` is not a component.** It is browser code — it
  calls `fetch` and reads a streamed response — consumed by two client
  components. It sits in `ui/` because that is where client code lives, not
  because it renders anything.
- **`flashcards/actions/remediation.ts` is driven by quiz data.** Weak spots are
  computed from quiz attempts, but what it *produces* is a flashcard set. A
  module belongs with what it creates, not with what it reads.

## `src/lib/` — infrastructure

No knowledge of any feature. If a module here mentions a quiz, it is in the
wrong folder.

```
src/lib/
├── config/
│   ├── env.ts          All server env, validated at import. server-only.
│   └── public-env.ts   NEXT_PUBLIC_* only. Client-safe.
├── db/
│   ├── client.ts       The Prisma singleton. server-only.
│   ├── pool.ts         The app's connection pool. server-only.
│   └── connection.mjs  Encryption for every connection. Also used by scripts.
├── supabase/           server, route-handler, admin (service role).
├── ai/
│   ├── gemini/         client, summary, flashcards, quiz, chat
│   ├── providers/      Groq and OpenRouter
│   ├── grounding/      fallback, level
│   ├── prompt/         study-material
│   ├── pipelines/      document-generation (the fallback chain)
│   └── provider-order.ts
├── storage/documents.ts
├── pdf/extraction.ts
├── time/zone.ts
├── logger/index.ts
└── errors.ts
```

## `src/server/` — cross-cutting server concerns

For server code that belongs to no single feature.

```
src/server/
├── auth/
│   ├── session.ts        requireOnboardedAppUser and friends (pages/actions)
│   ├── users.ts          Prisma user lookup and provisioning
│   ├── redirects.ts      Post-auth destinations, next= validation
│   ├── google-config.ts  Reads GOOGLE_CLIENT_SECRET. server-only.
│   └── google-popup.ts   Builds the OAuth popup response
├── guards/
│   ├── require-api-user.ts  Route handler auth. Use in every /api route.
│   └── rate-limit.ts        Fixed-window limiter
└── progress.ts              ProgressEvent recording, used by three features
```

`session.ts` is for pages and server actions (it redirects).
`guards/require-api-user.ts` is for route handlers (it returns a response).
They are not interchangeable.

## `src/ui/` — design system and shell

```
src/ui/
├── button, card, dialog, input, textarea, badge, spinner,
│   empty-state, toast-context, toaster, usage-meter, file-drop-overlay
├── layout/   app-sidebar, brand-symbol, site-mark, user-profile-card
├── app/      notice-toast, page-intro, placeholder-panel, time-zone-sync
└── hooks/    use-file-drag-and-drop, use-open-until-saved
```

A component belongs here only if it is feature-agnostic. `usage-meter.tsx` is
here because it draws a bar from a percentage; `usage-panel.tsx` is in
`features/usage/ui/` because it knows what credits are.

The hooks are here rather than in `lib/` because they are React, and `lib/` is
where server infrastructure lives.

## Conventions

- `kebab-case` filenames. `PascalCase` components. `camelCase` everything else.
- Absolute imports only: `@/src/...` and `@/app/...`. There are zero relative
  imports and it should stay that way — they survive a move without editing.
- No barrel files. Import the module you need.
- Comments explain **why**, not what. The codebase is dense with them
  deliberately; match that.
