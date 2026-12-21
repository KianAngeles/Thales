# Read long papers by section for source cards — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking. **Show each task's failing test output before writing its code.**

**Goal:** When a paper is too long for the card budget, keep its abstract, results and discussion (by heading) instead of its start and end, and say honestly which parts were read.

**Architecture:** A pure section splitter/classifier and a priority filler in `domain/card-text.ts` replace the head/tail cut when headings are found; the old cut stays as the fallback. The kept parts are recorded in the card JSON (`readParts`) and drive the card's note.

**Tech Stack:** TypeScript, Vitest + Testing Library.

**Spec:** `docs/superpowers/specs/2026-12-20-card-reading-by-section-design.md`

## Global Constraints

- Same budget, model, request count and credits as today. Short papers (that fit) unchanged.
- Section kinds and their heading words exactly as listed in the spec; priority: abstract → results → methods (first 1,500 chars) → discussion → limitations → rest of methods → introduction (first paragraph) → other (paper order) → literature.
- Kept sections are output in paper order; every kept section starts with its nearest preceding `[Page N]` marker when it has none before its first line.
- Markers (exact): `[<Section heading> not included]` for a left-out section; `[… rest of <Section heading> not included …]` for a section cut at a paragraph boundary.
- Card note (exact form): `This card was written from the <kept parts>. The <skipped parts> were skipped.` with parts named in plain words (e.g. "abstract, results and discussion"; "introduction and literature review").
- Fallback to today's head/tail cut and note when fewer than 2 headings are recognised or neither a results nor a discussion section is found.
- No schema change (`readParts` lives in the `sourceCard` JSON). Branch `fix/card-reading-by-section` from up-to-date `main`. Don't deploy.

## Review Focus

1. **Philippine thesis chapters** ("CHAPTER IV", "PRESENTATION, ANALYSIS AND INTERPRETATION OF DATA"): classified as results (Task 1).
2. **Results alone bigger than the budget**: cut at a paragraph boundary with the "rest of … not included" marker; abstract still kept (Task 1).
3. **Page markers**: a quote taken from the kept Results section still locates to its real page with the existing locator (Task 2, end-to-end with `locateFindings`).
4. **"Summary" used as the abstract vs "Summary of Findings" late in a thesis**: the first is abstract, the second is discussion (Task 1).
5. **Old cards and fallback cards** keep today's note (Task 2).

---

### Task 1: Split, classify and fill (pure)

**Files:** Modify `src/features/research/domain/card-text.ts`; test `test/research-card-text.test.ts` (extend).

**Interfaces:**
```ts
export type PaperSectionKind = "abstract" | "results" | "discussion" | "limitations" | "methods" | "introduction" | "literature" | "other";
export type PaperSection = { heading: string; kind: PaperSectionKind; start: number; end: number };
export function splitPaperSections(body: string): PaperSection[];
export function classifyHeading(heading: string, seenIntroduction: boolean): PaperSectionKind;
// FittedPaperText gains: readParts: PaperSectionKind[] | null; skippedParts: PaperSectionKind[] | null  (null = fallback or whole paper)
export function fitPaperText(extractedText: string, maxChars: number): FittedPaperText; // same signature
```

- [ ] **Step 1: Failing tests:** each spec heading classifies to its kind (including `## Results and Discussion`, `CHAPTER IV`, `PRESENTATION, ANALYSIS AND INTERPRETATION OF DATA`, `4. Findings`, `Review of Related Literature`); `Summary` before Introduction → abstract, `Summary of Findings` after → discussion; a 40k-char paper with Abstract/Intro/Lit review/Methods/Results/Discussion/References at a 20k budget keeps abstract, results, discussion, methods (≤1,500), intro first paragraph, drops literature, output ≤ 20k, in paper order, with `[Review of Related Literature not included]`; results larger than the budget is cut at a paragraph boundary with the rest-marker and the abstract kept; each kept section has a `[Page N]` marker; one-heading paper → today's head/tail output exactly; no results/discussion → fallback; a paper that fits → unchanged.
- [ ] **Step 2: Run, show the failures. Step 3: Implement. Step 4: Run, confirm pass.**
- [ ] **Step 5: Commit** `fix(research): fit long papers by section for cards`.

### Task 2: Record read parts and show the note

**Files:** Modify `src/features/research/server/source-cards.ts` (store `readParts`/`skippedParts` in the card JSON; the partial-read rule sent to the model names what was left out), `src/features/research/domain/source-card.ts` (reader), the card view that shows the partial-read note; tests alongside.

- [ ] **Step 1: Failing tests:** a generated card from the Task 1 paper stores `readParts: ["abstract","methods","introduction","results","discussion"]` (paper order) and `skippedParts: ["literature"]`; the card note reads `This card was written from the abstract, introduction, methods, results and discussion. The literature review was skipped.`; an old card with `cardPartialRead` and no `readParts` shows today's note; a fallback card shows today's note; a quote copied from the kept Results text locates to its page via `locateFindings`.
- [ ] **Step 2: Run, show the failures. Step 3: Implement. Step 4: Run, confirm pass.**
- [ ] **Step 5: Commit** `fix(research): say which parts of a paper a card read`.

### Task 3: Ship

- [ ] `npm run typecheck && npm run lint && npm test && npm run build`; report the count (3,500 before).
- [ ] superpowers:requesting-code-review on the diff; fix or justify findings.
- [ ] Free check: run `fitPaperText` (no model call) on the stored extracted text of the "DIGITAL ANXIETY…" paper in the TEMP walkthrough 2 project and report which sections it found, which it kept, and the output length. No paid calls.
- [ ] Open the PR, merge once CI passes, pull, keep the dev server on main. Don't deploy. Report the test count and the free check's result.
