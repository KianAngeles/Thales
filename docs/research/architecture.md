# Research Workspace — Architecture

How the feature is arranged inside the existing codebase, and the two
engineering constraints that shape it more than anything else. Project-wide
architecture stays in [`../architecture/overview.md`](../architecture/overview.md);
nothing here overrides it.

- Product spec: [`research-workspace.md`](./research-workspace.md)
- Schema: [`data-model.md`](./data-model.md)
- Integrity rules: [`grounding-and-citations.md`](./grounding-and-citations.md)

---

## 1. Placement

`research` becomes the ninth feature, alongside `auth`, `dashboard`,
`documents`, `flashcards`, `quizzes`, `settings`, `study-partner`, and `usage`.
It follows `domain / server / actions / ui` with no new patterns and no
exceptions to the import rule.

```
app/(app)/research/
  page.tsx                              project list
  loading.tsx
  [projectId]/page.tsx                  workspace shell, phase tabs
  [projectId]/loading.tsx
  [projectId]/not-found.tsx
  [projectId]/sources/[sourceId]/page.tsx
  [projectId]/sections/[sectionId]/page.tsx        (R5)

app/api/research/
  messages/route.ts                     streaming project chat (R3)
  search/route.ts                       scholar search proxy (R7)

src/features/research/
  domain/
    types.ts              shapes the UI consumes (Awaited<ReturnType<…>>)
    schemas.ts            zod at every action boundary
    phases.ts             ResearchPhase ordering, labels, next-step copy
    templates.ts          IMRAD / FIVE_CHAPTER / PROPOSAL section sets
    citation-format.ts    pure APA7/MLA9/IEEE/CHICAGO formatter
    source-card.ts        SourceCard shape + safe reader for malformed Json
    project-fields.ts     safe readers for the Json columns on ResearchProject
    limits.ts             MIN_SYNTHESIS_SOURCES, MAX_SOURCES_PER_PROJECT, …
  server/
    projects.ts           ownership-scoped project queries
    sources.ts            source CRUD, triage, ordering
    access-tier.ts        derives ResearchSourceAccess from what is stored
    source-cards.ts       the map step
    synthesis.ts          the reduce step
    source-pack.ts        assembles the numbered pack + budget allocation
    staleness.ts          artifact vs current sources, computed on read
    outline.ts            (R4)
    drafting.ts           (R5)
    critique.ts           (R5)
    readiness.ts          (R6)
    references.ts         (R6) reference list + BibTeX from stored metadata
    citation-validation.ts
    scholar/              (R7) provider adapters + normalization
  actions/
    projects.ts  sources.ts  notes.ts  synthesis.ts
    outline.ts   draft.ts    review.ts  discovery.ts
  ui/
    research-library.tsx        project-workspace.tsx
    question-coach.tsx          source-list.tsx        source-card.tsx
    add-source-dialog.tsx       literature-matrix.tsx  theme-map.tsx
    gap-analysis.tsx            coverage-warnings.tsx  staleness-banner.tsx
    outline-board.tsx           section-editor.tsx     assist-mode-picker.tsx
    critique-panel.tsx          readiness-panel.tsx    reference-list.tsx
    scholar-search-panel.tsx    (R7)
```

**Cross-feature rule.** `features/research/server/` may not be imported by any
other feature. When `dashboard` needs a project count for its hero card (R0),
that query goes to `src/server/` — the same resolution `progress.ts` already
represents — or the dashboard reads it from a `domain/`-typed function the
research feature exports through an action. Prefer the former.

---

## 2. Constraint one: the transaction pooler

`DATABASE_URL` points at Supabase's transaction pooler. No session outlives a
statement, so interactive `prisma.$transaction(async (tx) => …)` and
`pg_advisory_lock` are both unsafe. This is already why
`features/usage/server/period.ts` and `server/guards/rate-limit.ts` are written
as single conditional statements.

Research hits this in exactly two places:

- **Creating a project from a template** (R4) writes 5–7 `ResearchSection` rows.
  Use `createMany` with `skipDuplicates`, guarded by
  `@@unique([projectId, order])`. Never a read-then-write loop.
- **Reordering sources or sections** rewrites many `position` / `order` values.
  Use the array form of `$transaction` (a batched statement set, not an
  interactive session), or a single `UPDATE … CASE` via `$executeRaw`.

Full guidance and examples: [`data-model.md`](./data-model.md) §7.

---

## 3. Constraint two: the AI budget, and why the map/reduce shape is not optional

The day has **two limits**, and they stop different things:

- `allowanceCredits` — 2,000 a day, token-weighted, written when a student's day
  opens (`usage/server/period.ts`). A new number starts with the next day. Spent,
  every AI request is refused.
