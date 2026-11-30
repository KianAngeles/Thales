# Research Workspace — Implementation Roadmap (R0–R7)

The detailed build plan. `docs/project-roadmap.md` remains the canonical
project-wide roadmap and carries only a summarised Research milestone that links
here.

**Status: R0–R7 are built.** M1 shipped with its 18 September 2026 manual
pass. R4's partial manual pass was on 21 September 2026, and R5 verification
finished on 22 November 2026. **M2 — Plan and defend your paper** landed with
R6 Review and Export on 22 November 2026 ([#156](https://github.com/KianAngeles/Thales/pull/156)).
**M3 — Scholar search** landed with R7 on 23 November 2026
([#157](https://github.com/KianAngeles/Thales/pull/157)). See §9 for M2 acceptance
and [`testing.md`](./testing.md) for what each pass covered. R0
landed the migration and the domain layer,
owner-scoped queries and actions, the citation-style preference, the `/research`
library with create, rename, archive and delete, the workspace shell with its
six phase tabs, the sidebar entry and dashboard card, the account export and
study-data delete, and the ownership and domain tests.

R1 landed the question coach: an `ADVICE`-level run behind `runMetered`, the
§8 bare author-year backstop, the candidate list with its trade-offs, and the
save-and-edit form for the question, sub-questions, scope, variables and
hypotheses. It also added the one migration it was not planned to need —
`UsageFeature.RESEARCH_WRITING`, see §4. Both Definitions of Done are met.

R2 landed the source library: `ResearchSource` and `ResearchNote` with the
R7 columns shipped early, the derived access tier and its two `CHECK`
constraints, the downgrade trigger that makes §3's SetNull promise true,
the upload path reused rather than rebuilt, cached source cards on cheap
providers with the opt-in Gemini read for scanned PDFs, notes from the
existing selection widget, and the Sources UI with the source detail route.
It amended D7 with a fourth `UsageFeature` (§11). All three Definitions of
Done are met.

R2 was briefly marked complete while six of its Exact features had server
logic and no UI — a citation that could not be confirmed, a source that
could not be removed, no reordering, notes that could not be edited or
deleted, no free-standing notes, and a tier that was never re-derived. An
audit against the tree found them, because the earlier check verified the
Definition of Done sentence and the boundary greps and never read the
Exact features list beside them. **A phase is done when its Exact features
are reachable from the interface, not when its server layer compiles.**

R3 landed synthesis, the M1 release gate. `ResearchArtifact` and the
project chat; the literature matrix, coverage warnings and staleness as
**pure derivations costing no AI call**; one metered Synthesize run
producing themes, contradictions and a gap analysis as three artifacts from
one structured response; and citation closure enforced in
`citation-validation.ts` with a test per §8 rule plus the
`synthesis-hallucinated-citation.json` fixture proving a fabricated
citation is stripped rather than shipped.

**The §6 release gate was driven manually on a real account on 18 September
2026 and met** — eleven qualifying sources produced a matrix with no AI call,
one Synthesize run produced themes, contradictions and a gap analysis with
every finding linked to an uploaded source and none demoted, and a twelfth
source marked the result stale without re-running anything or spending a
credit. **The pass was partial**: the account export check of
`matchesResearchQuestion`, light/dark mode over the Synthesis tab,
scanned-PDF behaviour at add time, and account deletion with a project
present were all left un-run, and the §6 checklist should not be read as
complete. The pass also found three defects the unit tests had passed —
a hole in the citation validator on `theme.name` and `contradiction.summary`,
raw `[Sn]` markers rendering in every prose field but the claim bullets, and
a sub-question coverage check that could never fire. All three are fixed;
the two that are traps rather than typos are written up in
[`grounding-and-citations.md`](./grounding-and-citations.md) §8a and
[`testing.md`](./testing.md) §3a. Cost, measured on the free tier (cards on
Groq; the synthesis run itself was answered by `gemini-2.5-flash`):
~56 credits per source card, 317 for the synthesis run against a 150-250
estimate (issue #101), with an 11-card pack at 6,657 tokens against Groq's
8,000 cap — so **D5's 25-source scope is not reachable on a free provider**.

R4 landed the outline: `ResearchSection` with the `SectionSources` join and
`ResearchNote.sectionId`; a template-driven skeleton created with `createMany`
and `skipDuplicates` at **no AI cost**; one metered call producing every
section's brief together, with regenerating a single brief as the cheaper
default; source **and note** assignment, both with the cross-project rejection;
add, rename, reorder and delete, where deleting closes the order gap it leaves
in the same batch; methodology guidance on the methodology brief; and word
targets apportioned from the template. Briefs degrade to structural-only when
there is no synthesis to ground on, which §7's R3 dependency requires — and
"generic" is keyed on the synthesis rather than on the source cards, so the
pack is not sent at all on such a run and there is nothing to mis-cite. **Mixed grounding is enforced by the
shape of `SectionBrief` rather than by prompt wording** — `purpose` and `avoid`
are template constants no model writes, and `literaturePoints` is the only field
that may carry a claim about the literature, typed as validated claims so an
unanchored sentence is demoted rather than stored as a finding.

**Most of R4's Definition of Done was driven manually on a real account on
21 September 2026 and met** ([`testing.md`](./testing.md) §6a). The skeleton
cost nothing, coverage flags named every unassigned section and source and
updated correctly when sources were assigned, 11 sources across 4 IMRaD
sections generated without a refusal, mixed grounding read correctly on every
slot with no raw `[Sn]` anywhere, reordering and a middle delete both survived
a reload with numbering intact, two sections sharing the name "Appendix"
received distinct briefs, and a hand-edited brief survived a regenerate-all
with overwrite offered as an unchecked opt-in.

**The pass was partial** in four named ways. One is a clause of the Definition
of Done itself: "assigns their eleven sources across it" was not driven — three
sources onto one section were, which verifies the write, its persistence and
the coverage derivation but never takes an outline to full support. The other
three are whole areas: note filing was untestable because the project had no
notes, the generic no-synthesis path was never exercised, and dark mode over
the Outline tab was never walked methodically. §6a lists all four; do not read
the phase as fully covered.

The run cost 189 credits against an 81-credit hold — about 2.3x, below the
3-6x predicted on issue #101 but in the same direction, and logged there as
evidence, which makes that under-estimate a property of the reservation
calculation rather than of the synthesis call. (Corrected 8 October 2026: this
said ~49 and 3.9x. 49 is the old flat default at Groq's provider weight; the
run was answered by Gemini, which gives 81.) #116 fixed the under-estimate and
#101 closed on 8 October 2026; the hold now runs 1.9–2.4x *over* the charge,
which is #126.

The pass found one thing that matters more than the other three together.
**Methodology guidance crosses from advising into deciding, nondeterministically**
— the same project and the same inputs produced "The study design will be
correlational…" on one run and "Choose a research design…" on the next, the
first contradicting the panel's own label, *not a decision made for you*
(issue #107). The type does not catch it, because both runs are the same type;
the validator does not catch it, because both parse and neither cites. It is
written up as a trap in [`testing.md`](./testing.md) §6b: **inside an `ADVICE`
field the boundary between advising and deciding is carried by prompt wording
alone, and a boundary carried by prompt wording is not enforced.**

**#107 and #109 were fixed before R5 started**, in one change. The boundary now
lives in `domain/advice-mood.ts` and holds in two layers: `GuidancePoint`
replaces the flat guidance string with a question, what to weigh, and what the
answer must survive — a shape the violation cannot take — and a
commitment-language check runs beside `validateProse`, retries once on the
stricter preamble, and **drops** the guidance rather than storing it on a
second failure. The same module holds the prompt wording, so the rule that is
asked for and the rule that is enforced cannot drift apart. It is deliberately
a module and not a block inside `server/outline.ts`: R5 generates far more
`ADVICE`-level prose than R4 does, and a boundary re-implemented per feature is
one that holds in some features and not others. #109 was the add-section dialog
never sending the word target its action read; a hand-added section now derives
one from the outline's existing average.

**#108 is decided (D11, §11):** a single section's brief grounds only on that
section's assigned sources, and the whole-outline run keeps the project pack.
The decision was made on 21 September and recorded on 1 October 2026; the
code and the copy #122 had shipped against it were corrected together.
The three unconfirmed UI observations (#110) were checked and closed on
1 October 2026 — none is an app defect.

**Now: R5 — draft** (§8). R5-1 is done: the migration is applied, and
`test/research-draft-sql.test.ts` runs it over rows that predate it. R5-2 is
done: `domain/assist-mode.ts` encodes the preference matrix settled under D4
in §11. R5-3 is done: `researchDraftMode` is read, saved, and set from a
Research section in Settings. R5-4 is built: `server/drafting.ts`
generates for one section from its own sources, and with it come R5-7's
gated actions and R5-12's database-owned `aiFirstUsedAt`, plus the D12
high-water mark `aiStrongestMode` (§11). Its migration was applied on
12 October 2026. R5-5 is done: a section stores citations as stable
`[@sourceId]` markers, never `[Sn]` (grounding-and-citations.md §8b). R5-6 is
done: critique reads the student's text and reports, writes nothing by
construction, and is available in every mode. R5-8 is done: the Draft tab's
section editor shows the student's text and the AI's apart, renders citations
as chips (an unresolved one as unresolved), and saves the student's text as
typed. R5-9 is done: the assist-mode picker shows only the modes the
preference permits, disables the ones a section's sources rule out with the
reason, makes Draft a confirmed per-section choice, and shows each generation's
hold against the day's allowance before it runs. R5-10, the critique panel, is
built as of 12 November 2026: saved-text feedback with source links, named exclusions,
provider/coverage labels and outdated-report detection. Component/action tests pass;
the browser checks finished on 22 November. R5-11, the citation picker, is
built as of 12 November 2026: searches only the project's sources by author, year
or title and inserts stable citations at the cursor without deleting selected
words or saving automatically. Missing sources link to Sources; Escape restores
writing focus. Component tests pass, and both themes were verified in Chrome.
R5-13 is built as of 12 November 2026: successful persisted Structure and Draft
generations record `RESEARCH_SECTION_DRAFTED` and refresh the dashboard. Coach,
critique, mode switches, refused runs and failed writes record no draft event.
Progress-write failures are logged without failing a saved generation. R5-14's
automated verification passed on 12 November 2026 (1,654 tests in 118 files,
typecheck, lint, production build and Prisma validation). The live localhost
checks finished on 22 November, including disposable-account export and
study-data deletion. See [`testing.md`](./testing.md) §6.
**D4 was approved on 2026-09-20 as
recommended, so R5 is not blocked on a decision** — Coach default per section, Draft opt-in per
section, `researchDraftMode` defaulting to `"up_to_draft"` (spelled `"assisted"` before the §11 amendment), provenance recorded in
every mode, and no bulk drafting action. §11 records the terms; R5 implements
them rather than revisiting them.

R4's manual pass is done, so nothing procedural stands before R5 either. Two
things belong in it rather than after it. **#108**, now decided as D11: R5-4's
section drafts ground on the section's assigned sources, through the same
`assembleSectionPack` the single-brief run already uses. And **#107**, because R5 generates
considerably more `ADVICE`-level prose than R4 does, so an unenforced
advising/deciding boundary gets proportionally more expensive to leave open.
A third belongs in it too: **#126**, holds over-reserving 1.9–2.4x. R5-4 and
R5-6 put drafting and critique through the same estimator with different
output shapes, so how a hold sizes output is decided once, with those calls
in view. None of the three blocks the phase starting.

§12 risk 13 is still open. R2, R3 and R4 all shipped hand-written migrations
that no diff can regenerate, and each is verified by executing it against an
ephemeral Postgres (`testing.md` §7) rather than by replaying history, which
remains impossible. R4's own SQL is exercised by
`test/research-section-sql.test.ts`, which also pins the one property that
shapes its server code: the unique index on `(projectId, order)` is **not**
deferrable, so reordering has to park rows on negative orders before writing
their final ones.

| This document owns | Lives elsewhere |
| --- | --- |
| Phasing, per-phase scope, tasks, definition of done, open decisions | Product reasoning → [`research-workspace.md`](./research-workspace.md) |
| | Prisma models and constraints → [`data-model.md`](./data-model.md) |
| | Layering, reuse, AI budget shape → [`architecture.md`](./architecture.md) |
| | Integrity rules → [`grounding-and-citations.md`](./grounding-and-citations.md) |
| | R7 provider design → [`scholar-search.md`](./scholar-search.md) |
| | Test harness and conventions → [`testing.md`](./testing.md) |

Nothing above is repeated below. A phase names the rule it must satisfy and
links to it.

---

## 1. Milestones

| Milestone | Phases | Ships | Usable on its own? |
| --- | --- | --- | --- |
| **M1 — Organize and synthesize your sources** | R0, R1, R2, R3 | Projects, question coach, source library with cached structured reads, literature matrix, themes, contradictions, gaps | **Yes.** This is the first release and the differentiator |
| **M2 — Plan and defend your paper** | R4, R5, R6 | Outline, section briefs, three assist modes with provenance, critique, readiness check, defense questions, reference list, AI-use appendix | Yes, and only meaningful after M1 |
| **M3 — Scholar search** | R7 | Crossref / OpenAlex / Semantic Scholar / arXiv discovery, DOI import, access tiers in the wild | Additive; the app is complete without it |

**Build order is strict within a milestone.** R3 before R2 is impossible — it has
nothing to reduce over. R5 before R4 produces prose with no plan behind it.

Rough sizing, for sequencing rather than estimation: R0 small, R1 small, R2
large, R3 large, R4 medium, R5 large, R6 medium, R7 large.

---

## 2. Obligations every phase carries

Do not restate these in a PR description; do not skip them either.

1. **Extend the account data export.** Any phase that adds a model touches
   **two** files in the same PR: `buildExport()` in `app/api/export/route.ts`,
   which is the JSON export itself, and `deleteStudyDataAction` in
   `features/settings/actions/data-privacy.ts`, which holds the destructive
   actions and no export at all. Extending only the second one leaves a
   student's entire thesis silently missing from their export — the exact
   failure this obligation exists to prevent.
   ([`data-model.md`](./data-model.md) §8)
2. **Verify account deletion still runs** with the new model populated.
   `deleteAccountAction` relies on cascade, so this is a verification rather
   than an edit. This is the exact failure `Document.user` once caused.
3. **Meet the testing bar** in [`testing.md`](./testing.md) §5, including the two
   boundary greps.
4. **Light and dark mode** are first-class states, not a follow-up
   (`PRODUCT.md`).
5. **No new visual system.** Compose from `src/ui/*`.
6. **Every AI call goes through `runMetered` / `beginMeteredTurn`**, gated before
   anything is generated.
7. **Every query filters on `userId` in the `where` clause.**
8. **Update the Progress Tracker row** in `docs/project-roadmap.md` when a phase
   changes state, and the status line at the top of this file.

---

## 3. R0 — Project foundation

### Goal
The smallest thing that proves the surface exists. No AI, no sources, no
generation — a student can create a research project, name it, and see an empty
workspace that tells them what comes next.

### User-facing behavior
`/research` lists the student's projects, newest first, with a create button and
an empty state. Creating one asks for a title, paper type, level, template, and
citation style, then lands on `/research/[projectId]`. The workspace shows six
phase tabs; every tab but Question is an empty state naming its prerequisite.
The sidebar gains a Research entry. The dashboard gains one card showing the most
recently touched project and its next step.

### Exact features
- Project list with create, rename, archive, delete (typed confirmation, matching
  the pattern in `features/settings/ui/data-privacy-rows.tsx`).
- Create dialog: title, `ResearchPaperType`, `ResearchLevel`, `ResearchTemplate`,
  `CitationStyle` (seeded from `UserPreference.researchCitationStyle`).
- Workspace shell with phase tabs, active tab as a search param.
- Phase indicator and a "next step" line driven by `domain/phases.ts`.
- Sidebar nav entry; dashboard card.
- Archive as distinct from delete — a finished thesis should leave the list
  without being destroyed.

### Schema
R0 migration in [`data-model.md`](./data-model.md) §5: `ResearchProject` and its
five enums, `User.researchProjects`, `UserPreference.researchCitationStyle`.

### Work by layer
- **domain** — `types.ts`, `schemas.ts` (create/rename/archive), `phases.ts`,
  `templates.ts` (slot lists only; nothing consumes them until R4),
  `limits.ts` (title length, project cap).
- **server** — `projects.ts`: `listProjects`, `getOwnedProject`,
  `createProject`, `renameProject`, `setArchived`, `deleteProject`.
- **actions** — `projects.ts`, thin: parse → `requireOnboardedAppUser()` →
  delegate → `revalidatePath`.
- **ui** — `research-library.tsx`, `project-card.tsx`, `create-project-dialog.tsx`,
  `project-workspace.tsx`, `phase-tabs.tsx`, `phase-empty-state.tsx`.
- **routes** — `app/(app)/research/page.tsx`, `loading.tsx`,
  `[projectId]/page.tsx`, `[projectId]/loading.tsx`, `[projectId]/not-found.tsx`.

### Reuse
`src/ui/*` primitives — including `src/ui/empty-state.tsx`, which sits at the
top level, not under `ui/app/`; `ui/app/screen-header.tsx`, `page-intro.tsx`,
`cursor-pagination.tsx`; `documents-library.tsx` as the
structural reference for a list page; `app-sidebar.tsx` for the nav entry;
`requireOnboardedAppUser()`.

### New files
As listed under **Work by layer**, plus a dashboard query. It lives in
`features/research/server/` and the dashboard imports it directly, which is
what `features/dashboard/server/snapshot.ts` already does with
`features/quizzes/server/weak-spots` and `features/settings/server/read`. See
§12, risk 12 — the documented cross-feature rule and the code disagree, and
this follows the code rather than making Research the lone exception.

### Dependencies
None.

### AI calls
**None.** R0 makes no provider call of any kind.

### Grounding rules
Not applicable — nothing is generated.

### Error and empty states
- No projects yet → empty state explaining what a research project is, with the
  create action.
- Project not found or owned by someone else → `notFound()`, never a 403.
- Duplicate title → allowed; titles are not unique.
- Every non-Question tab → an empty state naming its prerequisite ("Add sources
  before synthesising").
- Project cap reached → create is disabled with the reason.

### Security and ownership
`requireOnboardedAppUser()` in every action and page. Every query filters on
`userId`. Server Actions are re-checked server-side — a direct POST is reachable
without the form. Archive and delete take the project id from the form and
resolve it owner-scoped before touching it.

### Usage and rate limits
No AI credits. No new rate-limit rule — project creation is a cheap authenticated
write behind an existing session check.

### Testing
Ownership tests for all six `projects.ts` entry points. `phases.ts` next-step
resolution. `templates.ts` slot integrity. Schema validation for the create
form's rejections.

### Definition of Done
A student creates, renames, archives, and deletes a project; the workspace
renders six tabs with honest empty states; the sidebar and dashboard link to it;
project rows appear in the account export; account deletion still works;
`npm test && npm run typecheck && npm run lint && npm run build` passes.

### Explicitly NOT in R0
No AI. No sources. No question fields written. No section rows. No chat. No
export. Templates are defined but unused.

### Tasks
| # | Task |
| --- | --- |
| R0-1 | Add the R0 Prisma migration; run `prisma validate` and `prisma generate` |
| R0-2 | `domain/types.ts`, `schemas.ts`, `limits.ts` |
| R0-3 | `domain/phases.ts` — order, labels, next-step copy + tests |
| R0-4 | `domain/templates.ts` — three template slot lists + tests |
| R0-5 | `server/projects.ts` — six owner-scoped functions |
| R0-6 | `actions/projects.ts` |
| R0-7 | `/research` route + `research-library.tsx` + empty state |
| R0-8 | `create-project-dialog.tsx` |
| R0-9 | `/research/[projectId]` route + `project-workspace.tsx` + `phase-tabs.tsx` |
| R0-10 | Per-tab empty states |
| R0-11 | Sidebar entry in `ui/layout/app-sidebar.tsx` |
| R0-12 | Dashboard card; query in `features/research/server/`, imported directly by the dashboard |
| R0-13 | Archive/delete with typed confirmation |
| R0-14 | Extend `buildExport()` in `app/api/export/route.ts` and `deleteStudyDataAction` in `features/settings/actions/data-privacy.ts`; verify account deletion |
| R0-15 | Ownership and domain tests |
| R0-16 | `UserPreference.researchCitationStyle` plumbing, following `preferredProvider` exactly: the `ResearchCitationStyle` type, `CITATION_STYLE_OPTIONS`, `PREFERENCE_DEFAULTS` and its `satisfies` type, and `normalizeResearchCitationStyle` in `settings/domain/defaults.ts`; the `UserPreferences` type, the resolved defaults, the `select` block and the normalized read in `settings/server/read.ts`. **Not `settings/server/seed.ts`** — that module seeds the appearance cookie (theme, density, reduce-motion) at sign-in and holds no general preference seeding; a citation style is not a per-device rendering concern. Pairs with R0-1: the column is inert until this lands, and R0-2 covers only `features/research/domain/` |

---

## 4. R1 — Question coach

### Goal
Turn a vague topic into a defensible research question. One prompt, no schema
change, high perceived value — and it produces the anchor every later prompt
needs.

### User-facing behavior
The Question tab takes a topic in free text. The coach responds with an
interrogation rather than an answer: what is too broad, what is not measurable,
what is not feasible for one student in one term, and 3–5 candidate refinements
each with its trade-off stated. The student picks or writes their own, then saves
a research question, sub-questions, scope and delimitations, variables, and — for
quantitative work — hypotheses. Everything saved is editable by hand.
Regenerating warns that it overwrites, exactly as summary regeneration does.

### Exact features
- Topic intake with field / paper type / level already on the project.
- Coach generation returning: critique of the topic, 3–5 candidate questions with
  trade-offs, feasibility flags.
- Save-and-edit for research question, sub-questions (2–4, each with a
  rationale), scope and delimitations, variables (IV/DV/mediating), hypotheses
  (null + alternative), all skippable.
- Feasibility warnings for questions needing inaccessible data.
- The coach run kept across a reload, dated, discardable, and flagged when the
  topic it answered is no longer the project's.
- `questionEditedAt` semantics matching `Summary.editedAt`.
- Advancing `phase` to `SOURCES` once a question is saved.

### Schema
One line: `UsageFeature.RESEARCH_WRITING`. Every *column* R1 writes was
created by R0 — the question fields on `ResearchProject` — but the coach run is
metered, and `runMetered` writes a `UsageEntry` whose `feature` is this enum.
There is no unmetered path that still satisfies §2 obligation 6, and filing coach
runs under an existing feature would defeat D7’s reason for splitting them.

Then a second migration: `ResearchProject.coachOutput` and `coachGeneratedAt`.
**The coach run is persisted because losing it is not free.** One run is one of
the eighteen daily requests on the Gemini free tier (§12, risk 1), so a student
who refreshes the tab, or opens it tomorrow, would have to spend another
generation to see candidates they had already paid for. R0 gave the project
columns for the saved question and none for the working state that produces it,
which is a gap in the data model rather than a bug in R1.

A stored proposal must not read as a current one, so: it renders with the time
it was generated, it is cleared when a question is saved from it, it can be
discarded outright, and it carries the topic it answered so the panel can say
when the project has moved on.

R1 was planned as the one phase with no migration. That was drafting optimism
rather than a design decision, and correctness won — twice.
([`data-model.md`](./data-model.md) §5, §3)

### Work by layer
- **domain** — `project-fields.ts` (safe readers for the four Json columns),
  question/sub-question/hypothesis zod schemas, prompt-input shape.
- **server** — `question-coach.ts`: builds the `ADVICE`-level prompt, calls the
  chain, parses structured output; `projects.ts` gains `saveQuestion`.
- **actions** — `question.ts`: `runQuestionCoachAction`, `saveQuestionAction`.
- **ui** — `question-coach.tsx`, `question-candidates.tsx`,
  `question-summary-card.tsx`, `question-editor.tsx`.

### Reuse
The provider chain and `isAnyChatProviderConfigured()`; `runMetered` +
`estimateGeneration`; `summary-editor.tsx` as the edit-in-place reference.

Two entries planned here were not reused, and should not be. `groundingRule()`
expresses a different axis — how far a reply may stray from *an attached
document* — and the coach has none; its rules come from the `ADVICE` level
instead. `generation-provenance.tsx` is typed to the three document artifacts
and its copy is about reading a PDF, so the coach states its own provenance in
the terms that apply to it: the model that answered, and that it read nothing.

### Dependencies
R0.

### AI calls
**One per coach run.** No document is in context, so no PDF is sent and no Gemini
request is required — the chain may answer on any provider. Structured JSON
output.

### Grounding rules
`ADVICE` level ([`grounding-and-citations.md`](./grounding-and-citations.md) §3).
The coach may give process guidance and must not make empirical claims about the
student's field, cite anything, or assert what the literature says. The UI labels
the panel as process guidance. No citation validation is needed because no
citation may appear; the bare author-year regex from §8 runs anyway as a
backstop and fails the generation if it hits.

### Error and empty states
- No topic entered → the coach action is disabled.
- No provider configured → the existing message.
- Usage limit reached → the feature's `{ message }` form state, with the reset
  distance from `formatResetDistance`.
- Model returned unparseable JSON → one retry, then an honest failure that does
  not lose the student's typed topic.
- Question saved but no sub-questions → allowed; the tab shows what is missing
  without blocking.

### Security and ownership
Project resolved owner-scoped before any generation. Topic length capped in
`domain/limits.ts`. Saved fields validated by zod at the action boundary, not
trusted from the client.

### Usage and rate limits
`UsageFeature.RESEARCH_WRITING`. Gated by `runMetered` before the call. No new
rate-limit rule — the daily allowance is the control, and a coach run is one
inexpensive text call.

### Testing
`project-fields.ts` malformed-Json defaults. Coach output parsing, including the
unparseable case. A refusal test proving no provider call when no provider is
configured. A metering test. Ownership on `saveQuestion`.

### Definition of Done
A student goes from a topic sentence to a saved, editable research question with
sub-questions and scope; regeneration warns and preserves nothing silently; the
provider badge is correct; the phase advances.

### Explicitly NOT in R1
No sources. No literature-informed question refinement — the coach knows nothing
about any paper and must not pretend to. No methodology design (that is R4). No
outline.

### Tasks
| # | Task |
| --- | --- |
| R1-1 | `domain/project-fields.ts` + tests |
| R1-2 | zod schemas for question, sub-questions, scope, variables, hypotheses |
| R1-3 | `server/question-coach.ts` — prompt, call, structured parse |
| R1-4 | `server/projects.ts` — `saveQuestion` with `questionEditedAt` semantics |
| R1-5 | `actions/question.ts`, metered |
| R1-6 | `question-coach.tsx` — topic intake and coach output |
| R1-7 | `question-candidates.tsx` — candidates with trade-offs |
| R1-8 | `question-editor.tsx` + `question-summary-card.tsx` |
| R1-9 | Regeneration warning; phase advance to SOURCES |
| R1-10 | Tests: parsing, refusal, metering, ownership |

---

## 5. R2 — Sources

### Goal
The data layer everything downstream consumes: a source library with a cached,
structured, per-source read that makes affordable synthesis possible.

**This is the phase that decides whether R3 is affordable.** Read
[`architecture.md`](./architecture.md) §3 before starting it.

### User-facing behavior
The Sources tab lists the project's sources with triage state, relevance, and an
access badge. Adding a source offers three routes: upload PDFs, add manually
(book, website, interview), or — greyed out with "coming soon" — search
(R7). The upload route takes up to `MAX_SOURCE_UPLOAD_BATCH` files at a time,
since a student arrives with a folder rather than one paper; a batch over that
is refused whole rather than truncated, and one that only partly lands reports
which files did not and why. Each uploaded PDF is extracted immediately;
metadata is auto-filled and shown as *unconfirmed* until the student confirms
it. Generating a source card is an explicit action per source, with a
"generate all missing" that states the cost first. The card shows objective,
method, findings with page anchors, stated limitations, and relevance to
*this project's* question. Selecting text in the PDF offers "Save as note"
alongside the existing "Ask about this". Sources can be
marked TO_READ / READING / READ / EXCLUDED, with a reason required to exclude.

### Exact features
- Add source: PDF upload, manual entry, (search stub).
- Metadata extraction from the first page, always editable, `metadataVerified`
  false until confirmed.
- Access tier derived and displayed, with a plain explanation of what each tier
  can be used for.
- Source card generation — per source and batched — with cost stated.
- Card is editable; editing sets `cardEditedAt` and retires the degraded badge.
- Triage states, relevance rating, exclusion reason.
- Notes: create from selection, from the card, or free-standing; kinds
  QUOTE/PARAPHRASE/IDEA/GAP/QUESTION; a QUOTE requires a source.
- Credibility observations — year, venue, sample size where the card found one,
  and a caution for non-peer-reviewed or dated sources. Observations, never a
  trust score.
- Source detail route with the PDF viewer and card side by side.
- Reordering; source cap enforcement.

### Schema
R2 migration in [`data-model.md`](./data-model.md) §5 — `ResearchSource`,
`ResearchNote`, their enums, `DocumentOrigin.RESEARCH_SOURCE`,
`UsageFeature.RESEARCH_SOURCE_CARD`, `ProgressEventType.RESEARCH_SOURCE_READ`,
and the two hand-written `CHECK` constraints from §6. **The R7 columns
(`access`, `abstract`, `external*`) ship here** — see
[`scholar-search.md`](./scholar-search.md) §11.

### Work by layer
- **domain** — `source-card.ts` (shape + safe reader), source and note schemas,
  `limits.ts` additions (`MAX_SOURCES_PER_PROJECT`, note and card size caps).
- **server** — `sources.ts` (CRUD, triage, ordering), `access-tier.ts` (derives
  the tier — the only place tier is decided), `source-cards.ts` (the map step),
  `notes.ts`, `metadata-extraction.ts`.
- **actions** — `sources.ts`, `notes.ts`.
- **ui** — `source-list.tsx`, `source-row.tsx`, `add-source-dialog.tsx`,
  `manual-source-form.tsx`, `source-card.tsx`, `source-card-editor.tsx`,
  `access-badge.tsx`, `triage-controls.tsx`, `credibility-notes.tsx`,
  `note-list.tsx`, `note-composer.tsx`.
- **routes** — `[projectId]/sources/[sourceId]/page.tsx` + `loading` +
  `not-found`.

### Reuse
The **entire upload path** — `features/documents/actions/uploads.ts`,
`lib/pdf/extraction.ts`, `lib/storage/documents.ts`, content hashing and
deduplication. `pdf-selectable-viewer.tsx` and its lazy wrapper.
`ask-about-selection.tsx`, extended with a second action rather than duplicated.
`resolveFallbackGrounding` and `buildScannedPdfMessage` for the unreadable case.
`recordProgressEvent`. `file-drop-overlay.tsx`, `documents-drop-zone.tsx`.

### Dependencies
R0. R1 is a soft dependency: card generation asks for relevance *to the research
question*, which is much weaker without one. Degrade gracefully — if no question
is saved, omit that field rather than inventing a question.

### AI calls
- **Metadata extraction:** one cheap text call over the first ~2 pages of
  extracted text. Optional — skip entirely if a title can be taken from the PDF
  metadata block, and never block the upload on it.
- **Source card:** one call per source, over **extracted text by default**, on
  whichever provider the chain reaches first. This is the decision that keeps
  Gemini's 18 daily requests intact. A direct Gemini PDF read is offered only for
  sources whose extraction is `INSUFFICIENT`, as an explicit per-source action
  that states it will spend a Gemini request.
- Cards are cached forever and never regenerated implicitly.

### Grounding rules
`SOURCE` level. A card describes one paper and may not compare it to another.
Findings carry page anchors where the extraction preserved them; a finding
without an anchor is still allowed but rendered without one — anchors are not
invented. `cardDegradedGrounding` is set when the card came from extracted text.
`access` is derived, never settable
([`grounding-and-citations.md`](./grounding-and-citations.md) §2).

### Error and empty states
- No sources → empty state explaining the three ways to add one.
- Scanned/image-only PDF → refused **at add time** with
  `buildScannedPdfMessage`; the source is still created at `ABSTRACT_ONLY` or
  `METADATA_ONLY` so the citation survives, and the card action is disabled with
  the reason.
- Extraction pending → the row shows a pending state; card generation is
  disabled, not queued.
- Card generation failed → the source keeps its previous card, if any, and shows
  a retry.
- Upload too large / wrong type → the existing upload errors.
- Duplicate PDF (same content hash) → reuses the existing `Document`, and if that
  document already backs a source in this project, says so rather than creating a
  second row.
- Source cap reached → add is disabled with the count.
- Excluding without a reason → blocked with an inline message.

### Security and ownership
Every source, note, and card query filters on `userId` **directly**, not via the
project relation — the nested-ownership case is the one that gets missed. Storage
paths stay prefixed with the auth user id and are served through short-lived
signed URLs, unchanged from the existing upload path. Manual metadata is
validated and length-capped; `url` and `doi` are stored as text and never
fetched in R2.

### Usage and rate limits
`UsageFeature.RESEARCH_SOURCE_CARD`, one metered turn per card. The batch action
meters each card separately so a mid-batch limit stops cleanly with the completed
cards kept. Uploads reuse the existing `upload` rate limit. Batch card generation
gets a confirmation dialog stating how many calls it will make and what fraction
of the remaining allowance that is — read from the usage snapshot, not guessed.

### Testing
`access-tier.ts` truth table. `source-card.ts` malformed-Json defaults.
Ownership on every source and note entry point, including the nested note case.
A refusal test proving an `INSUFFICIENT` source makes no provider call. Metering
tests including partial batch failure. Duplicate-hash handling. `CHECK`
constraint presence verified by `prisma validate` plus a migration review.

### Definition of Done
A student adds 5 PDFs, gets 5 structured cards without exhausting Gemini's daily
requests, triages them, saves notes from highlights, and sees honest access
badges. A scanned PDF is refused clearly at add time. Sources and notes are in
the account export.

### Explicitly NOT in R2
No cross-source anything — no themes, no comparison, no matrix, no
contradictions. No external search or DOI lookup (columns only, no calls). No
outline, sections, or drafting. No reference list. No PDF fetching from a URL.

### Tasks
| # | Task |
| --- | --- |
| R2-1 | R2 migration incl. R7 columns; append the two `CHECK` constraints; document them in the migration file |
| R2-2 | `domain/source-card.ts` + safe reader + tests |
| R2-3 | `domain/schemas.ts` — source, manual entry, note; `limits.ts` additions |
| R2-4 | `server/access-tier.ts` + full truth-table tests |
| R2-5 | `server/sources.ts` — CRUD, triage, ordering, cap enforcement |
| R2-6 | Wire PDF upload to create `Document` + `ResearchSource` in one flow |
| R2-7 | `server/metadata-extraction.ts` — optional, non-blocking |
| R2-8 | `server/source-cards.ts` — the map step, extracted-text-first |
| R2-9 | Gemini-direct card path for `INSUFFICIENT` sources, opt-in and cost-stated |
| R2-10 | `server/notes.ts` + `actions/notes.ts` |
| R2-11 | Extend `ask-about-selection.tsx` with "Save as note" |
| R2-12 | `actions/sources.ts`, metered |
| R2-13 | `source-list.tsx`, `source-row.tsx`, `access-badge.tsx`, `triage-controls.tsx` |
| R2-14 | `add-source-dialog.tsx` + `manual-source-form.tsx` + disabled search stub |
| R2-15 | `source-card.tsx` + `source-card-editor.tsx` (`cardEditedAt`) |
| R2-16 | `credibility-notes.tsx` |
| R2-17 | Source detail route with viewer + card |
| R2-18 | Batch "generate all missing" with the cost confirmation |
| R2-19 | `RESEARCH_SOURCE_READ` progress event on the TO_READ→READ transition |
| R2-20 | Account export (`buildExport()`) + `deleteStudyDataAction` + deletion check |
| R2-21 | Tests per [`testing.md`](./testing.md) §5 |

---

## 6. R3 — Synthesis

### Goal
The differentiator. Turn cached cards into the cross-source analysis a literature
review is actually assessed on — and do it for one AI call.

### User-facing behavior
The Synthesis tab shows, without any AI call: the literature matrix, coverage
warnings, and which sources qualify. One **Synthesize** action produces themes,
agreements and contradictions, and a gap analysis with a drafted justification of
the study — each claim carrying source chips that link to the source card.
Claims the model could not anchor appear separately and are labelled
interpretations. If the gap found does not match the saved research question, the
tool says so prominently. Adding a source afterwards marks the synthesis stale
with a count, and offers regeneration; it never re-runs by itself. A project chat
grounded on the whole source pack sits alongside.

### Exact features
- **Literature matrix** — sources × (method, sample, findings, limitations,
  relevance), sortable, exportable to CSV. **Zero AI calls.**
- **Coverage warnings** — publication-year skew, single-country or
  single-method concentration, sub-questions with no supporting source,
  sources excluded from analysis and why. **Zero AI calls.**
- **Theme map** — 3–6 named themes, sources under each, and sources under none.
- **Agreements and contradictions** — with candidate explanations for each
  conflict (different populations, eras, measures).
- **Gap analysis** — what the collected literature does not cover, cross-checked
  against the research question, with an explicit mismatch warning.
- **Staleness** — computed on read from `ResearchArtifact.sourceIds`.
- **Project chat** — `PROJECT`-grounded, streaming, a sibling of the
  study-partner route.
- Artifacts are editable; editing sets `editedAt` and regeneration warns.

### Schema
R3 migration: `ResearchArtifact`, `ResearchArtifactKind`,
`UsageFeature.RESEARCH_SYNTHESIS`,
`ProgressEventType.RESEARCH_SYNTHESIS_SAVED`, `ChatSession.researchProjectId` and
`ChatSessionMode.RESEARCH`.

### Work by layer
- **domain** — `synthesis.ts` (claim and artifact shapes + safe readers),
  `matrix.ts` (pure derivation from cards), `coverage.ts` (pure warnings),
  `limits.ts` (`MIN_SYNTHESIS_SOURCES = 3`).
- **server** — `source-pack.ts` (numbered pack + budget allocation),
  `synthesis.ts` (the reduce step), `citation-validation.ts`, `staleness.ts`,
  `research-chat.ts`.
- **actions** — `synthesis.ts`.
- **routes** — `app/api/research/messages/route.ts`.
- **ui** — `literature-matrix.tsx`, `theme-map.tsx`, `contradictions.tsx`,
  `gap-analysis.tsx`, `coverage-warnings.tsx`, `staleness-banner.tsx`,
  `claim-chip.tsx`, `synthesis-panel.tsx`, `research-chat.tsx`.

### Reuse
`collection-grounding.ts`'s `allocateBudget` water-filling and concurrency
helper — extract and share rather than copy. `study-partner/server/chain.ts` and
`app/api/study-partner/messages/route.ts` as the pattern for the streaming route,
including `beginMeteredTurn` before the stream opens. `quiz-score-trend.tsx` and
`stat-strip.tsx` for the matrix and coverage visuals. `generation-provenance.tsx`
for provider and degraded badges. `reply-provider-badge.tsx`.

### Dependencies
R2 (cards). R1 is a real dependency here, not a soft one: the gap analysis
cross-check needs a saved research question. Without one, run the rest and
disable the cross-check with an explanation.

### AI calls
- **One per synthesis run**, over the cached cards. Not per artifact — themes,
  contradictions, and gaps come back in **one structured response** and are
  written as three artifacts. Splitting them would triple the cost for no gain.
- **One per chat turn**, streaming.
- The matrix, coverage warnings, and staleness cost **nothing**.

### Grounding rules
`PROJECT` level, forced to `strict` regardless of `UserPreference.grounding`.
Only `READ` + `FULL_TEXT` sources enter the pack. Every claim carries `[Sn]`
markers validated by `citation-validation.ts`; unanchored claims are demoted to
interpretations; out-of-scope ids are dropped and logged; a bare author-year
fails the generation. Full rules:
[`grounding-and-citations.md`](./grounding-and-citations.md) §§1, 4, 5, 8.

### Error and empty states
- Fewer than 3 qualifying sources → refusal naming how many qualify and why the
  others do not. **No AI call is made.**
- Sources qualifying but missing cards → excluded, listed by name under the
  result.
- All sources `INSUFFICIENT` → the scanned-PDF refusal.
- Structured output failed validation twice → honest failure, previous artifacts
  untouched.
- Stale synthesis → banner with the count and a regenerate action; the existing
  result stays readable.
- No research question → gap cross-check disabled with an explanation.
- Chat asked for a source the project lacks → the assistant says so and offers to
  add it.

### Security and ownership
Pack assembly loads sources in one owner-scoped query; the pack is built from
that result and never from ids supplied by the client. The chat route uses
`requireApiUser(request, { mode: "json" })` and `applyResponseCookies`. The
project id in a chat request is resolved owner-scoped before any context is
assembled. Artifact writes are owner-scoped on the project.

### Usage and rate limits
`RESEARCH_SYNTHESIS` for the reduce step, `CHAT` for chat turns — chat is chat,
and folding it into a research bucket would misreport the breakdown. The chat
route adds the existing `chat` rate limit. Synthesis is gated by `runMetered`
before pack assembly reaches a provider. The synthesize button shows the
estimated cost against the remaining allowance.

### Testing
`matrix.ts` and `coverage.ts` are pure and get thorough tests — they are most of
the tab's value and cost nothing to verify. `citation-validation.ts` gets a test
per rule in §8, including the `synthesis-hallucinated-citation.json` fixture.
`staleness.ts` across added/removed/unchanged. Refusal test proving no provider
call below the threshold. Metering, including the streaming 429-before-stream
case. Ownership on artifacts and pack assembly.

### Definition of Done
Eleven sources produce a matrix with no AI call, and one synthesize run produces
themes, contradictions, and a gap analysis in which **every** finding links to a
source the student uploaded. A fabricated citation in a model response is
demonstrably stripped by the validator (fixture test). Adding a twelfth source
marks the result stale without re-running anything. **This is the M1 release
gate.**

**Met 18 September 2026** (R3-19), on a real account with real providers.
Every clause above was exercised: the matrix built from twelve cards with no
AI call, one run produced 4 themes plus contradictions and a gap analysis with
every finding source-linked and zero claims demoted, and marking the twelfth
source `READ` produced "1 source added since this was generated" with the
three artifacts unchanged word for word and no credits spent.

**What the pass did not cover**, listed here rather than in a commit message
so the next person does not inherit a checklist that looks complete: the
account export check of `matchesResearchQuestion` true/false, light and dark
mode over the Synthesis tab, scanned-PDF behaviour at add time (where a
possible spec/code mismatch is still unresolved), and account deletion with a
project present. Three defects found and fixed during the pass are recorded in
`handoff.md` §1 and, for the two that generalise, in
[`grounding-and-citations.md`](./grounding-and-citations.md) §8a and
[`testing.md`](./testing.md) §3a.

### Explicitly NOT in R3
No outline or sections. No drafting or prose generation of any kind beyond the
gap-justification paragraph. No reference list formatting. No defense questions.
No external sources.

### Tasks
| # | Task |
| --- | --- |
| R3-1 | R3 migration |
| R3-2 | Extract `allocateBudget` + concurrency helper into a shared module; repoint `collection-grounding.ts` at it |
| R3-3 | `server/source-pack.ts` — numbered pack, tier filter, budget, exclusion list |
| R3-4 | `server/citation-validation.ts` + the full rule test set |
| R3-5 | `test/fixtures/research/synthesis-hallucinated-citation.json` |
| R3-6 | `domain/matrix.ts` + tests |
| R3-7 | `domain/coverage.ts` + tests |
| R3-8 | `server/synthesis.ts` — one call, three artifacts |
| R3-9 | `server/staleness.ts` + tests |
| R3-10 | `actions/synthesis.ts`, metered, with the threshold refusal |
| R3-11 | `literature-matrix.tsx` + CSV export |
| R3-12 | `theme-map.tsx`, `contradictions.tsx`, `gap-analysis.tsx`, `claim-chip.tsx` |
| R3-13 | `coverage-warnings.tsx`, `staleness-banner.tsx` |
| R3-14 | Artifact editing with `editedAt` + regeneration warning |
| R3-15 | `app/api/research/messages/route.ts` + `server/research-chat.ts` |
| R3-16 | `research-chat.tsx` with mode label and provider badge |
| R3-17 | `RESEARCH_SYNTHESIS_SAVED` progress event |
| R3-18 | Account export (`buildExport()`) + `deleteStudyDataAction` + deletion check |
| R3-19 | M1 manual verification pass ([`testing.md`](./testing.md) §6) — done 18 September 2026, partial; see the Definition of Done above for the four checks not run |

---

## 7. R4 — Outline

### Goal
Turn synthesis into a writing plan: a section structure, a brief per section, and
sources assigned to the sections they support.

### User-facing behavior
The Outline tab generates a skeleton from the project's template. Each section
carries a brief — what it must accomplish, what it must not contain, a word
target, the argument it needs to land. Sources and notes are assigned to
sections by drag or menu; a section with no assigned source is visibly flagged.
Sections can be added, renamed, reordered, and deleted. Regenerating preserves
student edits by default.

### Exact features
- Template-driven skeleton for IMRaD, five-chapter, and proposal shapes.
- Per-section brief generation.
- Source and note assignment, with unassigned-source and unsupported-section
  flags.
- Add / rename / reorder / delete sections.
- Methodology guidance — design, sampling, instrument, analysis plan, ethics —
  as `ADVICE`-level content on the methodology section's brief.
- Word-target totals against a project target.

### Schema
R4 migration: `ResearchSection`, the `SectionSources` implicit many-to-many,
`ResearchNote.sectionId`.

### Work by layer
- **domain** — `templates.ts` becomes load-bearing; `outline.ts` (brief shape +
  safe reader); assignment-validity helpers.
- **server** — `outline.ts` (skeleton creation via `createMany`, brief
  generation, reordering), `sections.ts`.
- **actions** — `outline.ts`.
- **ui** — `outline-board.tsx`, `section-row.tsx`, `section-brief-card.tsx`,
  `source-assignment.tsx`, `unassigned-warnings.tsx`.

### Reuse
`ui/menu.tsx`, `ui/segmented.tsx`, `ui/tabs.tsx`; `quiz-questions-editor.tsx` as
the reference for an ordered, editable, reorderable list with server-persisted
positions.

### Dependencies
R0, R1 (the question), R3 (briefs are much stronger with themes and gaps; degrade
to a generic brief and say so when synthesis is absent).

### AI calls
**One per outline generation** covering all sections' briefs in a single
structured response. Not one per section. Regenerating a single section's brief
is a second call, grounded only on that section's assigned sources (D11, #108),
so its size follows how many are assigned.

### Grounding rules
Mixed and explicitly separated. Structural guidance is `ADVICE`. Any brief
sentence referring to what the literature says is `PROJECT`-grounded and carries
`[Sn]` markers through the same validator. A brief must never assert a finding
without a marker.

### Error and empty states
- No synthesis yet → generation is allowed, with a banner saying briefs will be
  generic.
- No question → blocked, pointing at the Question tab.
- Section with no sources → an inline flag, never a blocking error.
- Reorder conflict (double submit) → resolved by the unique constraint; the UI
  re-reads rather than erroring.
- Deleting a section with notes → confirm, and explain the notes survive.

### Security and ownership
Section and assignment writes resolve the project owner-scoped first; assignment
verifies both the section and the source belong to the same project **and** the
same user. Skeleton creation uses `createMany` with `skipDuplicates` — never an
interactive transaction ([`architecture.md`](./architecture.md) §2).

### Usage and rate limits
`RESEARCH_WRITING`. No new rate-limit rule.

### Testing
`templates.ts` for each template. Brief safe-reader. Ordering invariants under
concurrent reorder. Assignment cross-project rejection (a source from project A
cannot be assigned to a section in project B). `createMany` idempotency.

### Definition of Done
A student generates a five-chapter or IMRaD outline with briefs, assigns their
eleven sources across it, and can see at a glance which sections have no support.
Reordering survives a reload.

**Verified on a real account on 21 September 2026, except the assignment
clause.** Generation, the at-a-glance support flags and reorder-survives-reload
were all driven and met. "Assigns their eleven sources across it" was not:
three sources onto one section were, which exercises the write, its persistence
and the coverage derivation without ever taking the outline to full support
([`testing.md`](./testing.md) §6a). The eleven-source number recorded elsewhere
in that section is the brief-generation pack, which #108 established was
independent of assignment at the time — the two must not be read as one
result. (Since D11, a single-section brief does follow assignment; the
whole-outline run still does not.) **Finishing
this clause is the cheapest outstanding verification R4 has**, and it needs no
new project.

The pass ran on IMRaD rather than five-chapter, which matters for a second
reason: 11 sources across 4 IMRaD sections fit inside the request budget, so
the pre-flight refusal added in #105 never fired. The overflow it exists for
was predicted at **five** sections, so five-chapter is the shape that exercises
it. Anyone re-running this by hand on IMRaD will conclude the pre-flight does
nothing.

### Explicitly NOT in R4
No prose. No drafting. No critique. No reference list. `studentContent` and
`aiContent` columns are not written by R4.

### Tasks
| # | Task |
| --- | --- |
| R4-1 | R4 migration |
| R4-2 | Flesh out `domain/templates.ts` for all three shapes + tests |
| R4-3 | `domain/outline.ts` — brief shape + safe reader |
| R4-4 | `server/outline.ts` — `createMany` skeleton creation |
| R4-5 | `server/outline.ts` — brief generation, one call, validated |
| R4-6 | `server/sections.ts` — add/rename/reorder/delete |
| R4-7 | Source and note assignment with cross-project checks |
| R4-8 | `actions/outline.ts`, metered |
| R4-9 | `outline-board.tsx` + `section-row.tsx` with reordering |
| R4-10 | `section-brief-card.tsx` with edit-in-place |
| R4-11 | `source-assignment.tsx` + `unassigned-warnings.tsx` |
| R4-12 | Methodology guidance on the methodology brief |
| R4-13 | Account export (`buildExport()`) + `deleteStudyDataAction` + deletion check |
| R4-14 | Tests |
| R4-15 | R4 manual verification pass ([`testing.md`](./testing.md) §6a) — done 21 September 2026, **partial**; the Definition of Done's own assignment clause (all eleven sources distributed across the outline) plus note filing, the generic no-synthesis path and a dark-mode walk of the Outline tab were not covered |

All fourteen build tasks landed, and R4-15 closed most of the gap R3 had to
close separately: the Definition of Done above is now verified in the product
as well as in the suite, driven manually on a real account on 21 September 2026
and met apart from its assignment clause, recorded in
[`testing.md`](./testing.md) §6a. **The pass was partial** in four ways — the
full eleven-source distribution, note filing, the generic no-synthesis path,
and a methodical dark-mode walk of the Outline tab were all left un-run, and
§6a names them rather than letting the checklist imply coverage it does not
have. Four issues came out of it — #107, #108, #109, #110 — none fixed, and
#107 is the one to read first.

---

## 8. R5 — Draft

### Goal
Help a student write their own paper. The integrity work concentrates here; this
phase must not be rushed.

### User-facing behavior
Each section opens an editor. The assist mode is chosen per section and defaults
to **Coach** — questions and prompts only, no prose. **Structure** produces topic
sentences and a paragraph plan. **Draft** produces prose, visibly marked as AI
written, and is opt-in per section and gated by a settings preference. Student
text and AI text are stored and displayed distinguishably. A critique pass reads
what the student wrote and reports unsupported claims, mismatched citations,
missing topic sentences, hedging, and tense drift. Citation insertion offers only
the project's own sources; asking for one the project lacks produces a refusal
and an offer to add it.

### Exact features
- Section editor with `studentContent` / `aiContent` separation.
- Three assist modes, per section, recorded on the row.
- Mode gating from `UserPreference.researchDraftMode` (`coach_only` /
  `up_to_structure` / `up_to_draft` — renamed from `coach` / `off` / `assisted`,
  §11).
- Critique pass, available in every mode, that never writes to content.
- Citation insertion from the project's sources only.
- `aiFirstUsedAt`, set once, never cleared.
- Word count against target.
- `RESEARCH_SECTION_DRAFTED` progress event.

### Schema
R5 migration: `DraftAssistMode`, the `ResearchSection` draft columns,
`UserPreference.researchDraftMode`, `ProgressEventType.RESEARCH_SECTION_DRAFTED`.
`UsageFeature.RESEARCH_WRITING` is **not** here — R1 added it, because R1 is the
first phase that generates prose.

### Work by layer
- **domain** — `assist-mode.ts` (which modes a preference permits — pure and
  well tested), critique-result shape, draft-request schema.
- **server** — `drafting.ts`, `critique.ts`; `citation-validation.ts` extended to
  prose markers.
- **actions** — `draft.ts`.
- **ui** — `section-editor.tsx`, `assist-mode-picker.tsx`,
  `ai-content-block.tsx`, `critique-panel.tsx`, `citation-picker.tsx`.
- **settings** — a Study/Research row for `researchDraftMode` in
  `features/settings/ui/sections/`.

### Reuse
`summary-editor.tsx` for edit-in-place; `react-markdown` + `remark-gfm` for
rendering, already dependencies; `quiz-questions-editor.tsx` for a long editable
form with per-field errors; `settings-controls.tsx` and
`settings-primitives.tsx` for the new preference row; `copy-message-button.tsx`.

### Dependencies
R4 (sections and briefs), R3 (sources in scope for a section), R2 (the sources
themselves).

### AI calls
One per generation, scoped to **one section** and the sources assigned to it —
never the whole project. One per critique pass. Both are `RESEARCH_WRITING`.

### Grounding rules
Section-scoped `PROJECT` grounding: the pack is the sources assigned to that
section, and the model may cite nothing else. All of
[`grounding-and-citations.md`](./grounding-and-citations.md) §7 applies —
particularly that `COACH` output is chat and never becomes section content, and
that critique never writes.

### Error and empty states
- `researchDraftMode = "up_to_structure"` (or `"coach_only"`) → the Draft mode is absent from the picker, with a
  line explaining where to change it.
- Section with no assigned sources → Structure and Draft are disabled with the
  reason; Coach and critique still work.
- Citation requested that the project lacks → refusal + "add this source".
- Validation rejected the generation twice → honest failure; nothing is written.
- Empty `studentContent` → critique is disabled rather than critiquing nothing.
- Draft generation into a section that already has `aiContent` → confirm before
  overwriting.

### Security and ownership
Section resolved owner-scoped; assigned sources re-resolved from the database
rather than from the request. The mode gate is re-checked **server-side** — a
client that posts `mode: "DRAFT"` while the preference says `up_to_structure` is refused. A
Server Action is a public endpoint.

### Usage and rate limits
`RESEARCH_WRITING`. Consider a per-user rate limit here if drafting proves easy
to loop; the daily allowance is the primary control and may be sufficient.

### Testing
`assist-mode.ts` permission matrix, exhaustively. Server-side mode-gate rejection.
Provenance: `aiFirstUsedAt` sets once and never clears across edit,
regenerate, and mode change. Critique never mutates content. Prose citation
validation including the bare author-year backstop. Ownership on section and
source resolution.

### Definition of Done
A student drafts a section in Coach mode without the model writing a sentence for
them; switching to Draft produces prose that is visibly marked and separately
stored; every inserted citation resolves to one of their own sources; the
critique pass finds a real unsupported claim in a real paragraph.

### Explicitly NOT in R5
No readiness check, defense questions, reference list, or export — all R6. No
whole-paper generation, ever: generation is section-scoped by construction, and
a "draft my whole paper" action must not exist.

### Tasks
| # | Task |
| --- | --- |
| R5-1 | R5 migration |
| R5-2 | `domain/assist-mode.ts` + exhaustive tests |
| R5-3 | `UserPreference.researchDraftMode` + settings row |
| R5-4 | `server/drafting.ts` — section-scoped pack via the existing `assembleSectionPack` (D11; do not build a second one), mode-specific prompts. **Built 10 October 2026**, with `server/section-draft.ts` as the one writer of the draft columns |
| R5-5 | Extend `citation-validation.ts` to prose markers + tests. **Built 15 October 2026**: `validateSectionProse` (model prose to stable `[@sourceId]`, forged markers removed) and `classifySectionCitations` (the student's text classified, never changed). See grounding-and-citations.md §8b |
| R5-6 | `server/critique.ts` — read-only by construction. **Built 15 October 2026**, with `actions/critique.ts`. No database access, no writer imported, and a frozen report with no content-shaped field that the section writer refuses. It reports unsupported claims, citation mismatches, missing topic sentences, hedging and tense drift, and its citation half is R5-5's `classifySectionCitations` and `findBareCitations`. Available in every mode, refused on empty text before metering |
| R5-7 | `actions/draft.ts` with the server-side mode gate. **Built with R5-4**: generate and mode-switch actions, both gated |
| R5-8 | `section-editor.tsx` with two-column storage. **Built 15 October 2026**, with `draft-tab.tsx`, `actions/section-text.ts` and `domain/section-text.ts`. The student's text is editable under "Your writing"; the AI's is read-only under "Written by AI", in its own panel, with its mode and first-use date. Citations render by what they resolve to, through `segmentSectionText` (lossless) and `classifySectionCitations` (moved here from the server validator, so the editor and critique share one rule). The student's text is saved exactly as typed, only over the text the editor started from. The word count is the student's words only |
| R5-9 | `assist-mode-picker.tsx` + `ai-content-block.tsx`. **Built 15 October 2026**, with `server/draft-assist.ts`. The picker draws R5-2's `offeredModes` as computed on the server for the open section: a mode the preference excludes is absent (a line names the setting and links to Settings), a mode the section's sources rule out is shown disabled with `unavailableReason`, the same sentence the server gate now refuses with. A plain open starts in Coach, and an available handoff mode preselects that mode for the visit. Draft switches on through confirmation. The cost line is `generationEstimate`, the function the action meters with, over the same `draftInputFor` input. `ai-content-block.tsx` is R5-8's AI column, extracted unchanged |
| R5-10 | `critique-panel.tsx`. **Built 12 November 2026**: reachable below the Draft editor in every assistance mode, including when drafting is unavailable. Runs against saved student writing; empty, unsaved and saving sections are disabled with a reason. Shows finding types, paragraph locations, the student's quoted words, source-linked notes, provider/model and source-card coverage. Feedback is marked outdated when the writing changes, including edits during a run; an unseen save from another tab is refused before metering. Pending, retryable errors and an honest zero-findings state are covered by component/action tests. Neither writing column is modified. Verified in Chrome on 22 November 2026 |
| R5-11 | `citation-picker.tsx` — **Built 12 November 2026.** Inline picker in Write view searches only the existing project source list by author, year and full title, including disambiguation of sources sharing an author/year. Inserts stable `[@sourceId]` markers at the cursor or after selected words, preserving the text and returning focus to writing. No automatic save, source assignment, AI call or AI-column mutation. Empty projects and unmatched searches explain that a source must be added first and link to Sources. Escape/cancel returns focus without editing. Component tests cover insertion positions, selected-text preservation, search, empty/missing sources, saved markers and source-chip rendering. Verified in Chrome on 22 November 2026 |
| R5-12 | `aiFirstUsedAt` provenance + tests. **Built with R5-4**, owned by a database trigger (`data-model.md` §6) |
| R5-13 | `RESEARCH_SECTION_DRAFTED` progress event — **Built 12 November 2026.** Recorded once after each successful persisted Structure/Draft generation, including regeneration, through the shared progress writer. Counts under the existing "any" streak classification, never "review". Coach, critique, mode changes, refusals and failed writes create no draft event. Progress bookkeeping failures are logged and do not fail saved prose; the dashboard is revalidated. Action tests cover successful writes, ordering, regeneration, exclusions and failure isolation |
| R5-14 | **Complete 22 November 2026.** The full suite, typecheck, lint, production build and Prisma schema validation passed on 12 November. The localhost pass covered live generation, provenance, citations, critique, browser reflow, charges, streaks, and disposable-account export and study-data deletion. See [verification notes](./testing.md#r5-14-verification--completed-22-november-2026) |

---

## 9. R6 — Review and export

### Goal
Close the loop. Make the work checkable, defensible, and exportable — and make
the AI-use disclosure a feature the student wants.

### User-facing behavior
The Review tab reports readiness: sections against their briefs, empty sections,
unused sources, sub-questions never addressed, and a methodology that cannot
answer the question as stated. A defense question generator produces 10–15
panel-style questions grouped by what they attack, each pointing at the weak
section. The reference list renders in the project's citation style from stored
metadata, marking unverified entries, and exports as BibTeX. An optional AI-use
appendix states which sections used which assistance. The project exports as
Markdown.

### Exact features
- Readiness report (mostly deterministic; one AI call for the qualitative half).
- Defense questions, grouped and section-linked.
- Reference list in APA7 / MLA9 / IEEE / Chicago, generated from stored fields.
- BibTeX export.
- AI-use appendix, generated from columns with **no AI call**. It reads
  `aiStrongestMode`, never `aiContentMode` (D12): the current mode can be weaker
  than what was used, and a draft regenerated as Structure was still drafted.
  It states its own scope in its output: coaching is not recorded (D12).
- Project export: Markdown always; DOCX via the existing docx tooling if present,
  otherwise Markdown only.

### Schema
**None.** `READINESS_REPORT` and `DEFENSE_QUESTIONS` are `ResearchArtifactKind`
values added in R3.

### Work by layer
- **domain** — `citation-format.ts` (pure, heavily tested), `bibtex.ts`,
  `readiness.ts` (the deterministic checks), `ai-use-appendix.ts`.
- **server** — `readiness.ts` (the qualitative half), `references.ts`,
  `export.ts`.
- **actions** — `review.ts`.
- **routes** — `app/api/research/[projectId]/export/route.ts`.
- **ui** — `readiness-panel.tsx`, `defense-questions.tsx`,
  `reference-list.tsx`, `ai-use-appendix.tsx`, `export-dialog.tsx`.

### Reuse
`app/api/documents/[documentId]/export/route.ts` and `app/api/export/route.ts`
as the export pattern, including the `export` rate limit. `requireApiUser` with
`mode: "redirect"` for a browser-navigated download.

### Dependencies
R2 (metadata), R3 (synthesis for readiness), R4 (sections and briefs), R5
(provenance columns for the appendix).

### AI calls
One for the qualitative readiness pass and defense questions **combined** — they
read the same material and splitting them doubles the cost. The reference list,
BibTeX, AI-use appendix, and the deterministic readiness checks cost nothing.

### Grounding rules
Defense questions are `PROJECT`-grounded and may reference sources by `[Sn]`.
The reference list is generated **only** from stored fields and never from a
model — this is absolute
([`grounding-and-citations.md`](./grounding-and-citations.md) §1, and
[`scholar-search.md`](./scholar-search.md) §11 item 9). Unverified metadata
renders differently from verified.

### Error and empty states
- Nothing drafted → readiness reports structural checks only and says so.
- No sources → the reference list is an empty state, not an error.
- Missing metadata on a source → the entry renders with the gap visible
  (`[no year]`) and links to fix it. Never invented.
- Export with an empty project → allowed; produces a near-empty document rather
  than an error.
- DOCX tooling unavailable → offer Markdown and say why.

### Security and ownership
The export route uses `requireApiUser` and resolves the project owner-scoped.
Personal data never enters a URL or query string. The export is rate limited on
the existing `export` rule.

### Usage and rate limits
`RESEARCH_WRITING` for the combined readiness/defense call. Export reuses the
`export` rate limit — this is a multi-query read over a whole project, exactly
the shape that rule exists for.

### Testing
`citation-format.ts` gets the largest test set in the feature: every style ×
every author-count edge × missing-field cases. `bibtex.ts` escaping.
`readiness.ts` deterministic checks. `ai-use-appendix.ts` truthfulness — given
known column values, the appendix must state exactly what happened. Export route
ownership.

### Definition of Done
**M2 release gate.** In the Review tab, the readiness report finds a real
gap. The Markdown download contains only the paper, its reference list in the
required citation style, and the AI-use appendix when selected. The appendix
accurately records historical Draft assistance after a section is regenerated
as Structure. DOCX is outside the gate (see `docs/research/roadmap.md` §9).

The signed-in localhost pass on 22 November 2026 found a methodology gap in
Review, checked the APA 7 references in the Markdown download, and verified
the appendix against a fixture with Draft followed by Structure. The signed-in
M2 release-candidate acceptance check was completed on localhost on
30 November 2026. It covered one project, verifying Review gaps, APA 7
Markdown, and historical Draft provenance after a Structure regeneration.
M3 deployment verification remains pending.
See [`testing.md`](./testing.md#m2-release-candidate-acceptance--30-november-2026)
for the scope.

### Explicitly NOT in R6
No submission, sharing, or collaboration. No plagiarism or AI-detection scoring.
No citation-style customisation beyond the four. No external sources.

### Tasks
| # | Task |
| --- | --- |
| R6-1 | `domain/citation-format.ts` + the full test matrix |
| R6-2 | `domain/bibtex.ts` + escaping tests |
| R6-3 | `domain/readiness.ts` — deterministic checks + tests |
| R6-4 | `domain/ai-use-appendix.ts` + truthfulness tests. Reads `aiStrongestMode` and `aiFirstUsedAt`, never `aiContentMode` (D12) — include the case of a draft regenerated as Structure. **The output must end with, verbatim: "This appendix covers only text the AI wrote into the paper; coaching — questions and prompts that produced no text — is not recorded."** Test that it appears in every appendix, including one where no section used AI assistance (D12) |
| R6-5 | `server/readiness.ts` — one combined AI call |
| R6-6 | `server/references.ts` |
| R6-7 | `server/export.ts` — Markdown, DOCX where available |
| R6-8 | Export route with `requireApiUser` + rate limit |
| R6-9 | `readiness-panel.tsx` + `defense-questions.tsx` |
| R6-10 | `reference-list.tsx` with verified/unverified treatment |
| R6-11 | `ai-use-appendix.tsx` + `export-dialog.tsx` |
| R6-12 | M2 manual verification pass |

---

## 10. R7 — Scholar search

Designed in full in [`scholar-search.md`](./scholar-search.md). Summarised here
for phase parity only; that document is the source of truth.

**Goal.** Search Crossref, OpenAlex, Semantic Scholar, and arXiv from inside a
project; import results with registry-verified metadata; be honest about what
Thales can actually read.

**Behavior.** A search panel in the Sources tab with filters and cursor
pagination; results carry an access badge; import at whatever tier is achievable;
DOI paste for a known reading list; duplicates flagged; open-access PDFs
optionally fetched, validated, stored, and extracted — and only then promoted to
`FULL_TEXT`.

**Schema.** `ScholarCacheEntry` only. Every `ResearchSource` column R7 needs
shipped in R2.

**Dependencies.** R2 (sources, tiers, manual entry, DOI index). Independent of
R3–R6.

**AI calls.** None. Discovery is not an AI feature.

**Grounding.** [`scholar-search.md`](./scholar-search.md) §2 — only `FULL_TEXT`
enters synthesis, and tier is derived from what was obtained.

**Usage and rate limits.** No AI credits. Three new rules —
`researchSearch`, `researchImport`, `researchPdfFetch` — plus per-provider
concurrency caps and a 24 h / 30 day cache. §§8–9.

**Security.** All provider calls are server-side (the production CSP blocks
browser calls to these hosts with no visible error). PDF fetching is an SSRF
boundary and is validated per §10.

**Testing.** Adapters against recorded fixtures, never live APIs. Normalization
edge cases — inverted-index abstracts, nested Crossref dates, unsplit author
names. Deduplication across all three tiers.

**Not in R7.** No full-text search, no paywall circumvention, no recommender, no
institutional link resolvers.

**Tasks.** R7-1 cache model and sweep · R7-2 `scholar/normalize.ts` + fixtures ·
R7-3 OpenAlex adapter · R7-4 Crossref adapter + DOI lookup · R7-5 arXiv adapter ·
R7-6 Semantic Scholar enrichment · R7-7 provider ordering and fallback ·
R7-8 search route with rate limits · R7-9 deduplication · R7-10 search panel UI ·
R7-11 import at tier · R7-12 DOI paste import · R7-13 validated OA PDF fetch ·
R7-14 upload↔discovered merge · R7-15 tests.

---

## 11. Open decisions

Recommendations are made for all of them. **None remains open.** D1, D5 and D6
were approved on 2026-09-05 and D4 on 2026-09-20; their recommendations are now
the decision. The rest are engineering calls, recorded so nobody relitigates
them mid-build.

An approved row is settled. Reopening one is a new decision with its own
reasoning, not a re-reading of this table.

**D4's approval is what R5 was waiting on, and the terms it settles are now
requirements rather than proposals:**

1. `UserPreference.researchDraftMode` defaults to **`"assisted"`**. *(Spelled
   `"up_to_draft"` since the 9 October 2026 amendment below. Same default, new
   name.)*
2. **Coach is the default mode for every section** — not per project, not
   remembered from the last section drafted.
3. **Draft is opt-in per section.** Choosing it once does not enable it for the
   next section.
4. **Provenance is recorded regardless of which mode produced the prose.**
   Per §7 of [`grounding-and-citations.md`](./grounding-and-citations.md),
   `aiFirstUsedAt` is stamped when `aiContent` first becomes non-empty and
   survives later changes. `aiStrongestMode` records the strongest mode that
   wrote prose into the section. Coach writes no prose. The editor keeps the
   selected mode for the current visit and leaves the legacy `assistMode`
   column unused.
5. There is **never a "draft my whole paper" action** — no bulk drafting
   surface, and no action that drafts a section the student did not open.

Term 5 is the one to hold onto under pressure, because it is the only one a
later convenience request would read as arbitrary. It is not: a paper drafted
section by section is a paper a student opened section by section, and the
appendix in R6 can only be honest about work that happened that way.

**What each preference permits — settled 9 October 2026.** D4 named three
values but never said what `coach` allowed, which is exactly what R5-2
encodes. It was settled as the most literal reading of "`off` → Draft absent".
The values were then renamed the same day (the amendment below):

| Stored value | Was | Settings label | Coach | Structure | Draft | What it means to a student |
| --- | --- | --- | --- | --- | --- | --- |
| `coach_only` | `coach` | Coach only | ✓ | — | — | The AI asks questions and points out gaps. It writes nothing into the paper |
| `up_to_structure` | `off` | Up to Structure | ✓ | ✓ | — | Also topic sentences and paragraph plans to write from. Never full paragraphs |
| `up_to_draft` (default) | `assisted` | Up to Draft | ✓ | ✓ | ✓, opted into per section | Also full paragraphs, marked as AI-written, switched on one section at a time |

In every case, a section with no assigned source loses Structure and Draft.
They are shown disabled, with the reason. A mode the preference excludes is not
shown at all. Critique is not a mode and is available under all three. Encoded,
and tested exhaustively, in `domain/assist-mode.ts`. The settings labels live
in `RESEARCH_DRAFT_MODE_OPTIONS` (`settings/domain/defaults.ts`), strictest
first, and a test holds them to this matrix.

**Two cases that must never resolve to the same value:**

- **No preference row.** The student never chose, so they get the default,
  `up_to_draft` (`PREFERENCE_DEFAULTS`).
- **A row holding a value the code does not recognise.** Something is wrong:
  a hand edit, a pre-rename spelling such as `assisted`, or a value from a
  later release. It falls to `coach_only`, the safest rung
  (`normalizeResearchDraftMode`, and again in `assist-mode.ts`).

Every other preference normalizer falls back to its default. This one
deliberately does not.

**Amendment to D4 — the value names, 9 October 2026.** D4 was approved with
the vocabulary `coach` / `assisted` / `off`, default `assisted`. The code uses
`coach_only` / `up_to_structure` / `up_to_draft`, default `up_to_draft`. **This
is a rename, not drift.** The old names did not read in order: `off` turned off
*full drafting*, not the AI, so it was the middle rung, and it was misread as
the strictest during R5-2's review. Each value now names what it permits and
matches its settings label word for word, so a student reading the settings page
and a developer reading the database see the same thing.

Nothing of substance changed. The permissions above, the default being the most
permissive rung, Draft being opt-in per section, provenance in every mode, and
there never being a whole-paper action are all D4 as approved. Migration
`20261009120000_rename_research_draft_mode_values` changed the column default
and mapped each old value to its new name. Every row then held `assisted`, and
nothing had yet written the column, so it was free. It was applied on
9 October 2026.

| # | Decision | Recommendation | Status |
| --- | --- | --- | --- |
| **D1** | Do research sources appear in the main `/documents` library? | **No by default.** They get `DocumentOrigin.RESEARCH_SOURCE` and are hidden from `/documents` behind a "Show research sources" filter, with the owning project named on each. Forty papers would otherwise bury a student's actual study material. They remain fully usable — a source can still be summarised and quizzed from its own detail page. | **Approved** (R2) |
| **D2** | Default citation style | **APA7**, as a per-project column seeded from `UserPreference.researchCitationStyle`. Per-project, not global: a student may have different requirements per class. | Recommended — proceed |
| **D3** | Which section templates ship | **All three**, as data: IMRaD, five-chapter, and proposal (Chapters 1–3). Default **IMRaD**, chosen at project creation and changeable while the outline is empty. | Recommended — proceed |
| **D4** | How hard is Draft mode gated? | **Coach is the default for every section. Draft is opt-in per section**, and `UserPreference.researchDraftMode` (`coach` / `assisted` / `off`, default `assisted`) decides whether it is offered at all. Provenance is recorded regardless, and there is never a "draft my whole paper" action. This is a values call, not a technical one, and it is the decision that most determines whether Thales is a study tool or a cheating tool. | **Approved** (2026-09-20), as recommended. **Amended 2026-10-09:** the values are now `coach_only` / `up_to_structure` / `up_to_draft`, default `up_to_draft`. A rename only — see the amendment above this table. R5 is unblocked |
| **D5** | Per-project source cap | **25 for synthesis participation, 50 stored.** 25 is a consequence, not a product limit: a cached source card is ~1.5–2 kB, so 25 of them is ~50 kB, inside the 80 kB ceiling `truncateGrounding` enforces — and 50 cards is not ([`architecture.md`](./architecture.md) §3). Synthesis quality degrades past it anyway. Above 25 the student chooses which sources are in scope. Changing the ceiling, the card size, or what a card holds changes this number; nothing else should. | **Approved** (R2) |
| **D6** | Does research activity light the study streak? | **Yes**, via three new `ProgressEventType` values, counting under `streakCountsAs = "any"` but **not** under `"review"` — research is study, but it is not review, and silently changing what `"review"` means would rewrite streaks students already earned. | **Approved** (R2) |
| **D7** | One `UsageFeature.RESEARCH` or several? | **Four**, amended from three during R2: `RESEARCH_SOURCE_CARD`, `RESEARCH_SOURCE_METADATA`, `RESEARCH_SYNTHESIS`, `RESEARCH_WRITING`. Matches the existing split of `QUIZ` / `COLLECTION_QUIZ` / `REMEDIATION_FLASHCARDS`, and the `/settings` breakdown is only useful if it names what was expensive. See the amendment note below. | Recommended — proceed |
| **D8** | Can a project reuse an existing `Collection`? | **No coupling in v1.** A project owns its sources. Linking the two creates a many-to-many between two organisational systems with different lifecycles, for a convenience a student gets anyway by uploading the PDF (content hashing dedupes the storage). | Recommended — proceed |
| **D9** | Are source cards generated automatically on upload? | **No — explicit per source, plus a cost-stated batch action.** Automatic generation would spend the daily allowance on sources the student has not decided to keep. | Recommended — proceed |
| **D10** | Does the project chat share the study-partner sidebar? | **No.** `RESEARCH` sessions are listed inside their project, not in the global chat list, for the same reason widget sessions are excluded — a project's threads belong to the project. | Recommended — proceed |
| **D11** | What does a single section's brief ground on? (#108) | **Per-section scoping.** "Write/Regenerate this brief" grounds **only** on that section's assigned sources; "Write/Regenerate all briefs" keeps the whole project pack, because it needs the whole paper in view to keep sections from overlapping. A section with no qualifying assigned source falls back to structural-only guidance and says so before any credit is spent. Citation closure applies unchanged to the narrower pack, through the existing validator. The scoped pack is built once, in `assembleSectionPack` (`server/source-pack.ts`), and R5-4 reuses it rather than building its own. | **Approved** (decided 2026-09-21, recorded 2026-10-01) |
| **D12** | What does the R6 AI-use appendix record for a section? | **The strongest assistance ever used, as a high-water mark** — `ResearchSection.aiStrongestMode`, kept by the database beside `aiContentMode` (what produced the *current* text). Raised by a stronger generation, never lowered, never cleared. The appendix reads the high-water mark, never the current mode, and states in its output that coaching is not recorded. | **Approved** 2026-10-10; recorded 2026-10-12. Built in R5-4 (#135) |

### D11 — per-section scoping (#108)

Decided on **21 September 2026**, right after the R4 manual pass, and not
written down until **1 October 2026**. In the ten days between, #122 shipped
dialog copy telling students that assignment does *not* scope a brief, which
was true of the code and the opposite of the decision. That gap is why this
row exists: an approved decision that lives only in someone's head gets built
against.

What it settles, beyond the table row:

- **The two buttons ground differently, on purpose.** The whole-outline run
  is the one place the model has to see every section at once, so it keeps
  the project pack. The single-section run is the one a student uses after
  assigning sources, so it honours the assignment. A brief records which
  produced it (`SectionBrief.scope`) and says so on the card.
- **A synthesis claim enters a section's digest only if every source it
  cites is assigned to the section.** Trimming a two-paper claim to the one
  paper in scope would attribute it to that paper, and the citation validator
  cannot see that, because the remaining marker resolves.
- **No assigned source is not "no synthesis".** The two make a brief
  structural for different reasons with different remedies, so the brief
  records which (`SectionBrief.genericReason`). And a section whose sources
  appear in no wholly-supported claim still grounds on its own cards: a
  synthesis exists, and treating an empty section digest as "generic" would
  make assigning sources the way to lose them.
- **The hold follows the scope.** A single-section run is sized from its own
  prompt, so it is now genuinely smaller than a full run in proportion to
  how few sources are assigned, rather than ~98% of one (#101).

### D12 — the high-water mark of AI assistance (R5-4)

Approved on **10 October 2026** and not written down until **12 October
2026** — the gap D11 warns about, closed before anything was built against it.

`aiContentMode` records what produced the section's *current* AI text. That
is the wrong fact for a disclosure. A student who drafts a section, copies
some of the prose into their own column, and then regenerates the section as
Structure has a scaffold in front of them — and a draft in their history. An
appendix reading the current mode would say "structural scaffolding was
used" about a section a model drafted, understating AI involvement in the
exact direction the two-column design exists to prevent.

So the two facts are kept apart, and both are kept:

- **`aiContentMode`** — what produced the current text. The section editor
  reads it to mark the text as a scaffold or a draft (grounding-and-citations.md
  §7). Written by `server/section-draft.ts`.
- **`aiStrongestMode`** — the strongest mode that has ever produced the
  section's AI text, on the enum's order COACH < STRUCTURE < DRAFT. **The
  appendix reads this one.** Owned by the same database trigger as
  `aiFirstUsedAt` (`data-model.md` §6): raised when a generation writes AI text
  in a stronger mode, never lowered by a weaker regeneration, never cleared by
  an edit, an emptied text or a mode change, and never written by application
  code — whatever a write sends for it is ignored.

Coach writes no AI text, so it never raises the mark — the same absence D4
term 4 records for `aiFirstUsedAt`, not an exemption. Confirmed on 15 October
2026: capturing Coach would mean application code writing provenance, and the
fact that no application code does is what makes the trigger trustworthy.
History like this cannot be reconstructed after the fact, which is why it
shipped with R5-4, before any real draft existed, rather than with R6.

**So the appendix states its own scope, in its output, every time** (15 October
2026). Because Coach is invisible to the record, a reader would otherwise take
"written unassisted" to mean the AI was never consulted. Every appendix ends
with this sentence, verbatim, including one that reports no AI assistance at
all:

> This appendix covers only text the AI wrote into the paper; coaching — questions and prompts that produced no text — is not recorded.

### Amendment to D7 — `RESEARCH_SOURCE_METADATA` (R2)

D7 named three Research features. R2 added a fourth, and it is an
**amendment to that decision rather than a value sitting alongside it**: the
reasoning D7 gave is what produced it.

Metadata extraction — reading a citation off a paper's first pages behind an
upload — did not exist as a concept when D7 was taken. It is not a smaller
version of a source card; it is a different action with a different trigger.
A card is explicit and rare, one per source the student chooses to read
properly. Metadata runs on **every** upload, unasked. Folding the two
together would mean a student who added twenty PDFs and generated three
cards saw `Research source cards` charged twenty-three times — cards reported
at roughly seven times their real cost, and the fact that uploading spends
anything hidden entirely.

That is precisely the property D7 was decided for: *the breakdown is only
useful if it names what was expensive.* Keeping three features would have
preserved the letter of the decision and broken the thing it was protecting.
The two calls also differ by an order of magnitude — roughly 6 kB of a title
page against a whole paper.

Cost: one `ALTER TYPE ... ADD VALUE`
(`20260906090000_add_research_source_metadata_usage`).

---

## 12. Architectural risks found while planning

Each was found by reading the existing code, and each has a mitigation already
folded into the plan above.

| # | Risk | Where it bites | Mitigation |
| --- | --- | --- | --- |
| **1** | **Gemini's 18-request daily cap.** Twelve sources read directly would be two thirds of a student's entire daily Gemini budget, breaking flashcards and quizzes for the rest of the day. | R2 | Cards are built from extracted text on cheap providers by default; Gemini's direct read is per-source, opt-in, and cost-stated ([`architecture.md`](./architecture.md) §3) |
| **2** | **The 80 kB grounding ceiling.** `truncateGrounding` silently lops off the end. At ~2 kB per card, ~40 cards would push the oldest sources out of every synthesis, invisibly. | R3 | Cards are size-bounded, the pack reuses the water-filling allocator, the UI names every source included, and D5 caps synthesis scope at 25 |
| **3** | **No interactive transactions.** The transaction pooler makes `prisma.$transaction(async tx => …)` unsafe, and R4 creates 5–7 section rows in one action. | R4 | `createMany` + `skipDuplicates` behind `@@unique([projectId, order])` ([`data-model.md`](./data-model.md) §7) |
| **4** | **`CHECK` constraints are invisible to Prisma** and were already lost once — the `QuizSet` comment warns that a baseline collapse drops them. R2 adds two more. | R2 | Both constraints are written into the migration with a comment, listed in [`data-model.md`](./data-model.md) §6, and named in the manual verification checklist |
| **5** | **Cascade on `ResearchSource.documentId` would delete citations out of a finished draft** when a student tidies their document library. | R2 | `SetNull`, with the source dropping to `METADATA_ONLY` — the one place Research deliberately diverges from the surrounding convention, documented as such |
| **6** | **The account export and delete are easy to forget.** `Document.user` not cascading once made `prisma.user.delete()` impossible for every user who had ever used the app. Five new models multiply that risk. | Every phase | A standing per-phase obligation (§2), plus manual verification at both release gates |
| **7** | **No scheduler.** Anything needing periodic work has nowhere to run. | R3, R7 | Staleness is computed on read, never stored; the R7 cache sweep rides on traffic like `sweepExpiredRateLimits` |
| **8** | **The production CSP allows exactly one cross-origin browser connection** (the Supabase origin). A browser call to a scholarly API fails with no visible error. | R7 | All discovery is server-side by construction; noted in [`scholar-search.md`](./scholar-search.md) §§3, 11 |
| **9** | **Nested ownership.** A note is reached through a section through a project. A query that filters only on the parent chain is a hole, and the codebase's rule is `userId` in the `where` clause every time. | R2, R4, R5 | `userId` denormalized onto every owned row; ownership tests required on nested entry points ([`testing.md`](./testing.md) §3) |
| **10** | **Prompt-only citation control fails silently.** A student cannot catch a fabricated citation in a field they are still learning. | R3, R5 | Code-enforced citation closure, plus the bare author-year backstop and a permanent hallucination fixture ([`grounding-and-citations.md`](./grounding-and-citations.md) §8) |
| **11** | **Doc drift, minor.** `docs/architecture/overview.md` says "there is no test runner" and `docs/architecture/security.md` lists "no tests" and "no CSP" — all three are now false. | — | Flagged only. Correcting them is a separate, unrelated change |
| **12** | **The layering rules in `architecture/overview.md` are documented but not enforced, in two separate places.** (a) *Cross-feature `server/` imports:* the doc says a feature may not import another feature's `server/`; `features/dashboard/server/snapshot.ts` already imports `features/quizzes/server/weak-spots` and `features/settings/server/read`, and `app/(app)/dashboard/page.tsx` imports `features/documents/server/documents` from the route. (b) *Actions owning queries:* the doc says "actions are entry points, not logic" and "`server/` owns the database"; `features/documents/actions/documents.ts` and `actions/collections.ts` call `prisma.*` directly — the `updateMany`/`deleteMany` scoped writes live in the action, with no `server/` module behind them. | R0 | Research follows the documented rule in both cases: queries live in `features/research/server/`, actions parse and delegate. R0-12 lets the dashboard import that module directly rather than making Research the one feature detouring through `src/server/`. **Open question, out of scope here:** two independent divergences is a pattern, not an oversight — either the doc describes an aspiration the code never adopted, or the code has drifted twice unnoticed. Deciding which, and reconciling repo-wide, belongs in its own change |
| **13** | **No shadow database is configured, so migration history cannot be replayed.** `prisma.config.ts` sets `datasource.url` (preferring `DIRECT_URL`) but no `shadowDatabaseUrl`, so `prisma migrate diff --from-migrations` fails outright and `prisma migrate dev` cannot generate a migration. R0's was hand-written from a schema-to-schema diff and applied with `migrate deploy`, following the `20260817000000_collection_quiz_sets` precedent. | R2 | **Needs resolving before R2.** R2 appends two hand-written `CHECK` constraints (§6) that no diff can regenerate; without a shadow database there is no way to verify the history still reproduces the schema, which is exactly how the `QuizSet` constraint was lost once already. Configure `shadowDatabaseUrl`, or make `prisma migrate status` against `DIRECT_URL` a required step in the R2 checklist |
