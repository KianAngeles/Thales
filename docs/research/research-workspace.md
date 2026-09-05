# Research Workspace — Product Specification

What the feature is, who it is for, and why it is shaped this way. This document
holds the product reasoning; implementation detail lives in the siblings listed
in [`README.md`](./README.md).

Status: **proposed, not started.** Canonical project-wide scope and phasing
remain `docs/project-roadmap.md`, which carries a summarised Research milestone
linking to [`roadmap.md`](./roadmap.md).

---

## 1. What this is

The fifth study surface. Where `documents` turns *one* source into study output
and `study-partner` answers questions in a thread, **`research` is a persistent
project** that carries a student through a formal academic paper: research
question → sources → synthesis → outline → draft → defense. The AI acts on the
project's saved state — its question, its sources, its notes — not on the last
twenty chat messages.

### The difference from Study Partner, in one line

Chat is stateless advice about a topic; research is stateful work on *a paper*.

Ask Study Partner "how do I write an RRL" and you get a good answer you must then
apply yourself. Ask the Research workspace and it writes the RRL plan against
*your* eleven uploaded papers, *your* research question, and tells you which of
your sources actually support each theme. It can say "your sub-question 2 has no
supporting source" and "nine of your eleven papers are pre-2015" because it holds
all of them at once. A chat can never say that.

That distinction is the reason this is a project surface rather than another
chat mode, and it is worth defending against every simplification that would
collapse it back into a thread.

---

## 2. Who it is for

The same audience `PRODUCT.md` already describes — students and self-directed
learners — at the moment they are asked to produce original work rather than
revise someone else's. Undergraduate thesis and capstone writers first, since
that is where the work is longest, the guidance is thinnest, and the failure is
most expensive.

The feature assumes no institution, no advisor account, and no cohort. One
student, one paper, their own uploaded sources.

---

## 3. Goals

1. **A student with a vague topic leaves with a defensible research question.**
   This is where most undergraduate research dies, and it is cheap to help with.
2. **Reading twelve papers produces a reusable structured record**, not twelve
   forgotten PDFs — one card per source with objective, method, findings,
   limitations, and relevance to *this* question.
3. **Synthesis across sources**, which is the actual skill an RRL tests and the
   thing students most reliably fail at: themes, agreements, contradictions, and
   the gap their study fills.
4. **Every claim traces to a source the student owns.** Zero invented citations,
   ever. This is the integrity spine, not a nice-to-have, and it is enforced in
   code rather than in prompt text — see
   [`grounding-and-citations.md`](./grounding-and-citations.md).
5. **The student can still defend the paper as their own work.** Default posture
   is coach and critic, not ghostwriter.

### Success signals

Instrument two or three; ignore the rest.

| Signal | Why it matters |
| --- | --- |
| % of projects that reach a saved outline | The workspace either moves work forward or it is a nicer notepad |
| Median sources per project at first synthesis | Synthesis is worthless under ~4 sources; measures real use |
| % of generated synthesis claims carrying a resolved source anchor | Directly measures whether the integrity promise holds |
| Projects opened on ≥3 separate days | A paper is written over weeks; a one-session tool failed |

Explicitly **not** a success metric: words generated. Optimising that builds a
plagiarism machine.

### Anti-goals

- Not a ghostwriter that emits a finished chapter from a prompt.
- Not a citation manager (Zotero/Mendeley). It exports BibTeX and stops there.
- Not a source *discovery* engine until R7, and never a full-text search engine.
- No real-time collaboration or shared projects — consistent with the MVP
  exclusions in `PRODUCT.md`.
- No plagiarism or AI-detection scoring. Out of scope and unreliable.

---

## 4. The six phases of a research project

The workspace is organised around how a paper is actually written. Each is a tab
with one primary action. The project remembers where it is, so the dashboard and
the empty states can say *"next: build your literature matrix"* instead of
nothing.

Phases are **navigable, not locked.** A student who already has an approved
question skips straight to Sources.

### 1 · Question

Turn a topic into a researchable question.

- **Topic intake** — free text plus field of study, paper type, and level. These
  shape every later prompt's register.
- **Question coach** — the AI interrogates rather than answers: is it too broad,
  is it measurable, is it feasible for one student in one term, is it actually a
  question or a topic label. It returns 3–5 candidate refinements with the
  trade-off of each, never one "correct" question.
- **Saved output** — research question, 2–4 sub-questions, scope and
  delimitations, variables, and for quantitative work null and alternative
  hypotheses.
- **Feasibility flags** — warns when a question needs data one student almost
  certainly cannot get.

The coach knows nothing about any paper and must not pretend to. It gives process
guidance, which is a different and clearly labelled thing from a claim about a
field.

### 2 · Sources

Collect and *read* the literature.

- **Add a source** reuses the existing PDF upload pipeline unchanged —
  extraction, storage, hashing, the selectable viewer. Manual entry (book,
  website, interview) is equally first-class and has no PDF behind it.
- **Metadata** is auto-filled and shown as *unconfirmed* until the student
  confirms it. A wrong auto-filled citation is worse than a blank one.
- **The source card** is the unit of value: objective, method (design, sample,
  instrument, setting, year of data), key findings with page anchors, stated
  limitations, and — the field that makes this a research tool rather than a
  summariser — **relevance to this project's question**.
