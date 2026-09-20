# Research Workspace

Documentation for Thales' Research Workspace — a persistent project surface that
carries a student through a formal academic paper: research question → sources →
synthesis → outline → draft → defense.

**Status: R0-R3 complete; R4-R7 planned. M1 has shipped.** A student can
create a research project, turn a topic into a saved research question, add
sources by upload or by hand, confirm the citation, triage and reorder them,
keep notes, get a cached card per source — and then synthesise across all of
them: a literature matrix and coverage warnings that cost no AI call at all,
and one metered run producing themes, contradictions and a gap analysis in
which every finding links to a source they uploaded. Nothing is outlined or
drafted yet; that is R4 and R5.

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
| **M2** | R4 · R5 · R6 | Plan and defend your paper |
| **M3** | R7 | Find sources without leaving Thales |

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
opt-in per section, `UserPreference.researchDraftMode` defaults to `"assisted"`,
provenance is recorded in every mode, and there is never a "draft my whole
paper" action.

**Next task: R4's review, then R5.** [`roadmap.md`](./roadmap.md) §8. R4 is
built but has had no manual verification pass, so its Definition of Done is
asserted by the suite rather than driven on a real account — unlike R3, which
R3-19 covered. R5 implements D4's terms rather than revisiting them.
