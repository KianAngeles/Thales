# Research piece 2b: part formats — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Parts that come in more than one shape get a **Format** choice that steers Coach, Structure and Draft; the Conceptual Framework produces a diagram; Question-phase answers feed the parts that need them; Ch2/Ch4 parts can be refreshed from Synthesis and the sub-questions; and chapter word targets add up again.

**Architecture:** A pure catalogue (`domain/part-formats.ts`) maps a part slot to its formats. The part's chosen format key lives in the existing `ResearchSection.format` column (added in 2a). Three new nullable columns record format options (beneficiaries), which format produced the current AI text, and the AI diagram. The format and Question-phase lines join the existing prompt context in `server/drafting.ts`; nothing else about drafting, metering, citations or the mode gate changes.

**Tech Stack:** Next.js 16, TypeScript, Prisma + Postgres, Vitest.

**Spec:** `docs/superpowers/specs/2026-12-04-research-chat-workspace-design.md`, section 2 ("Formats", "Conceptual Framework", "Defaults", "Question phase feed") and "Calls made during the builder check" (snapshot + Refresh). Builds on 2a (merged: `outline-tree.ts`, `template-parts.ts`, `readDraftSection` with `chapter`/`guide`).

## Global Constraints

- Formats exist only for the slots listed in Task 1. Every other part, every `Chapter opening` and every custom part has no Format control and `format` stays null.
- A stored `format` that is not valid for the part's slot reads as the slot's default. The default is always the first format listed.
- Changing the format never touches `studentContent`. If the part has AI text written for a different format, show `Outdated: written for <old label>. Run again to match the new format.` Nothing is regenerated automatically.
- Mode rules are unchanged: new parts start on Coach; `offeredModes`, the AI-writing-help ceiling, the sources rule, cost lines ("up to N credits") and the AI-use appendix all apply as today.
- The diagram is generated with the Conceptual Framework's Structure or Draft run (no extra AI call, no extra cost). Its labels never contain citations and never invent data: variables come from the Question phase when it has them.
- Question-phase content (`subQuestions`, `hypotheses`, `scope`, `variables`) may go into prompts as project context. The part's `studentContent` still never reaches a Structure/Draft prompt.
- Refresh actions are free (no AI call), only ever **add** parts, and never rename, reorder existing parts or delete anything.
- Never commit `build/graphite-prototypes`. Branch from up-to-date `main`.

## Review Focus

1. A part whose stored `format` is garbage or belongs to another slot (e.g. after a rename or a template change): it reads as the default; nothing throws (test, Task 1).
2. Per-beneficiary Significance with no beneficiaries picked: Structure/Draft are disabled with `Pick at least one beneficiary first.`; Coach still runs (test, Task 2).
3. A model diagram response that is malformed, oversized, or contains `[S1]`/`[@id]` markers: markers stripped, labels capped, a broken diagram is dropped while the prose is still saved (test, Task 4).
4. "Add standard parts" on a migrated chapter whose Opening holds the whole chapter target: afterwards the parts sum to the chapter target (±1 per part for rounding) (test, Task 5).
5. Refresh from Synthesis run twice, or after the student renamed a theme part: no duplicate parts, the renamed part untouched (test, Task 5).

---

### Task 1: Format catalogue and columns

**Files:**
- Create: `src/features/research/domain/part-formats.ts`
- Modify: `prisma/schema.prisma` (`ResearchSection`), create `prisma/migrations/<timestamp>_research_part_formats/migration.sql` (+ `down.sql` like 2a)
- Test (create): `test/research-part-formats.test.ts`

**Interfaces:**
- Produces (schema, all nullable, no default):
  ```prisma
  /// Options for the chosen format, e.g. {"beneficiaries": ["Students", "Teachers"]}.
  formatOptions   Json?
  /// The format key that produced the current aiContent. Written only by server/section-draft.ts, like aiContentMode.
  aiContentFormat String?
  /// The diagram that came with the current aiContent (Conceptual Framework only). Written with aiContent, cleared with it.
  aiDiagram       Json?
  ```
