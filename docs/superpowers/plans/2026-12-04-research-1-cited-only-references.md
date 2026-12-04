# Research piece 1: cited-only references — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The References list, its BibTeX and the paper export contain only sources cited in the student's own text; every other project source shows in a separate "In project, not cited" list.

**Architecture:** One rule change in `buildProjectReferences` (`src/features/research/server/references.ts`), which every reference consumer already goes through. It returns the cited entries plus a new `uncited` list. The Citations panel renders both; the export route needs no logic change beyond what the function returns.

**Tech Stack:** Next.js 16, TypeScript, Prisma, Vitest + Testing Library.

**Spec:** `docs/superpowers/specs/2026-12-04-research-chat-workspace-design.md` (section "1. References: cited works only"). This is piece 1 of 5. Pieces 2–5 each get their own plan, written after the previous piece merges, because each builds on the code the previous one leaves.

**Deferred to piece 3:** the spec's "Cite" helper on uncited sources (insert a citation at the cursor in the open part). It needs the Draft panel beside the chat, which piece 3 builds. Here, uncited rows link to the source instead. No "Export all as BibTeX" option.

## Global Constraints

- Only citations in `studentContent` count. Citations in `aiContent` never count.
- A cited source is listed even if its state is `EXCLUDED` (existing behaviour, keep it).
- IEEE: numbered by first citation, contiguous from 1. APA 7 / MLA 9: alphabetical (existing comparator).
- Reference metadata and the "No authors" / "No year" / "No title" / "Missing publication details" / "Unconfirmed metadata" issue labels are unchanged.
- Uncited sources are never dropped from view: they appear under the heading "In project, not cited".
- Branch from up-to-date `main` (after the Graphite stack and PR #173 are merged). Never commit `build/graphite-prototypes`.

## Review Focus

1. A source cited only in the AI column: it must not appear in References (test in Task 1).
2. An `EXCLUDED` source cited in student text: still listed, not in the uncited list (test in Task 1).
3. A `[@id]` marker for a source that no longer exists: ignored, no crash, no phantom entry (test in Task 1).
4. A project with sources but zero citations: References empty, every non-excluded source in "not cited", the Markdown export has no References heading (tests in Tasks 1 and 3).
5. IEEE numbers stay 1..n with no gaps once uncited sources are removed (test in Task 1).

---

### Task 1: Cited-only rule in `buildProjectReferences`

**Files:**
- Modify: `src/features/research/server/references.ts`
- Test (create): `test/research-references.test.ts`

**Interfaces:**
- Consumes: `classifySectionCitations(text, ids).resolved` (existing, returns cited source ids in text order); `formatReference`, `formatBibtex`, `readAuthors` (existing).
- Produces:
  ```ts
  export type UncitedSource = {
    id: string;
    title: string;
    authorLabel: string; // same short form as the in-text author: "Chen", "Chen & Okafor" (APA) / "Chen and Okafor", "Chen et al."
    year: number | null;
    issues: string[];   // same labels as entries' issues
  };
  export function buildProjectReferences(
    style: CitationStyle,
    sources: readonly StoredReferenceSource[],
    sections: readonly { studentContent: string }[],
  ): {
    entries: ReferenceEntry[];        // existing entry shape, now cited only
    uncited: UncitedSource[];         // non-EXCLUDED, not cited, alphabetical
    bibtex: () => string;             // cited only
  };
  ```
  Export the entry type as `ReferenceEntry` (`ReturnType<…>["entries"][number]`) so the panel and export can import it by name.

- [ ] **Step 1: Write the failing tests** in `test/research-references.test.ts` (mock `server-only` the same way neighbouring research tests do):

```ts
const s = (id: string, family: string, year: number, state = "INCLUDED") =>
  ({ id, title: "T " + id, authors: [{ given: "A", family }], year, state, metadataVerified: true });

it("lists only sources cited in the student's text", () => {
  const r = buildProjectReferences("APA7", [s("a","Chen",2023), s("b","Lind",2022)],
    [{ studentContent: "Claim [@a]." }]);
  expect(r.entries.map((e) => e.id)).toEqual(["a"]);
  expect(r.uncited.map((u) => u.id)).toEqual(["b"]);
});

it("ignores citations that only exist in the AI column", () => {
  // sections passed in carry studentContent only; aiContent markers must never reach here
  const r = buildProjectReferences("APA7", [s("a","Chen",2023)], [{ studentContent: "No citation." }]);
  expect(r.entries).toEqual([]);
  expect(r.uncited.map((u) => u.id)).toEqual(["a"]);
});

it("keeps an EXCLUDED source that is cited, and hides an EXCLUDED one that is not", () => {
  const r = buildProjectReferences("APA7",
    [s("a","Chen",2023,"EXCLUDED"), s("b","Lind",2022,"EXCLUDED")],
    [{ studentContent: "[@a]" }]);
  expect(r.entries.map((e) => e.id)).toEqual(["a"]);
  expect(r.uncited).toEqual([]);
});

it("ignores a marker for a source that is not in the project", () => {
  const r = buildProjectReferences("APA7", [s("a","Chen",2023)], [{ studentContent: "[@gone] [@a]" }]);
  expect(r.entries.map((e) => e.id)).toEqual(["a"]);
});

it("numbers IEEE entries 1..n by first citation with no gaps", () => {
  const r = buildProjectReferences("IEEE",
    [s("a","Chen",2023), s("b","Lind",2022), s("c","Okoye",2020)],
    [{ studentContent: "[@c] then [@a]." }]);
  expect(r.entries.map((e) => [e.id, e.number, e.citation])).toEqual([["c",1,"[1]"],["a",2,"[2]"]]);
});

it("sorts the uncited list alphabetically and gives the short author label", () => {
  const r = buildProjectReferences("APA7",
    [s("z","Zed",2020), { ...s("m","Mori",2021), authors: [{ given:"A", family:"Mori" }, { given:"B", family:"Silva" }] }],
    [{ studentContent: "" }]);
  expect(r.uncited.map((u) => [u.id, u.authorLabel, u.year])).toEqual([["m","Mori & Silva",2021],["z","Zed",2020]]);
});

it("puts only cited sources in BibTeX", () => {
  const r = buildProjectReferences("APA7", [s("a","Chen",2023), s("b","Lind",2022)], [{ studentContent: "[@a]" }]);
  expect(r.bibtex()).toContain("Chen");
  expect(r.bibtex()).not.toContain("Lind");
});
```

- [ ] **Step 2: Run to verify they fail**

Run: `npx vitest run test/research-references.test.ts`
Expected: FAIL (entries include "b"; `uncited` is undefined).

- [ ] **Step 3: Implement** in `references.ts`: `selected` = sources whose id is in `citationOrder` (drop the `state !== "EXCLUDED" ||` branch). Build `uncited` from sources that are not cited and not `EXCLUDED`, sorted with the existing alphabetical comparator, using the same `displayedAuthor` and `issues` logic as entries (extract both into small local helpers so entries and uncited share them). `bibtex` formats `selected` only.

- [ ] **Step 4: Run to verify they pass**

Run: `npx vitest run test/research-references.test.ts`
Expected: PASS (7 tests).

- [ ] **Step 5: Commit**

```bash
git add src/features/research/server/references.ts test/research-references.test.ts
git commit -m "feat(research): references list cited sources only"
```

---

### Task 2: Citations panel shows cited references and the "not cited" list

**Files:**
- Modify: `src/features/research/ui/project-context-content.tsx` (`ContextCitations`, ~lines 185–222)
- Modify: the server code that renders `ContextCitations` (find with `grep -rn "ContextCitations" app src`) to pass `uncited`
- Test: `test/research-context-panel.test.tsx` (add cases)

**Interfaces:**
- Consumes: `ReferenceEntry`, `UncitedSource` from Task 1.
- Produces: `ContextCitations` props gain `uncited: UncitedSource[]`. The `review` prop is no longer needed for the cited badge; remove it if nothing else in the component uses it, and update callers.

Copy (exact):
- Count line: `"{n} cited in your writing"` (shown when n > 0).
- Empty references: `"No references yet. A source appears here once you cite it in your own writing."`
- Uncited heading: `"In project, not cited"`, with count `"({n})"`.
- Uncited row: title, then `"{authorLabel} · {year}"` (`"n.d."` when year is null); `issues` in warning text with the existing "Fix metadata" link; an "Open source" link to `root + "/sources/" + id`.
- Remove the per-entry "Cited / Not cited" badge (every entry is cited now).
- "Copy references" and "Download BibTeX" stay and cover cited entries only. Hide both when there are no entries.

- [ ] **Step 1: Write the failing tests** in `research-context-panel.test.tsx`:

```tsx
it("shows only cited references with a count, and the rest under 'In project, not cited'", () => {
  render(<ContextCitations root="/research/p1" project={{ id: "p1", citationStyle: "APA7" }}
    references={[entry("a", "Chen, A. (2023). T a.")]}
    uncited={[{ id: "b", title: "T b", authorLabel: "Lind", year: 2022, issues: [] }]} />);
  expect(screen.getByText("1 cited in your writing")).toBeInTheDocument();
  expect(screen.getByRole("heading", { name: /In project, not cited/ })).toBeInTheDocument();
  expect(screen.getByText("Lind · 2022")).toBeInTheDocument();
  expect(screen.queryByText("Not cited")).not.toBeInTheDocument();
});

it("explains the empty state and hides copy/BibTeX when nothing is cited", () => {
  render(<ContextCitations root="/research/p1" project={{ id: "p1", citationStyle: "APA7" }}
    references={[]} uncited={[{ id: "b", title: "T b", authorLabel: "Lind", year: null, issues: [] }]} />);
  expect(screen.getByText(/No references yet\. A source appears here once you cite it/)).toBeInTheDocument();
  expect(screen.queryByText("Download BibTeX")).not.toBeInTheDocument();
  expect(screen.getByText("Lind · n.d.")).toBeInTheDocument();
});
```
(`entry(id, text)` is a small fixture building a `ReferenceEntry` with one plain-text part and no issues.)

- [ ] **Step 2: Run to verify they fail**

Run: `npx vitest run test/research-context-panel.test.tsx`
Expected: FAIL (no `uncited` prop, old copy).

- [ ] **Step 3: Implement** the panel changes and pass `uncited` from the server caller (it already calls `buildProjectReferences` or receives its result; thread `.uncited` through).

- [ ] **Step 4: Run to verify they pass**

Run: `npx vitest run test/research-context-panel.test.tsx`
Expected: PASS, including the file's existing tests (update any existing assertion that expected uncited sources inside the references list or the "Not cited" badge).

- [ ] **Step 5: Commit**

```bash
git add src/features/research/ui/project-context-content.tsx test/research-context-panel.test.tsx <caller files>
git commit -m "feat(research): citations panel separates uncited sources"
```

---

### Task 3: Export follows the rule, sweep other consumers, ship

**Files:**
- Check: `app/api/research/[projectId]/export/route.ts` (calls `buildProjectReferences` at line ~46)
- Check: every other use of `buildProjectReferences(...)`, `.entries` or `.bibtex()` (`grep -rn "buildProjectReferences\|\.bibtex()" app src`), e.g. Review/readiness counts
- Test: `test/research-export.test.ts` (add cases), or a new `test/research-export-references.test.ts` if the existing file only covers the account export

**Interfaces:**
- Consumes: Task 1's return shape. `buildProjectMarkdown` already prints only `references` it is given.

- [ ] **Step 1: Write the failing tests**

```ts
it("exports only cited sources under References", () => {
  const { entries } = buildProjectReferences("APA7", [s("a","Chen",2023), s("b","Lind",2022)], [{ studentContent: "[@a]" }]);
  const md = buildProjectMarkdown({ project: { title: "P", citationStyle: "APA7", researchQuestion: null },
    sections: [{ id: "x", title: "Intro", studentContent: "[@a]" }], references: entries });
  expect(md).toContain("## References (APA7)");
  expect(md).toContain("Chen");
  expect(md).not.toContain("Lind");
});

it("has no References heading when nothing is cited", () => {
  const { entries } = buildProjectReferences("APA7", [s("a","Chen",2023)], [{ studentContent: "" }]);
  const md = buildProjectMarkdown({ project: { title: "P", citationStyle: "APA7", researchQuestion: null },
    sections: [{ id: "x", title: "Intro", studentContent: "" }], references: entries });
  expect(md).not.toContain("## References");
});
```

- [ ] **Step 2: Run** `npx vitest run test/research-export.test.ts`. Expected: PASS already if Task 1 is correct (these pin the behaviour). If either fails, fix the caller, not the test.

- [ ] **Step 3: Sweep consumers.** For each other consumer found by the grep, confirm it wants cited-only (references, BibTeX, export, readiness "reference issues") and adjust. Anything that counted "references" to mean "project sources" must now read the source list directly. List each consumer and the decision in the PR description.

- [ ] **Step 4: Full checks**

Run: `npm run typecheck && npm run lint && npm test && npm run build`
Expected: all clean; report the test count.

- [ ] **Step 5: Browser check** (dev server): open a project's Citations panel. One source cited in your own text shows under references with "1 cited in your writing"; the others show under "In project, not cited". Download BibTeX contains only the cited one. Do not edit or save any student text during the check.

- [ ] **Step 6: Commit and open the PR**

```bash
git add -A -- ':!build'
git commit -m "test(research): export lists cited sources only"
git push -u origin feat/research-cited-references
gh pr create --title "Research: references list cited sources only" --body "<summary, consumer sweep decisions, test count>"
```
