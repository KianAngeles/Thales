# Research piece 2a: parts inside chapters — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every chapter of a research paper holds ordered parts (Background, Statement of the Problem, …), and every part works like a section does today: its own student text, AI column, mode, sources, notes, word target and critique.

**Architecture:** Spec approach A: a part *is* a `ResearchSection` row with a `parentId` pointing at its chapter row. Chapters are rows with `parentId = null` and hold no writing. `order` stays one flat, contiguous, project-wide sequence (so `@@unique([projectId, order])`, `renumberStatements` and every `orderBy: order` keep working); each chapter is followed directly by its parts. Existing sections become parts **in place** (the migration inserts a new chapter row above each one) so ids, provenance timestamps, notes, sources and links are untouched.

**Tech Stack:** Next.js 16, TypeScript, Prisma + Postgres (Supabase), Vitest (unit + the existing real-Postgres `*-sql.test.ts` suites).

**Spec:** `docs/superpowers/specs/2026-12-04-research-chat-workspace-design.md`, section "2. Parts inside chapters", plus "Calls made during the builder check". Piece 2 is split: **2a (this plan)** is the structure; **2b** (next plan) adds formats, format-aware prompts, the Question-phase feed, the Conceptual Framework diagram and the Refresh actions.

## Global Constraints

- A chapter (`parentId = null`) never holds writing: no `studentContent`, `aiContent`, assist runs, source or note assignment, or critique. Every write path refuses a chapter id with the existing "not found" outcome.
- One level of nesting only. A part's parent must be a chapter of the same project and owner.
- `order` is contiguous from 0 across the project, and each chapter's parts directly follow it (a "block"). Any reorder that breaks this is refused.
- The existing-section migration must not change any existing section's `id`, `studentContent`, `aiContent`, `aiFirstUsedAt`, `aiStrongestMode`, `aiContentMode`, `aiPackSourceIds`, notes or source assignments. (The provenance trigger stamps `aiFirstUsedAt` on insert, which is why content is never moved to a new row.)
- Migrated sections become the part titled exactly `Chapter opening`, slot `opening`. New chapters added by hand also start with one `Chapter opening` part.
- Briefs: one AI brief per chapter (outline call size unchanged). Parts inherit the chapter's brief as drafting context when they have none. "Add standard parts" makes no AI call and costs nothing.
- Objectives is never created automatically (Add-part menu only). Hypotheses is created only when the project's Question phase has a non-empty `nullHypothesis` or `alternativeHypothesis`. `wordShare` within a chapter is re-normalised over the parts actually created so the chapter's parts sum to the chapter's target.
- Down-migration must work until the first part-level write (spec call: "reversible" = until then).
- Never commit `build/graphite-prototypes`. Branch from up-to-date `main`.

## Review Focus

1. A project whose sections have AI text, notes, sources and a critique: after migration all of it is on the same section id, `aiFirstUsedAt` unchanged (SQL test, Task 1).
2. Reordering that would separate a part from its chapter (or put a part before any chapter): refused, nothing changes (test, Task 3).
3. Deleting a chapter with parts that have student text: the parts go too, only after the confirmation that names how many parts have writing; deleting the last part leaves an empty chapter showing "Add a part" (tests, Tasks 3 and 5).
4. Old deep links `?tab=draft&section=<old id>` land on that part (it kept its id); a link with a chapter id opens the chapter's first part, or the empty chapter (test, Task 5).
5. Any write action called with a chapter id (save text, run Structure/Draft/Coach, assign a source or note, critique): refused, no row changed (test, Task 3).

---

### Task 1: Schema and migration

**Files:**
- Modify: `prisma/schema.prisma` (`model ResearchSection`)
- Create: `prisma/migrations/<timestamp>_research_section_parts/migration.sql` (+ a `down.sql` beside it, following however this repo documents reversible migrations; if none, put the down SQL in a comment block at the end of `migration.sql` and in the PR description)
- Test (create): `test/research-section-parts-sql.test.ts` (same harness as `test/research-section-sql.test.ts`)