- Produces (`part-formats.ts`):
  ```ts
  export type PartFormat = { key: string; label: string; description: string; instruction: string;
    diagram?: "ipo" | "variables"; needsBeneficiaries?: true };
  export const PART_FORMATS: Readonly<Record<string /* part slot */, readonly PartFormat[]>>;
  export function formatsFor(slot: string): readonly PartFormat[];          // [] when the slot has none; theme-* slots map to the "themes" list
  export function resolveFormat(slot: string, stored: string | null): PartFormat | null; // stored if valid, else default, else null
  export function readFormatOptions(value: unknown): { beneficiaries: string[] };       // never throws; trims, dedupes, max 8, each ≤ 60 chars
  export const BENEFICIARY_SUGGESTIONS: readonly string[]; // ["Students", "Teachers", "Parents", "School administrators", "Future researchers"]
  ```

Catalogue (slot → formats, default first; keys in parentheses; `instruction` is one sentence telling the model the shape, builder writes it):
- `background`: Funnel (`funnel`: global → national → local → this study) · Problem-first (`problem-first`)
- `problem-statement`: General problem + numbered specific questions (`general-specific`) · Specific questions only (`specific-only`)
- `objectives`: General + specific objectives (`general-specific`)
- `hypotheses`: Null and alternative (`null-alternative`) · Null only (`null-only`)
- `theoretical-framework`: One main theory (`single-theory`) · Several theories combined (`multiple-theories`)
- `conceptual-framework`: Input–Process–Output paradigm (`ipo`, `diagram: "ipo"`) · Variables (independent → dependent) (`variables`, `diagram: "variables"`)
- `scope-delimitations`: Two lists, scope and delimitations (`two-lists`) · Paragraphs (`paragraphs`)
- `significance`: Per beneficiary (`per-beneficiary`, `needsBeneficiaries`) · Paragraphs (`paragraphs`)
- `definition-of-terms`: Conceptual and operational (`both`) · Operational only (`operational`) · Conceptual only (`conceptual`)
- `themes` and every `theme-*` slot: Thematic (`thematic`) · Foreign and local (`foreign-local`) · Chronological (`chronological`)
- `respondents-sampling` and IMRaD `participants`: Population/sample table + text (`table-text`) · Text only (`text-only`)
- `data-analysis` and IMRaD `analysis`: Per specific question (`per-question`) · List of tools (`tool-list`)

- [ ] **Step 1: Write the failing tests**

```ts
it("gives Significance two formats with Per beneficiary first", () => {
  expect(formatsFor("significance").map((f) => f.key)).toEqual(["per-beneficiary", "paragraphs"]);
});
it("has no formats for an opening, a custom part, or Locale", () => {
  for (const slot of ["opening", "custom-my-part-ab12", "locale"]) expect(formatsFor(slot)).toEqual([]);
});
it("maps theme parts to the RRL formats", () => {
  expect(formatsFor("theme-screen-time-and-sleep").map((f) => f.key)).toEqual(["thematic", "foreign-local", "chronological"]);
});
it("reads a missing, foreign or garbage stored format as the default", () => {
  expect(resolveFormat("background", null)?.key).toBe("funnel");
  expect(resolveFormat("background", "per-beneficiary")?.key).toBe("funnel");
  expect(resolveFormat("background", "problem-first")?.key).toBe("problem-first");
  expect(resolveFormat("locale", "funnel")).toBeNull();
});
it("reads format options defensively", () => {
  expect(readFormatOptions({ beneficiaries: [" Students ", "Students", 3, "x".repeat(80)] }).beneficiaries).toEqual(["Students"]);
  expect(readFormatOptions("nope")).toEqual({ beneficiaries: [] });
});
it("marks only the Conceptual Framework formats as diagrams", () => { /* every format with diagram is under conceptual-framework */ });
```
Plus an SQL test in `test/research-section-parts-sql.test.ts` (or a new file on the same harness): the migration adds the three columns, nulls on existing rows; down removes them.