- Google's free AI — **450 requests per day for everyone together**, 60 for each
  student, and the day's last 30 only for scanned PDFs. All three are settings
  (`lib/config/env.ts`), under Google's own limits for the key: 500 a day, 15 a
  minute and 250,000 tokens a minute. A refusal for the minute goes to the next
  AI and leaves the day open. Each request is counted before it is sent
  (`usage/server/gemini-day.ts`). Used up, Gemini alone is skipped: anything
  that works from text goes to Groq, then OpenRouter if it is on, in the
  student's preferred order (`lib/ai/turn-attempts.ts`), and only a PDF that
  Gemini has to open itself is refused.

A provider can also be too small for one request: Groq's free tier takes 8,000
tokens. Synthesis and drafting skip it for a pack that does not fit. The project
chat does too, and when no other provider answers it sends Groq fewer **whole**
papers (named ones first, then by the chat selector's score), lists the rest as
not included, and saves the reply with the papers it was really given
(`server/chat-request.ts`). A card is never cut: its findings would be read
under the label of the paper before it.

A student adding twelve papers and synthesising them would, done naively, spend
thirteen of their sixty Gemini requests, twelve of them on reading PDFs. Thirty-odd
students doing that would use up the day for everyone. Research would become the
feature that breaks flashcards.

### The shape

```
ADD SOURCE  ──▶  map: one call per source, over that source alone
                 ──▶ ResearchSource.sourceCard (structured JSON, cached forever)

SYNTHESIZE  ──▶  reduce: one call over the cached CARDS, never the PDFs
                 ──▶ ResearchArtifact

MATRIX / COVERAGE / REFERENCES / OUTLINE SKELETON / READINESS
            ──▶  no call at all. Computed from stored fields.
```

Four properties follow, and each is a requirement:

1. **The reduce step's prompt size is bounded by card count, not paper length.**
   A card is ~1.5–2 kB. Twenty-five cards is ~50 kB, comfortably inside the
   80 kB ceiling `truncateGrounding` enforces. Fifty cards is not — which is
   where `MAX_SOURCES_PER_PROJECT` comes from, not from an arbitrary product
   limit. `source-pack.ts` reuses the water-filling `allocateBudget` approach
   from `features/documents/server/collection-grounding.ts` rather than
   inventing a second one.
2. **Cards are generated from extracted text by default, not from the PDF.**
   `lib/pdf/extraction.ts` already runs at upload and produces structured
   Markdown with headings and tables preserved. A card built from that text can
   be produced by Groq or OpenRouter, spends **zero** Gemini requests, and sets
   `cardDegradedGrounding = true` — which is honest and already has UI for it.
   Gemini's direct PDF read is reserved for sources whose extraction came back
   `INSUFFICIENT`, and even then it is offered as an explicit per-source action
   with the cost stated, never triggered automatically by an upload.
3. **Nothing regenerates implicitly.** Adding a source marks existing artifacts
   stale; it does not re-run synthesis. Staleness is computed on read by
   comparing `ResearchArtifact.sourceIds` against the project's current
   qualifying sources — there is no scheduler in this app, and this needs none.
4. **Who asked decides what it may spend.** Work the student explicitly asked
   for may spend a Gemini request; work that happens behind another action may
   not, and does not retry. **A retry is a second charge for a request nobody
   made.** See below.

### Asked-for work and background work

Property 4 is the rule that decides, for any new generation, which providers
it may reach and how hard it may try. Ask one question: did the student press
something expecting this output?

| | Asked for | Behind another action |
| --- | --- | --- |
| Gemini | May use it, and honours `preferredProvider` | **Never**, however it is configured |
| On failure | Retry once, then fail honestly | Give up silently, return nothing |
| On failure, the student sees | An error naming what to do next | Nothing. The action they asked for succeeded |

The reasoning is not about cost in the abstract; it is about who pays and for
what. Gemini's requests for the day are shared across the whole app, so one
spent on a field the student could type in five seconds is one unavailable
later for a flashcard set they are waiting on. And a student who never
requested an output cannot judge whether a retry is worth their allowance —
so it is not spent on their behalf.

**Metadata extraction is the first instance.** It runs behind an upload,
reading the citation off a paper's first pages. It calls the cheap providers
only, never Gemini, and never twice; on any failure it returns null and the
student sees the form they were always going to fill in.

**Source cards follow the same rule from the other direction.** A card *is*
asked for — it is an explicit per-source action — which is why it may retry
and why the `INSUFFICIENT` escape hatch exists at all. But property 2 still
makes extracted text the default, so the ordinary case spends zero Gemini
requests, and the direct PDF read stays an opt-in that states its cost. The
batch action is the same action many times, and meters each card separately
for the same reason.

The rule cuts against convenience deliberately. It would be easy to make an
upload arrive with a filled-in citation every time by letting extraction fall
back to Gemini. That trade — a saved keystroke now against a broken quiz this
afternoon — is one the student would not choose if asked, and they are not
the one who would notice the connection.

### Estimating and metering

Every AI call goes through `runMetered` from `features/usage/server/meter.ts`,
gated **before** anything is generated, exactly as `generateSummaryAction`
does. The streaming project chat uses `beginMeteredTurn` / `settle` instead, for
the reason the study-partner route does: a 429 must be returned before the
`ReadableStream` opens.

`estimateGeneration` in `features/usage/domain/estimates.ts` is reused as-is for
the map step. The reduce step passes `documentCount` so `scoreComplexity` sees
the fan-in, and `structured: true` because synthesis returns JSON.

Three separate `UsageFeature` values keep the `/settings` breakdown honest —
see [`data-model.md`](./data-model.md) §2.

---

## 4. What is reused, and what must not be rebuilt

| Need | Reuse | Do not build |
| --- | --- | --- |
| Source ingestion | `features/documents/actions/uploads.ts`, `lib/pdf/extraction.ts`, `lib/storage/documents.ts` | A second upload path |
| PDF viewing and text selection | `features/documents/ui/pdf-selectable-viewer.tsx` | A research-specific viewer |
| Highlight → action | `features/study-partner/ui/widget/ask-about-selection.tsx` | A parallel selection widget; extend this one with a "Save as note" action |
| Multi-source grounding | `features/documents/server/collection-grounding.ts` (the `allocateBudget` water-filling and the concurrency helper) | A second budget allocator |
| Provider chain, fallback, labels | `lib/ai/providers`, `lib/ai/provider-order.ts`, `lib/ai/grounding/*` | Any research-only provider logic |
| Refusal on unreadable PDFs | `buildScannedPdfMessage`, `resolveFallbackGrounding` | New refusal copy |
| Streaming chat | `app/api/study-partner/messages/route.ts` and `features/study-partner/server/chain.ts` as the pattern | A second streaming implementation; the research route should be a sibling that shares the chain |
| Auth | `requireOnboardedAppUser()` in actions and pages, `requireApiUser()` in route handlers | Any hand-rolled check |
| Rate limiting | `server/guards/rate-limit.ts` — add `researchSearch` (R7) to `rateLimits` | A second limiter |
| Metering | `runMetered` / `beginMeteredTurn` | Any un-metered provider call |
| Activity | `src/server/progress.ts` — `recordProgressEvent` | A research-specific progress table |
| Account export | `buildExport()` in `app/api/export/route.ts` | — it **must be extended in every phase that adds a model** |
| Account delete | `features/settings/actions/data-privacy.ts` — destructive actions only, no export lives here | — `deleteStudyDataAction` needs a `deleteMany` per new model; `deleteAccountAction` cascades and needs verifying |
| UI primitives | `src/ui/*` — card, badge, dialog, tabs, segmented, empty-state, stat-strip | A second visual system |

The last row of the "do not build" column is the one most likely to be violated:
a research workspace invites a bespoke look, and `PRODUCT.md` principle 5 says
reuse shared components and interaction patterns across surfaces.

---

## 5. Route and navigation shape

- `/research` — project list, sidebar entry between `/documents` and
  `/flashcards`. The sidebar is `src/ui/layout/app-sidebar.tsx`.
- `/research/[projectId]` — one page, phase tabs rendered with
  `src/ui/tabs.tsx`; the active tab is a search param so a reload and a shared
  link land in the same place, and `loading.tsx` covers the transition.
- `/research/[projectId]/sources/[sourceId]` — full-page source read with the
  PDF viewer and the card side by side.
- Non-owned or missing ids resolve through `notFound()`, never a 403, so the
  existence of another student's project is not observable — the rule already
  stated in [`../architecture/security.md`](../architecture/security.md).

The dashboard gains one card: the most recently touched project with its phase
and next step. It reads through `src/server/`, not through
`features/research/server/`.

---

## 6. Failure modes this architecture is designed against

| Failure | Design response |
| --- | --- |
| A student burns the day's Gemini requests adding sources and cannot use the rest of the app | Cards come from extracted text on cheap providers by default; Gemini is opt-in per source |
| Synthesis silently truncates the last three papers | Budget allocation is explicit and the UI names which sources were included |
| A regenerated card loses a student's hand-corrections | `cardEditedAt`, and regeneration asks first — the `Summary` contract |
| A deleted document quietly removes citations from a finished draft | `ResearchSource.documentId` is `SetNull`, and the source drops to `METADATA_ONLY` |
| Ten stale artifacts accumulate and nobody knows which is current | One artifact per kind per project (`@@unique([projectId, kind])`), staleness computed on read |
| A research feature grows its own auth, its own limiter, its own upload path | The reuse table above, enforced in review |