**Interfaces:**
- Produces on `ResearchSection`:
  ```prisma
  parentId String?
  parent   ResearchSection?  @relation("SectionParts", fields: [parentId], references: [id], onDelete: Restrict, onUpdate: NoAction)
  parts    ResearchSection[] @relation("SectionParts")
  /// 2b fills this; 2a only stores it.
  format   String?
  @@index([projectId, parentId])
  ```
  `onDelete: Restrict`: the database never cascades a chapter delete into student writing; the action deletes parts explicitly (Task 3).

- [ ] **Step 1: Write the failing SQL tests**

```ts
it("turns each existing section into a 'Chapter opening' part under a new chapter, keeping its id and content", async () => {
  // seed: project with sections A(order 0, slot "introduction", studentContent "mine", aiContent "ai [@s1]",
  //       aiFirstUsedAt fixed, a note, a source assignment) and B(order 1, slot "rrl")
  await applyPartsMigration();
  const rows = await sectionsInOrder(projectId);
  expect(rows.map((r) => [r.order, r.parentId === null ? "chapter" : "part", r.title, r.slot])).toEqual([
    [0, "chapter", "Introduction", "introduction"],
    [1, "part", "Chapter opening", "opening"],
    [2, "chapter", "Review of Related Literature", "rrl"],
    [3, "part", "Chapter opening", "opening"],
  ]);
  const a = rows[1];
  expect(a.id).toBe(sectionAId);
  expect(a.parentId).toBe(rows[0].id);
  expect([a.studentContent, a.aiContent]).toEqual(["mine", "ai [@s1]"]);
  expect(a.aiFirstUsedAt).toEqual(seededAiFirstUsedAt);
  expect(await noteSectionId(noteId)).toBe(sectionAId);
  expect(await assignedSourceIds(sectionAId)).toEqual(["s1"]);
});

it("copies brief, briefEditedAt, generationCount and wordTarget onto the new chapter row", async () => { /* … */ });

it("gives chapter rows no aiFirstUsedAt (the trigger did not fire on an empty aiContent)", async () => { /* … */ });

it("refuses to delete a chapter row that still has parts (Restrict)", async () => {
  await expect(prisma.researchSection.delete({ where: { id: chapterId } })).rejects.toThrow();
});

it("down-migration restores the original rows, titles, slots and orders", async () => { /* apply, then down, compare to seed */ });
```

- [ ] **Step 2: Run to verify they fail**

Run: `npx vitest run test/research-section-parts-sql.test.ts`
Expected: FAIL (no `parentId` column).

- [ ] **Step 3: Write the schema change and migration SQL.** Migration order: add columns and index; insert one chapter row per existing section (copy `projectId`, `userId`, `slot`, `title`, `brief`, `briefEditedAt`, `generationCount`, `wordTarget`; `studentContent`/`aiContent` empty) at a temporary negative order; set each original row's `parentId`, `title = 'Chapter opening'`, `slot = 'opening'`; then, per project, park every row on `-(n)` and assign final orders chapter = `2k`, part = `2k + 1` by the original order `k`. Down: for each part titled `Chapter opening` with slot `opening`, restore its chapter's `title`/`slot`, delete the chapter rows, renumber, drop the columns. Run `npx prisma migrate dev` locally against the dev database only after the SQL tests pass against the test database.

- [ ] **Step 4: Run to verify they pass**

Run: `npx vitest run test/research-section-parts-sql.test.ts test/research-section-sql.test.ts test/research-draft-provenance-sql.test.ts`
Expected: PASS (the two existing SQL suites still pass).

- [ ] **Step 5: Commit**

```bash
git add prisma test/research-section-parts-sql.test.ts
git commit -m "feat(research): sections can be parts of a chapter (schema + migration)"
```

---