- [ ] **Step 2: Run** `npx vitest run test/research-part-formats.test.ts test/research-section-parts-sql.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the module, schema and migration.
- [ ] **Step 4: Run the same command.** Expected: PASS.
- [ ] **Step 5: Commit** `git commit -m "feat(research): part format catalogue and columns"`

---

### Task 2: Choosing a format in the part editor

**Files:**
- Modify: `src/features/research/server/sections.ts` (add `setPartFormat`)
- Modify: `src/features/research/actions/outline.ts` or `actions/draft.ts` (add `setPartFormatAction`; put it beside the other per-part actions)
- Modify: `src/features/research/server/section-draft.ts` (`DraftTabSection` and `readDraftSection` carry `format`, `formatOptions`, `aiContentFormat`)
- Modify: `src/features/research/ui/section-editor.tsx` (Format control above the mode picker; beneficiaries picker; outdated note)
- Modify: `src/features/research/ui/assist-mode-picker.tsx` only to accept a `blockedReason` that disables Structure/Draft
- Test: `test/research-sections.test.ts`, `test/research-section-editor.test.tsx`, `test/research-assist-mode-picker.test.tsx`

**Interfaces:**
- Consumes: Task 1 `formatsFor`, `resolveFormat`, `readFormatOptions`.
- Produces:
  ```ts
  export async function setPartFormat(userId: string, sectionId: string,
    input: { format: string; beneficiaries?: string[] }): Promise<boolean>;
  // false when: not the caller's, a chapter, or `format` not in formatsFor(slot). Writes format and formatOptions only.
  export function isAiOutdated(part: { slot: string; format: string | null; aiContent: string; aiContentFormat: string | null }): PartFormat | null;
  // returns the format the AI text was written for when it differs from the current resolved format, else null (put in part-formats.ts)
  ```

UI copy (exact): group label `Format`, options are the format labels with `description` as help text; beneficiaries label `Who benefits?` with `BENEFICIARY_SUGGESTIONS` as toggle chips plus `Add…` (free text, Enter to add); disabled reason `Pick at least one beneficiary first.`; outdated note as in Global Constraints. Format and beneficiaries save immediately (same pattern as the mode picker), with no cost.

- [ ] **Step 1: Write the failing tests**

```ts
it("saves a valid format and refuses one from another slot or on a chapter", async () => {
  expect(await setPartFormat(userId, significanceId, { format: "paragraphs" })).toBe(true);
  expect(await setPartFormat(userId, significanceId, { format: "funnel" })).toBe(false);
  expect(await setPartFormat(userId, chapterId, { format: "paragraphs" })).toBe(false);
});
it("stores cleaned beneficiaries with Per beneficiary", async () => { /* readFormatOptions applied */ });
```
```tsx
it("shows the Format control only for parts that have formats", () => { /* significance: yes; locale: no; opening: no */ });
it("disables Structure and Draft until a beneficiary is picked, Coach stays available", () => { /* … exact copy */ });
it("shows the outdated note when the AI text was written for another format", () => {
  /* aiContent set, aiContentFormat "paragraphs", format "per-beneficiary" →
     "Outdated: written for Paragraphs. Run again to match the new format." */
});
```

- [ ] **Step 2: Run** `npx vitest run test/research-sections.test.ts test/research-section-editor.test.tsx test/research-assist-mode-picker.test.tsx`. Expected: new cases FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run the same command.** Expected: PASS.
- [ ] **Step 5: Commit** `git commit -m "feat(research): format picker on parts"`

---

### Task 3: Formats and Question-phase answers in the prompts

**Files:**
- Modify: `src/features/research/server/drafting.ts` (`DraftSection`, `contextLines`)
- Modify: `src/features/research/server/draft-assist.ts` (`draftInputFor` passes the new fields)
- Modify: `src/features/research/server/section-draft.ts` (`readDraftSection` loads the project's question fields; `writeGeneratedProse` writes `aiContentFormat`)
- Create: `src/features/research/domain/question-feed.ts`
- Test: `test/research-drafting.test.ts`, `test/research-section-draft.test.ts`, create `test/research-question-feed.test.ts`

**Interfaces:**
- Consumes: Task 1 `resolveFormat`, `readFormatOptions`; existing `readQuestionFields` (`domain/project-fields.ts`).
- Produces:
  ```ts
  // DraftSection gains:
  format?: { key: string; label: string; instruction: string; diagram?: "ipo" | "variables" } | null;
  beneficiaries?: string[];
  questionLines?: string[];
  // question-feed.ts
  export function questionLines(slot: string, fields: QuestionFields): string[];
  ```
  `questionLines` returns lines only for `problem-statement`, `objectives`, `hypotheses`, `scope-delimitations`, `conceptual-framework`:
  - present data: `The student's specific questions (from their Question phase): 1. … 2. …`; `Their hypotheses: Null: … Alternative: …`; `Their scope: …; delimitations: …`; `Their variables: independent: …; dependent: …; mediating: …`.
  - missing data, one line each: `Their Question phase has no specific questions yet.` / `…no hypotheses yet.` / `…no delimitations yet.` / `…no variables yet.` (Coach can then point the gap out; Structure/Draft must use bracketed placeholders, per the existing rule.)
  `contextLines` adds, after the section line: `Format: <label>. <instruction>`, then `Beneficiaries to cover, one paragraph each: A, B.` when the format needs them, then `questionLines`. Both prose and Coach prompts use `contextLines`, so both get it.
  `writeGeneratedProse` sets `aiContentFormat` to the format key used (null when the part has no formats).