- **Triage** — TO_READ / READING / READ / EXCLUDED, with a relevance rating and
  an exclusion reason. Advisors ask "why isn't X in your review"; the answer
  should be recorded rather than remembered.
- **Credibility observations** — publication year, venue, sample size, and a
  plain-language caution for a blog, a questionable journal, or a decade-old
  source in a fast-moving field. Observations, never a trust score.
- **Highlight → note** reuses the existing selection widget: selecting text in
  the PDF offers "Save as note" alongside "Ask about this".

### 3 · Synthesis

The RRL engine, and the feature's centrepiece.

- **Literature matrix** — the grid students are told to make and never do:
  sources down, dimensions across. Sortable, exportable, and built from cached
  cards, so viewing it costs nothing.
- **Theme map** — 3–6 named themes, which sources sit under each, and which sit
  under none.
- **Agreements and contradictions** — where sources converge, where they
  conflict, and *what could explain the conflict* (different populations, eras,
  measures). This is the paragraph type students cannot write.
- **Gap analysis** — what the literature does not cover, cross-checked against
  the saved research question, ending in a drafted justification of the study.
  It says so explicitly when the gap it finds does **not** match the stated
  question; that mismatch is the single most useful warning the tool can give.
- **Coverage warnings** — "9 of your 11 sources are pre-2015", "no source
  addresses sub-question 2". Deterministic, computed from stored fields.

### 4 · Outline

- **Skeleton** for the chosen paper shape. IMRaD, the five-chapter format many
  institutions require, and a proposal (Chapters 1–3) all ship as data, not as a
  hardcoded prompt.
- **Per-section brief** — what the section must accomplish, what it must not
  contain, a word target, and the argument it needs to land.
- **Source assignment** — sources and notes onto sections. A section with zero
  assigned sources is flagged; that is where the paper will stall.
- Regeneration preserves student edits by default, mirroring `Summary`.

### 5 · Draft

Three assistance modes, chosen per section and **recorded on the row**:

| Mode | What the AI produces | Default |
| --- | --- | --- |
| **Coach** | Questions and prompts only. No prose. | ✅ |
| **Structure** | Topic sentences, paragraph plan, transitions. | |
| **Draft** | Full prose, visibly marked as AI-written. | opt-in per section |

Student text and AI text are stored separately and never merged, which is what
makes the disclosure in Review a fact rather than a claim. The **critique pass**
— unsupported claims, citations that do not match their source, paragraphs with
no topic sentence, hedging, tense drift — is available in every mode and is the
part most worth making excellent. Citation insertion offers only the project's
own sources; asking for one the project lacks produces a refusal and an offer to
add it, never a citation.

Generation is section-scoped by construction. There is no "draft my paper"
action and there must never be one.

### 6 · Review

- **Readiness check** — every section against its brief; empty sections, unused
  sources, sub-questions never addressed, a methodology that cannot answer the
  question as stated.
- **Defense questions** — 10–15 a panel would ask, grouped by what they attack
  (scope, sampling, instrument validity, generalisability, contradicting
  literature), each pointing at the weak section.
- **Reference list** — APA 7 / MLA 9 / IEEE / Chicago, generated from stored
  metadata and never from a model's memory, plus BibTeX.
- **AI-use appendix** — an optional statement of which sections used which
  assistance, for institutions that require disclosure. This turns the integrity
  constraint into something students actively want, and it is only truthful
  because of how drafting stores its two halves.

---

## 5. Product principles specific to this feature

These extend, rather than replace, the five in `PRODUCT.md`.

1. **A model may never emit a citation — only select one.** Enforced in code.
   Prompt instructions are necessary and insufficient.
2. **Metadata is not comprehension.** Knowing a paper's title, authors and DOI
   says nothing about whether Thales can read it. The three access tiers
   (metadata-only / abstract-only / full-text) exist so the product can never
   imply an analysis it did not perform.
3. **Refusing is a feature.** Synthesis over two sources, a scanned PDF with no
   extractable text, a citation the project does not contain — each gets a clear
   refusal rather than a thin attempt.
4. **Nothing regenerates implicitly.** Adding a source marks work stale; it does
   not silently redo it and spend the student's allowance.
5. **Coach before draft.** The default posture is questions, not prose, and the
   student opts into anything stronger, section by section.

---

## 6. Releases

| Milestone | Phases | The promise |
| --- | --- | --- |
| **M1** | R0–R3 | *Organize and synthesize your research sources* |
| **M2** | R4–R6 | *Plan and defend your paper* |
| **M3** | R7 | *Find sources without leaving Thales* |

M1 is a coherent product on its own and is where the differentiation lives. Full
scope, tasks, and definitions of done: [`roadmap.md`](./roadmap.md).

---

## 7. Open product decisions

Four decisions change product behaviour and need an owner's approval before the
phase that implements them: whether research sources appear in the main document
library, how hard Draft mode is gated, the per-project source cap, and whether
research activity lights the study streak.

Three of them — the library, the cap, and the streak — were approved on
2026-09-05. Draft-mode gating is still open and blocks R5.

All four, with the decision taken and the phase each blocks, are in
[`roadmap.md`](./roadmap.md) §11.