### Task 2: Outline tree and template parts (pure domain)

**Files:**
- Create: `src/features/research/domain/outline-tree.ts`
- Create: `src/features/research/domain/template-parts.ts`
- Test (create): `test/research-outline-tree.test.ts`, `test/research-template-parts.test.ts`

**Interfaces:**
- Produces (`outline-tree.ts`):
  ```ts
  type Node = { id: string; parentId: string | null; order: number };
  export function isChapter(s: { parentId: string | null }): boolean;
  export function groupOutline<S extends Node>(sections: readonly S[]): { chapter: S; parts: S[] }[]; // by order
  export function outlineBlocksAreValid(sections: readonly Node[]): boolean;
  export function flattenOutline<S extends Node>(groups: readonly { chapter: S; parts: S[] }[]): string[];
  export function chapterOf<S extends Node>(sections: readonly S[], partId: string): S | null;
  export function partLabel(chapterTitle: string, partTitle: string): string; // "Introduction" for a Chapter opening, else "Introduction — Background of the Study"
  ```
- Produces (`template-parts.ts`):
  ```ts
  export type TemplatePart = { slot: string; title: string; purpose: string; avoid: string; wordShare: number;
    when: "always" | "has-hypotheses" | "menu-only" | "per-sub-question" };
  export const OPENING_PART: { slot: "opening"; title: "Chapter opening" };
  export const TEMPLATE_PARTS: Record<ResearchTemplate, Record<string /* chapter slot */, readonly TemplatePart[]>>;
  export function startingParts(template: ResearchTemplate, chapterSlot: string,
    project: { hasHypothesis: boolean; subQuestions: readonly string[] }): { slot: string; title: string; wordShare: number }[];
  export function menuParts(template: ResearchTemplate, chapterSlot: string): TemplatePart[]; // all parts for that chapter incl. menu-only
  ```

Part lists (exact titles, from the spec):
- FIVE_CHAPTER and PROPOSAL, chapter slot `introduction`: Background of the Study; Statement of the Problem; Objectives (`menu-only`); Hypotheses (`has-hypotheses`); Theoretical Framework; Conceptual Framework; Scope and Delimitations; Significance of the Study; Definition of Terms.
- `rrl`: Themes; Synthesis; Research Gap. (Per-theme parts arrive in 2b with "Refresh from Synthesis".)
- `methodology`: Research Design; Locale of the Study; Respondents and Sampling; Research Instrument; Validation of the Instrument; Data Gathering Procedure; Statistical Treatment / Data Analysis; Ethical Considerations.
- `results` (FIVE_CHAPTER only): one part per specific question, titled `Findings: <question>` truncated to 80 chars (`per-sub-question`); if there are none, one part "Findings".
- `conclusion` (FIVE_CHAPTER only): Summary of Findings; Conclusions; Recommendations.
- IMRAD `introduction`: Background; Problem and Aim. `methodology`: Design; Participants; Materials; Procedure; Analysis. `results`: per sub-question as above. `discussion`: Interpretation; Limitations; Future Work.

`purpose` and `avoid` are one sentence each, ADVICE level: structural, true of any paper in any field, never a claim about literature (same rule as the header comment in `templates.ts`). Suggested `wordShare` values are the builder's call; each chapter's list must sum to 1 before re-normalisation.

- [ ] **Step 1: Write the failing tests**