- [ ] **Step 1: Write the failing tests**

```ts
it("puts the format and beneficiaries in the prompt", () => {
  const prompt = buildProsePrompt(inputWith({ slot: "significance",
    format: { key: "per-beneficiary", label: "Per beneficiary", instruction: "One paragraph per group." },
    beneficiaries: ["Students", "Teachers"] }), "DRAFT", { strict: false });
  expect(prompt).toContain("Format: Per beneficiary. One paragraph per group.");
  expect(prompt).toContain("Beneficiaries to cover, one paragraph each: Students, Teachers.");
});
it("feeds the specific questions to the Statement of the Problem", () => {
  expect(questionLines("problem-statement", fields({ subQuestions: ["How long?", "How often?"] })))
    .toEqual(["The student's specific questions (from their Question phase): 1. How long? 2. How often?"]);
});
it("names a missing delimitation instead of inventing one", () => {
  expect(questionLines("scope-delimitations", fields({ scope: { inScope: ["Grade 10"], delimitations: [] } })))
    .toContain("Their Question phase has no delimitations yet.");
});
it("gives no question lines to Background", () => { expect(questionLines("background", fields({}))).toEqual([]); });
it("still never puts the part's own text in a Structure or Draft prompt", () => { /* existing guard test extended with a format set */ });
it("records which format produced the AI text", async () => { /* run Draft with format X; row.aiContentFormat === "X" */ });
```

- [ ] **Step 2: Run** `npx vitest run test/research-drafting.test.ts test/research-section-draft.test.ts test/research-question-feed.test.ts`. Expected: new cases FAIL.
- [ ] **Step 3: Implement.** Keep the request-size estimate honest: the added lines count toward `proseRequestSize`/`coachRequestSize`.
- [ ] **Step 4: Run the same command.** Expected: PASS.
- [ ] **Step 5: Commit** `git commit -m "feat(research): formats and question-phase answers steer drafting"`

---

### Task 4: Conceptual Framework diagram

**Files:**
- Modify: `src/features/research/server/drafting.ts` (prompt asks for a diagram; `validateProseResponse` reads it)
- Modify: `src/features/research/server/section-draft.ts` (`writeGeneratedProse` writes/clears `aiDiagram`)
- Create: `src/features/research/domain/framework-diagram.ts`, `src/features/research/ui/framework-diagram.tsx`
- Modify: `src/features/research/ui/section-editor.tsx` (render above the AI text), `src/features/research/server/export.ts` (AI column is not exported, so **no export change**; confirm with a test)
- Test: `test/research-drafting.test.ts`, create `test/research-framework-diagram.test.ts`, `test/research-section-editor.test.tsx`

