# Research Workspace

Documentation for Thales' Research Workspace — a persistent project surface that
carries a student through a formal academic paper: research question → sources →
synthesis → outline → draft → defense.

**Status: R0–R7 are built.** A student can create a research project,
turn a topic into a saved research question, add
sources by upload or by hand, confirm the citation, triage and reorder them,
keep notes, get a cached card per source — and then synthesise across all of
them: a literature matrix and coverage warnings that cost no AI call at all,
and one metered run producing themes, contradictions and a gap analysis in
which every finding links to a source they uploaded. From R4 they can also
turn that into a writing plan: a template skeleton that costs nothing, a brief
per section, sources and notes assigned across them, and a visible flag on any
section nothing supports. Draft offers Coach, Structure, and opt-in Draft
for one section at a time, with student and AI text kept separate. Review
shows readiness and defense questions and downloads Markdown and BibTeX.
Sources also offers scholarly search and DOI or arXiv import. See
[`roadmap.md`](./roadmap.md) for the release gate and
[`testing.md`](./testing.md) for verification.

"Complete" here means the phase's Exact features in
[`roadmap.md`](./roadmap.md) are reachable from the interface, not merely
that the server layer exists. R2 was marked complete once before that was
true. Treat behaviour described in these documents as intended rather than
built unless [`roadmap.md`](./roadmap.md) says it landed.

---

## Start here

| If you want to… | Read |
| --- | --- |
| Understand what the feature is and why | [`research-workspace.md`](./research-workspace.md) |
| Pick up an implementation task | [`roadmap.md`](./roadmap.md) |
| Know where code goes and what to reuse | [`architecture.md`](./architecture.md) |
| Write or review a Prisma change | [`data-model.md`](./data-model.md) |
| Touch anything that generates text | [`grounding-and-citations.md`](./grounding-and-citations.md) |
| Work on source discovery (R7) | [`scholar-search.md`](./scholar-search.md) |
| Write tests | [`testing.md`](./testing.md) |

**Before writing any code that calls a model, read
[`grounding-and-citations.md`](./grounding-and-citations.md).** It is short, and
every rule in it is a requirement.

---

## The documents

| File | Responsibility |
| --- | --- |
| [`research-workspace.md`](./research-workspace.md) | Product specification. What the feature is, who it is for, goals, anti-goals, the six phases as a student experiences them, and the product principles specific to research |
| [`roadmap.md`](./roadmap.md) | The R0–R7 implementation plan. Per phase: goal, behavior, features, schema, layer work, reuse, dependencies, AI calls, grounding rules, error states, security, usage, testing, definition of done, out-of-scope, and independently pickable tasks. Also holds the open decisions and the architectural risks |
| [`architecture.md`](./architecture.md) | Where the feature sits in the codebase, the two engineering constraints that shape it (the transaction pooler and the AI budget), the map/reduce call shape, and the reuse table |
| [`data-model.md`](./data-model.md) | Every enum, model, index, and constraint the feature adds; migration order; cascade behaviour; the constraints Prisma cannot express |
| [`grounding-and-citations.md`](./grounding-and-citations.md) | The integrity rules. Citation closure, the three access tiers, the three grounding levels, refusal thresholds, provider labelling, writing provenance, and the citation validator's exact contract |
| [`scholar-search.md`](./scholar-search.md) | R7's full design — providers, normalization, DOI import, deduplication, caching, rate limits, PDF fetching — plus what R0–R6 must do so R7 is not a rewrite |
| [`testing.md`](./testing.md) | The test harness, the established mocking pattern, what gets tested by kind, fixtures, the per-phase testing bar, and the manual verification checklist |

Each file owns its subject. Where another file needs it, it links rather than
repeating.

---

## Milestones

| Milestone | Phases | Promise |
| --- | --- | --- |
| **M1** | R0 · R1 · R2 · R3 | Organize and synthesize your research sources |
| **M2 — Plan and defend your paper** | R4 · R5 · R6 | Draft one section at a time, review readiness, and export the paper |
| **M3 — Scholar search** | R7 | Find sources without leaving Thales |

---

## Where this sits in the project docs

- `docs/project-roadmap.md` remains the canonical project-wide roadmap and
  carries a summarised Research milestone linking to
  [`roadmap.md`](./roadmap.md).
- `docs/architecture/overview.md` remains the canonical project-wide
  architecture document. [`architecture.md`](./architecture.md) describes only
  this feature and overrides nothing in it.
- `PRODUCT.md` remains the product schema of record.

---

## Before implementation starts

Four decisions in [`roadmap.md`](./roadmap.md) §11 change product behaviour and
need the product owner's approval. Three were approved on 2026-09-05: research
sources are hidden from the main document library behind a filter (D1), the
per-project cap is 25 sources in synthesis scope and 50 stored (D5), and
research activity lights the streak under `streakCountsAs = "any"` but not
under `"review"` (D6).

**None is still open.** D4 — how hard Draft mode is gated — was approved on
2026-09-20 as recommended: Coach is the default mode for every section, Draft is
opt-in per section, `UserPreference.researchDraftMode` defaults to `"up_to_draft"`
(spelled `"assisted"` until the 9 October 2026 amendment, roadmap.md §11),
provenance is recorded in every mode, and there is never a "draft my whole
paper" action.

**Next task: R5.** [`roadmap.md`](./roadmap.md) §8. R4's manual pass ran on
21 September 2026 and its Definition of Done is met in the product apart from
one clause — all eleven sources distributed across the outline, which the pass
exercised on one section only. Nothing blocks R5; it implements D4's terms
rather than revisiting them.

Read [`testing.md`](./testing.md) §6a and §6b first. The pass was **partial** —
note filing, the generic no-synthesis path and a methodical dark-mode walk of
the Outline tab were left un-run — and it found one thing R5 inherits:
**methodology guidance crosses from advising into deciding, nondeterministically**
(issue #107). Inside an `ADVICE` field the boundary between advising a student
and deciding for them is carried by prompt wording alone, and nothing in the
type or the validator can see the difference. R5 generates considerably more
ADVICE-level prose than R4 does. Issue #108 is settled as D11 (`roadmap.md`
§11): a section-scoped brief or draft grounds only on that section's assigned
sources, through `assembleSectionPack`; the whole-outline run keeps the project
pack.