```ts
it("groups by order with each chapter's parts under it", () => {
  const g = groupOutline([c("A",0), p("a1","A",1), p("a2","A",2), c("B",3), p("b1","B",4)]);
  expect(g.map((n) => [n.chapter.id, n.parts.map((x) => x.id)])).toEqual([["A",["a1","a2"]],["B",["b1"]]]);
});
it("rejects a part separated from its chapter", () => {
  expect(outlineBlocksAreValid([c("A",0), c("B",1), p("a1","A",2)])).toBe(false);
});
it("rejects a part first, a gap in orders, and a part whose parent is a part", () => { /* three expects, all false */ });
it("labels a Chapter opening by its chapter alone", () => {
  expect(partLabel("Introduction", "Chapter opening")).toBe("Introduction");
  expect(partLabel("Introduction", "Significance of the Study")).toBe("Introduction — Significance of the Study");
});

it("five-chapter Chapter 1 starts without Objectives, and without Hypotheses when none is filled in", () => {
  const titles = startingParts("FIVE_CHAPTER", "introduction", { hasHypothesis: false, subQuestions: [] }).map((x) => x.title);
  expect(titles).toEqual(["Background of the Study","Statement of the Problem","Theoretical Framework",
    "Conceptual Framework","Scope and Delimitations","Significance of the Study","Definition of Terms"]);
});
it("adds Hypotheses when the project has one", () => { /* contains "Hypotheses" after Statement of the Problem */ });
it("makes one Findings part per sub-question, and one 'Findings' when there are none", () => { /* … */ });
it("re-normalises wordShare to sum to 1 over the parts created", () => {
  for (const t of ["FIVE_CHAPTER","PROPOSAL","IMRAD"] as const) for (const slot of Object.keys(TEMPLATE_PARTS[t])) {
    const sum = startingParts(t, slot, { hasHypothesis: false, subQuestions: ["q1"] }).reduce((a, x) => a + x.wordShare, 0);
    expect(sum).toBeCloseTo(1, 6);
  }
});
it("has a part list for every chapter slot of every template", () => { /* keys match getTemplateSlots(t) slots */ });
```

- [ ] **Step 2: Run** `npx vitest run test/research-outline-tree.test.ts test/research-template-parts.test.ts`. Expected: FAIL (modules missing).

- [ ] **Step 3: Implement both modules.** No I/O, no Prisma imports.

- [ ] **Step 4: Run the same command.** Expected: PASS.

- [ ] **Step 5: Commit** `git commit -m "feat(research): outline tree helpers and template parts"`

---

### Task 3: Section server code knows chapters and parts

**Files:**
- Modify: `src/features/research/server/sections.ts` (types, `listSections`, `createSection`, `deleteSection`, `reorderSections`, assignment functions)
- Modify: `src/features/research/server/outline.ts` (`createSkeleton`)
- Modify: `src/features/research/actions/outline.ts` (`addSectionAction`, `deleteSectionAction`, `reorderSectionsAction`, `assignSourceAction`, `assignNoteAction`; add `addPartAction`, `addStandardPartsAction`)
- Modify: every action that writes section content or runs assistance: `actions/section-text.ts`, `actions/draft.ts`, `actions/critique.ts`, and `server/section-draft.ts` if it writes directly
- Test: `test/research-sections.test.ts`, `test/research-section-sql.test.ts`, `test/research-outline-action.test.ts`, `test/research-draft-action.test.ts`, `test/research-section-text-action.test.ts`, `test/research-critique-action.test.ts` (add cases)

**Interfaces:**
- Consumes: Task 1 columns; Task 2 `outlineBlocksAreValid`, `startingParts`, `menuParts`, `OPENING_PART`.
- Produces:
  ```ts
  // OutlineSection gains: parentId: string | null; format: string | null
  export async function createChapter(userId: string, input: { projectId: string; slot: string; title: string; wordTarget: number | null })
    : Promise<{ chapter: OutlineSection; opening: OutlineSection } | null>;          // replaces createSection for hand-added sections
  export async function createPart(userId: string, input: { chapterId: string; slot: string; title: string })
    : Promise<OutlineSection | null>;                                                // appended at the end of that chapter's block; null if chapterId is not a chapter
  export async function addStandardParts(userId: string, chapterId: string): Promise<{ created: number } | null>; // starting parts whose slot is not already present
  export async function isWritablePart(userId: string, sectionId: string): Promise<boolean>; // owned and parentId !== null
  // deleteSection: deleting a chapter deletes its parts in the same $transaction, then renumbers
  // reorderSections: refuses (returns false) when the resulting rows fail outlineBlocksAreValid
  // createSkeleton: inserts chapters and their startingParts in one batched $transaction (two createMany calls), flat order, idempotent under double submit
  ```
  Insertion into the middle of the sequence (createPart, addStandardParts): insert at `max(order) + 1 …`, then renumber the whole project into the intended order with `renumberStatements`, all in one batched `$transaction`.