**Interfaces:**
- Produces:
  ```ts
  export type FrameworkDiagram =
    | { kind: "ipo"; input: string[]; process: string[]; output: string[] }
    | { kind: "variables"; independent: string[]; dependent: string[]; moderating: string[] };
  export function readFrameworkDiagram(value: unknown, kind: "ipo" | "variables"): FrameworkDiagram | null;
  // strips [Sn]/[@id] markers, trims, drops empties, ≤ 6 items per box, each ≤ 80 chars; null if a required box is empty or kind mismatches
  export function diagramAsText(d: FrameworkDiagram): string; // "Input: a; b\nProcess: …\nOutput: …" for copying
  ```
  Prompt addition when `section.format.diagram` is set (Structure and Draft): `Also return "diagram": {"kind":"ipo","input":[…],"process":[…],"output":[…]}` (or the variables shape), with the rule `Diagram labels are short noun phrases, no citations, and use the student's variables when given.`

UI: three (IPO) or two-plus-optional-third (variables) bordered boxes with arrows, Graphite tokens, plain SVG or CSS boxes, labelled `AI diagram`; a `Copy as text` button using `diagramAsText`. Screen readers get the same content as a list.

- [ ] **Step 1: Write the failing tests**

```ts
it("reads a valid IPO diagram", () => {
  expect(readFrameworkDiagram({ kind: "ipo", input: ["Daily screen time"], process: ["Survey"], output: ["Attention scores"] }, "ipo"))
    .toEqual({ kind: "ipo", input: ["Daily screen time"], process: ["Survey"], output: ["Attention scores"] });
});
it("strips markers and caps labels and counts", () => {
  const d = readFrameworkDiagram({ kind: "ipo", input: ["Screen time [S1]", ...Array(9).fill("x")], process: ["a [@src]"], output: ["y".repeat(120)] }, "ipo")!;
  expect(d.input[0]).toBe("Screen time"); expect(d.input).toHaveLength(6);
  expect(d.process[0]).toBe("a"); expect(d.output[0]).toHaveLength(80);
});
it("returns null for a missing box or the wrong kind", () => { /* … */ });
it("saves the prose even when the diagram is broken", async () => { /* model returns paragraphs + bad diagram → aiContent saved, aiDiagram null */ });
it("clears the old diagram when the part is regenerated without one", async () => { /* … */ });
```
```tsx
it("renders the diagram boxes and copies it as text", async () => { /* … */ });
```

- [ ] **Step 2: Run** `npx vitest run test/research-framework-diagram.test.ts test/research-drafting.test.ts test/research-section-editor.test.tsx`. Expected: new cases FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run the same command.** Expected: PASS.
- [ ] **Step 5: Commit** `git commit -m "feat(research): conceptual framework diagram"`

---

### Task 5: Word targets add up; Refresh from Synthesis and from questions