- [ ] **Step 1: Write the failing tests**

```ts
it("createSkeleton makes chapters each followed by their starting parts", async () => {
  await createSkeleton(userId, { projectId, template: "FIVE_CHAPTER", wordTarget: 10000 });
  const g = groupOutline(await listSections(userId, projectId));
  expect(g.map((n) => n.chapter.title)).toEqual(["The Problem and Its Setting","Review of Related Literature",
    "Research Methodology","Results and Discussion","Summary, Conclusions, and Recommendations"]);
  expect(g[0].parts[0].title).toBe("Background of the Study");
  expect(outlineBlocksAreValid(await listSections(userId, projectId))).toBe(true);
});
it("a double-submitted createSkeleton still yields one outline", async () => { /* Promise.all two calls; count rows */ });
it("part word targets sum to their chapter's target (±1 for rounding)", async () => { /* … */ });
it("createPart appends inside the chapter's block and keeps orders contiguous", async () => { /* … */ });
it("createPart refuses a parent that is itself a part, or another user's chapter", async () => { /* null, no row */ });
it("addStandardParts adds only missing slots and makes no AI call", async () => { /* add once: n; again: 0; AI mock not called */ });
it("createChapter adds a chapter with one 'Chapter opening' part at the end", async () => { /* … */ });
it("deleting a chapter deletes its parts and renumbers", async () => { /* … */ });
it("deleting the last part leaves the chapter in place", async () => { /* … */ });
it("reorder that separates a part from its chapter is refused and nothing moves", async () => { /* false; orders unchanged */ });
it.each(["saveSectionText", "runDraft", "runCoach", "assignSource", "assignNote", "runCritique"])(
  "%s refuses a chapter id", async (action) => { /* call the action with chapterId; expect its not-found result; row unchanged */ });
```

- [ ] **Step 2: Run** `npx vitest run test/research-sections.test.ts test/research-section-sql.test.ts test/research-outline-action.test.ts test/research-draft-action.test.ts test/research-section-text-action.test.ts test/research-critique-action.test.ts`. Expected: new cases FAIL.

- [ ] **Step 3: Implement.** Write paths use `isWritablePart` (or fold `parentId: { not: null }` into the existing owner-scoped `where`, which is cheaper and race-free; prefer that where the action already does an `updateMany`). Update existing tests that created bare sections so their fixtures create a chapter with a part.

- [ ] **Step 4: Run the same command.** Expected: PASS.

- [ ] **Step 5: Commit** `git commit -m "feat(research): chapters hold parts; writes go to parts only"`

---

### Task 4: Briefs per chapter; drafting sees the chapter

**Files:**
- Modify: `src/features/research/actions/outline.ts` (`buildBriefInput`, `toTargets`, `generateBriefsAction`, `regenerateBriefAction`)
- Modify: `src/features/research/server/drafting.ts` (`DraftSection`, `contextLines`)
- Modify: `src/features/research/server/section-draft.ts` (build `DraftSection` with chapter info and inherited brief; methodology guidance by chapter slot)
- Modify: `src/features/research/domain/templates.ts` only if `isMethodologySlot` callers need a chapter-aware wrapper
- Test: `test/research-outline-action.test.ts`, `test/research-outline-briefs.test.ts`, `test/research-section-draft.test.ts`, `test/research-drafting.test.ts`

**Interfaces:**
- Consumes: Task 2 `groupOutline`, `chapterOf`.
- Produces:
  ```ts
  export type DraftSection = {
    title: string; slot: string; wordTarget: number | null; brief: SectionBrief | null;
    chapter: { title: string; slot: string } | null; // null only for legacy callers in tests
  };
  ```
  `contextLines` prints, for a part: `The part: "<part>" in chapter "<chapter>", about N words.` and for a `Chapter opening`: `The opening of chapter "<chapter>", about N words.` Brief used = part's own brief, else the chapter's. Methodology guidance applies when the **chapter** slot is `methodology`.

- [ ] **Step 1: Write the failing tests**

```ts
it("outline brief generation targets chapters only", async () => { /* targets passed to runOutlineBriefs = chapter ids; parts untouched */ });
it("a part with no brief drafts with its chapter's brief", () => {
  const lines = buildProsePrompt({ ...input, section: { title: "Significance of the Study", slot: "significance",
    wordTarget: 300, brief: null, chapter: { title: "The Problem and Its Setting", slot: "introduction" } } }, "DRAFT");
  expect(lines).toContain('The part: "Significance of the Study" in chapter "The Problem and Its Setting"');
});
it("methodology guidance reaches parts of the methodology chapter", async () => { /* part slot "research-design", chapter slot "methodology" → guidance present */ });
it("a Chapter opening is described as the opening of its chapter", () => { /* … */ });
```

- [ ] **Step 2: Run** `npx vitest run test/research-outline-action.test.ts test/research-outline-briefs.test.ts test/research-section-draft.test.ts test/research-drafting.test.ts`. Expected: new cases FAIL.

- [ ] **Step 3: Implement.** The section-draft loader reads the part's chapter (owner-scoped, one query or included in the existing select) and passes `chapter` and the inherited brief.

- [ ] **Step 4: Run the same command.** Expected: PASS.

- [ ] **Step 5: Commit** `git commit -m "feat(research): briefs per chapter; parts draft with chapter context"`

---

### Task 5: Outline and Draft UI grouped by chapter

**Files:**
- Modify: `src/features/research/ui/outline-panel.tsx`, `ui/outline-board.tsx`, `ui/section-row.tsx`
- Modify: `src/features/research/ui/draft-tab.tsx`, `ui/project-workspace.tsx` (section list, selection, `sectionHref`)
- Modify: the project page loader that resolves `?section=` (find with `grep -rn "searchParams" app/\(app\)/research`)
- Test: `test/research-outline-ui.test.tsx`, `test/research-workspace-layout.test.tsx`, `test/research-section-editor.test.tsx` (add cases)

**Interfaces:**
- Consumes: Task 2 helpers, Task 3 actions (`addPartAction`, `addStandardPartsAction`, rename/delete/reorder).