**Files:**
- Modify: `src/features/research/domain/template-parts.ts` (add `splitChapterTarget`, `themeParts`, `missingFindingsParts`)
- Modify: `src/features/research/server/sections.ts` (`addStandardParts` re-splits; add `refreshThemeParts`, `refreshFindingsParts`)
- Modify: `src/features/research/server/outline.ts` (`createSkeleton`: the `rrl` chapter gets one part per theme when a theme map exists, else today's parts)
- Modify: `src/features/research/actions/outline.ts` (add `refreshThemePartsAction`, `refreshFindingsPartsAction`; `createOutlineAction` passes theme names)
- Modify: `src/features/research/ui/chapter-part-controls.tsx` (the two Refresh buttons, shown only on the `rrl` / `results` chapter and only when something would be added)
- Test: `test/research-template-parts.test.ts`, `test/research-chapter-parts.test.ts`, `test/research-chapter-parts-ui.test.tsx`

**Interfaces:**
- Consumes: `readThemeMap` (`domain/synthesis.ts`), the latest theme-map artifact read the way the Synthesis tab reads it; `startingParts`, `partContext`, existing `insertParts`.
- Produces:
  ```ts
  export const OPENING_SHARE = 0.1;
  export function splitChapterTarget(chapterTarget: number | null,
    parts: readonly { id: string; slot: string; templateShare: number | null }[]): Map<string, number | null>;
  // Opening alone → 100%. Opening with others → OPENING_SHARE, the rest split by templateShare re-normalised;
  // a custom part (templateShare null) takes the mean share of the others. Rounded; sums to chapterTarget ±1 per part.
  export function themeParts(themeNames: readonly string[]): { slot: string; title: string }[]; // slot "theme-" + kebab(name).slice(0, 40), deduped
  export function missingFindingsParts(subQuestions: readonly string[], existingParts: readonly { slot: string; title: string }[])
    : { slot: string; title: string }[]; // by findingsTitle match; new slots "findings-<next free n>"
  export async function refreshThemeParts(userId: string, chapterId: string): Promise<{ created: number } | null>;   // rrl chapter only
  export async function refreshFindingsParts(userId: string, chapterId: string): Promise<{ created: number } | null>; // results chapter only
  ```
  `addStandardParts` re-splits the chapter's part targets with `splitChapterTarget` in the same batched transaction. Button sub-text (exact): `Word targets in this chapter are re-split.` Refresh copy: `Refresh from Synthesis` / `Refresh from questions`, success `Added <n> part(s).`, nothing new `Already up to date.`

- [ ] **Step 1: Write the failing tests**

```ts
it("gives a lone Opening the whole target, and 10% once other parts exist", () => {
  expect([...splitChapterTarget(2000, [{ id: "o", slot: "opening", templateShare: null }]).values()]).toEqual([2000]);
  const m = splitChapterTarget(2000, [{ id: "o", slot: "opening", templateShare: null },
    { id: "a", slot: "background", templateShare: 0.5 }, { id: "b", slot: "significance", templateShare: 0.5 }]);
  expect(m.get("o")).toBe(200); expect(m.get("a")).toBe(900); expect(m.get("b")).toBe(900);
});
it("after Add standard parts on a migrated chapter, parts sum to the chapter target", async () => { /* ±1 per part */ });
it("Refresh from Synthesis adds one part per new theme, twice is a no-op, a renamed part is untouched", async () => { /* … */ });
it("Refresh from questions adds Findings parts for new sub-questions only", async () => { /* … */ });
it("createSkeleton makes theme parts when the project has a theme map", async () => { /* … */ });
it("refresh actions refuse other chapters and make no AI call", async () => { /* … */ });
```

- [ ] **Step 2: Run** `npx vitest run test/research-template-parts.test.ts test/research-chapter-parts.test.ts test/research-chapter-parts-ui.test.tsx`. Expected: new cases FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run the same command.** Expected: PASS.
- [ ] **Step 5: Commit** `git commit -m "feat(research): chapter targets add up; refresh parts from synthesis and questions"`

---

### Task 6: Ship

- [ ] **Step 1: Full checks** — `npm run typecheck && npm run lint && npm test && npm run build`. Expected: clean; report the count.
- [ ] **Step 2: Migrate the dev database** — `npx prisma migrate deploy` (no shadow database in this repo), then `npx prisma migrate status` shows up to date.
- [ ] **Step 3: Browser check, no paid actions:** Significance shows Format with Per beneficiary selected and the beneficiary chips; picking Paragraphs saves; Locale shows no Format; Conceptual Framework shows IPO / Variables; "Add standard parts" on a migrated chapter re-splits targets so the chapter's parts add up; Refresh from questions on Results adds nothing new on a project whose questions are already there ("Already up to date."). Delete any parts you added for the check.
- [ ] **Step 4: Commit and open the PR**

```bash
git add -A -- ':!build'
git commit -m "chore(research): 2b checks"
git push -u origin feat/research-part-formats
gh pr create --title "Research: part formats (2b)" --body "<summary, migration + down steps, test count, browser check>"
```