Behaviour and copy (exact):
- Outline and Draft list chapters as group headings with their parts beneath. A `Chapter opening` part is listed as `Opening`. Writing UI (editor, mode picker, sources) appears only for parts.
- Per chapter: `+ Add part` (menu: the chapter's `menuParts` not yet present, then `Custom part…` with a title field) and `Add standard parts` (shown only when some starting parts are missing; no cost line — it is free).
- Empty chapter: `This chapter has no parts yet.` and the `+ Add part` control.
- Reorder: parts move up/down within their chapter; a chapter's move moves its whole block. No control can produce an invalid order.
- Delete chapter confirmation: `Delete "<chapter>" and its <n> parts?` plus, when any part has student text, `<k> of them have your writing. This can't be undone.`
- Chapter word count = sum of its parts; chapter target = its `wordTarget`.
- `?section=<id>`: a part id selects that part; a chapter id selects its first part, or shows the empty chapter.

- [ ] **Step 1: Write the failing tests**

```tsx
it("lists parts under chapter headings and shows 'Opening' for a Chapter opening", () => { /* … */ });
it("offers Add standard parts only when starting parts are missing", () => { /* … */ });
it("shows the empty-chapter message and Add part when a chapter has no parts", () => { /* … */ });
it("confirms a chapter delete with the parts and writing counts", async () => { /* exact copy above */ });
it("a chapter id in ?section= opens its first part", () => { /* … */ });
it("move-up on a chapter's first part is disabled; moving a chapter carries its parts", async () => { /* … */ });
```

- [ ] **Step 2: Run** `npx vitest run test/research-outline-ui.test.tsx test/research-workspace-layout.test.tsx test/research-section-editor.test.tsx`. Expected: new cases FAIL.

- [ ] **Step 3: Implement** with existing `src/ui/*` components and Graphite tokens; no new colours.

- [ ] **Step 4: Run the same command.** Expected: PASS.

- [ ] **Step 5: Commit** `git commit -m "feat(research): outline and draft grouped by chapter"`

---

### Task 6: Export, review, appendix and counts by chapter; ship

**Files:**
- Modify: `src/features/research/server/export.ts` (`buildProjectMarkdown`)
- Modify: `src/features/research/domain/section-text.ts` (`sectionTitleLabels` → chapter-aware labels via `partLabel`)
- Modify: `src/features/research/domain/ai-use-appendix.ts` (labels), `server/readiness.ts` (`prepareProjectReview`: report per part, labelled with chapter), and the coverage / unassigned-source warnings (`ui/unassigned-warnings.tsx`, `domain/coverage.ts`) so they consider parts only
- Modify: `app/api/research/[projectId]/export/route.ts` only if `listDraftSections` must now return `parentId`
- Test: `test/research-export.test.ts`, `test/research-project-review.test.ts`, `test/research-readiness.test.ts`, `test/research-coverage.test.ts` (add cases)

**Interfaces:**
- Consumes: Task 2 `groupOutline`, `partLabel`.
- Export layout: `## <chapter>` then, for each part, `### <part>` and its student text; a `Chapter opening` part's text goes directly under the chapter heading with no `###`. Empty parts print no heading. References and appendix unchanged apart from labels.

- [ ] **Step 1: Write the failing tests**

```ts
it("exports chapters as ## and parts as ###, with the opening's text straight under the chapter", () => {
  const md = buildProjectMarkdown({ project, references: [], sections: [
    ch("c1","The Problem and Its Setting"), part("p0","c1","Chapter opening","Intro text."),
    part("p1","c1","Significance of the Study","It matters."), part("p2","c1","Definition of Terms","") ] });
  expect(md).toContain("## The Problem and Its Setting\n\nIntro text.\n\n### Significance of the Study\n\nIt matters.");
  expect(md).not.toContain("### Definition of Terms");
  expect(md).not.toContain("### Chapter opening");
});
it("labels appendix and review entries 'Chapter — Part'", () => { /* … */ });
it("coverage and unassigned warnings ignore chapter rows", () => { /* … */ });
```

- [ ] **Step 2: Run** `npx vitest run test/research-export.test.ts test/research-project-review.test.ts test/research-readiness.test.ts test/research-coverage.test.ts`. Expected: new cases FAIL.

- [ ] **Step 3: Implement.**

- [ ] **Step 4: Full checks**

Run: `npm run typecheck && npm run lint && npm test && npm run build`
Expected: all clean; report the count.

- [ ] **Step 5: Migrate the dev database and check in the browser.** `npx prisma migrate dev`, then open both existing projects: each old section now shows as `Opening` under its chapter with its text and AI column intact; Add standard parts adds the template parts; a new part opens with Coach selected; the Markdown export shows `##`/`###`. Do not run any paid action.

- [ ] **Step 6: Commit and open the PR**

```bash
git add -A -- ':!build'
git commit -m "feat(research): export, review and appendix by chapter"
git push -u origin feat/research-chapter-parts
gh pr create --title "Research: parts inside chapters (2a)" --body "<summary, migration + down steps, test count, browser check>"
```
