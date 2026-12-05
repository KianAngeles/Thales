# Research piece 3: chat stays, one resizable side panel — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** In a research project the chat never disappears. Question, Sources, Synthesis, Outline, Draft, Review, Outputs, Citations and Project all open in one side panel beside it, and the student can drag the panel wider or narrower.

**Architecture:** Today `ProjectWorkspace` hides the chat whenever `?tab=<phase>` is set and shows that phase's panel in its place, while a separate context panel (`project-context-panel.tsx`: Sources, Outputs, Citations, Project) docks on the right. This plan merges the two: the phase panels become tabs of the existing context panel, the chat column is always rendered, and `?panel=<tab>` is the one URL key (old `?tab=` links are read as an alias). The panel gains a drag handle and a width remembered per user.

**Tech Stack:** Next.js 16 (App Router), React, Tailwind v4 (container queries), Vitest + Testing Library.

**Spec:** `docs/superpowers/specs/2026-12-04-research-chat-workspace-design.md`, section "3. Chat stays in the middle, one resizable side panel" (plus piece 1's deferred "Cite" helper). Prototype: `build/graphite-prototypes/ResearchFlow.dc.html`.

## Global Constraints

- The chat is mounted and visible on every project URL at ≥1024px. Opening, closing, switching or resizing the panel never unmounts it, never clears the composer text and never resets its scroll position.
- One panel. Tab order: Question · Sources · Synthesis · Outline · Draft · Review, then a divider, then Outputs · Citations · Project. Labels exactly those words.
- Width: default 560px, minimum 400px; the chat keeps at least 420px. Remembered per user in `localStorage` (existing per-user preference key pattern in `project-context-panel.tsx`), wrapped in try/catch; unreadable storage means the default. Double-click on the handle resets to 560.
- Handle accessibility: focusable, `role="separator"`, `aria-orientation="vertical"`, `aria-valuenow`/`aria-valuemin`/`aria-valuemax` in px, `aria-label="Resize panel"`, Left/Right arrows change the width by 24px, Home/End go to min/max.
- Docked when the space right of the project column fits 420 + 400px; otherwise the panel opens as a full-screen sheet over the chat with a `Back to chat` button. No horizontal page scroll at any width (check at 390, 1024, 1366, 1440, 1920).
- Project column (phases, project chats, Draft parts list) shows at ≥1280px; below that it is the existing drawer.
- URLs: `?panel=<question|sources|synthesis|outline|draft|review|outputs|citations|project>`. Every old `?tab=<phase>` link (including `&find=1`, `&upload=1`, `&section=`, `&mode=`, `&view=`, and hashes) opens the matching tab with the same extras. No old link may 404 or show a blank panel. Internal links are all rewritten to `?panel=`.
- Unsaved text in the Draft editor survives switching tabs and closing the panel (keep it mounted, as the workspace does today across phases).
- Graphite tokens only; no new colours.
- Never commit `build/graphite-prototypes`. Branch from up-to-date `main`. Don't deploy.

## Review Focus

1. An old bookmark `?tab=sources&find=1#scholar-search`: the Sources tab opens with Find papers expanded and the chat beside it (test, Task 1 + browser check).
2. A width saved on a 1920px screen, then the page opened at 1366px: the panel is clamped so the chat keeps 420px; nothing scrolls sideways (test, Task 2).
3. `localStorage` throws (private window): default width, no crash, resizing still works for the session (test, Task 2).
4. Typing in a Draft part, switching to Citations, then back: the unsaved text is still there (test, Task 3).
5. Typing in the chat composer, then opening, resizing and closing the panel: composer text and chat scroll position unchanged (test, Task 3).

---

### Task 1: One URL key for the panel

**Files:**
- Create: `src/features/research/domain/panel-param.ts`
- Modify: `src/features/research/domain/write-handoff.ts` (`draftHandoffHref`)
- Modify: every producer of `?tab=` found by `grep -rn "?tab=\|set(\"tab\"\|tab: \"" src app` — at the time of writing: `ui/research-chat.tsx` (2), `ui/project-context-content.tsx` (≈11), `ui/research-landing-composer.tsx` (3), `ui/draft-tab.tsx` (2), `ui/project-context-panel.tsx` (1), `ui/project-workspace.tsx` (3), `app/api/research/[projectId]/export/route.ts` (1)
- Modify: `app/(app)/research/[projectId]/page.tsx` (read the panel through `readPanelParam`; the server reads `searchParams.tab === "draft"` etc. today)
- Test (create): `test/research-panel-param.test.ts`; update `test/research-write-handoff.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export const PANEL_TABS = ["question","sources","synthesis","outline","draft","review","outputs","citations","project"] as const;
  export type PanelTab = (typeof PANEL_TABS)[number];
  export function readPanelParam(params: { panel?: string | string[]; tab?: string | string[] }): PanelTab | null;
  // `panel` wins; else `tab` (case-insensitive, first value of an array) mapped from the phase names; unknown → null
  export function panelHref(projectId: string, tab: PanelTab, extra?: Record<string, string>, hash?: string): string;
  // "/research/<encoded id>?panel=<tab>&<extra…>#<hash>"
  export function phaseToPanel(phase: ResearchPhase): PanelTab;
  ```
  `draftHandoffHref(projectId, sectionId, mode)` returns `panelHref(projectId, "draft", { section, mode }, "research-draft-section")`.

- [ ] **Step 1: Write the failing tests**

```ts
it.each([
  [{ tab: "sources" }, "sources"], [{ tab: "SOURCES" }, "sources"], [{ tab: ["draft", "review"] }, "draft"],
  [{ panel: "citations" }, "citations"], [{ panel: "outputs", tab: "draft" }, "outputs"],
  [{ tab: "nope" }, null], [{}, null],
])("reads %j as %s", (params, expected) => { expect(readPanelParam(params)).toBe(expected); });

it("builds panel links with extras and a hash", () => {
  expect(panelHref("p 1", "sources", { find: "1" }, "scholar-search")).toBe("/research/p%201?panel=sources&find=1#scholar-search");
});
it("the write handoff opens the Draft panel", () => {
  expect(draftHandoffHref("p1", "s1", "COACH")).toBe("/research/p1?panel=draft&section=s1&mode=COACH#research-draft-section");
});
it("no source file builds a ?tab= research link any more", async () => {
  // read the files listed above with fs and assert none contains "?tab=" or set("tab"
});
```

- [ ] **Step 2: Run** `npx vitest run test/research-panel-param.test.ts test/research-write-handoff.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the module, rewrite every producer to `panelHref` (or `?panel=`), and make the page read `readPanelParam(searchParams)` wherever it read `searchParams.tab`.
- [ ] **Step 4: Run** the same command plus `npx vitest run test/research-context-panel.test.tsx test/research-workspace-layout.test.tsx test/research-landing-composer.test.tsx` and fix assertions that pinned `?tab=` URLs. Expected: PASS.
- [ ] **Step 5: Commit** `git commit -m "feat(research): ?panel= is the one panel URL; ?tab= kept as an alias"`

---

### Task 2: Panel width and the drag handle

**Files:**
- Create: `src/features/research/domain/panel-width.ts`, `src/features/research/ui/panel-resizer.tsx`
- Modify: `src/features/research/ui/project-context-panel.tsx` (width state, persistence, docked rule)
- Test (create): `test/research-panel-width.test.ts`, `test/research-panel-resizer.test.tsx`

**Interfaces:**
- Produces:
  ```ts
  export const PANEL_DEFAULT = 560, PANEL_MIN = 400, CHAT_MIN = 420, PANEL_STEP = 24;
  export function canDock(available: number): boolean;                 // available >= CHAT_MIN + PANEL_MIN
  export function clampPanelWidth(wanted: number | null, available: number): number;
  // null → PANEL_DEFAULT; result within [PANEL_MIN, available - CHAT_MIN]; when available - CHAT_MIN < PANEL_MIN, returns PANEL_MIN (caller uses the sheet)
  export function readStoredWidth(raw: string | null): number | null;  // finite integer in 200..2000, else null
  // panel-resizer.tsx
  export function PanelResizer(props: { width: number; min: number; max: number;
    onChange: (width: number) => void; onReset: () => void }): JSX.Element;
  ```
  The docked panel's width is `clampPanelWidth(stored, dockWidth)` where `dockWidth` is the measured width of the area right of the project column (the existing `measureDock` ref measures it). It re-clamps on resize of that area. Dragging uses pointer events with pointer capture; the new width is saved on pointer up (not on every move) and on each arrow key.

- [ ] **Step 1: Write the failing tests**

```ts
it("defaults, clamps to the minimum, and keeps the chat's 420px", () => {
  expect(clampPanelWidth(null, 1200)).toBe(560);
  expect(clampPanelWidth(300, 1200)).toBe(400);
  expect(clampPanelWidth(900, 1100)).toBe(680);   // 1100 - 420
});
it("docks only when chat and panel minimums fit", () => {
  expect(canDock(820)).toBe(true); expect(canDock(819)).toBe(false);
});
it("ignores a stored width that is not a sane number", () => {
  for (const raw of [null, "", "abc", "NaN", "-5", "99999", "560.5"]) expect(readStoredWidth(raw)).toBeNull();
  expect(readStoredWidth("640")).toBe(640);
});
```
```tsx
it("is a labelled vertical separator with px values", () => {
  render(<PanelResizer width={560} min={400} max={700} onChange={vi.fn()} onReset={vi.fn()} />);
  const handle = screen.getByRole("separator", { name: "Resize panel" });
  expect(handle).toHaveAttribute("aria-orientation", "vertical");
  expect(handle).toHaveAttribute("aria-valuenow", "560");
});
it("arrows move 24px, Home/End jump, double-click resets", async () => {
  /* Left arrow → onChange(584) (dragging left widens a right-side panel); Right → 536; Home → 400; End → 700; dblclick → onReset */
});
it("survives localStorage throwing", () => {
  /* stub getItem/setItem to throw; render the panel; it shows at 560 and resizing calls onChange without crashing */
});
it("re-clamps a width saved on a wide screen when the window is narrower", () => { /* stored 900, dock 1100 → 680 */ });
```

- [ ] **Step 2: Run** `npx vitest run test/research-panel-width.test.ts test/research-panel-resizer.test.tsx`. Expected: FAIL.
- [ ] **Step 3: Implement.** Replace the docked `<aside>`'s fixed `w-[min(21.25rem,…)]` with the clamped width in an inline style, put `PanelResizer` on its left edge, and replace the `wideScreen`/`dockFits` rule with `canDock(dockWidth)`.
- [ ] **Step 4: Run** the same command plus `npx vitest run test/research-context-panel.test.tsx`. Expected: PASS.
- [ ] **Step 5: Commit** `git commit -m "feat(research): resizable side panel with remembered width"`

---

### Task 3: Phase panels move into the side panel; the chat stays

**Files:**
- Modify: `src/features/research/ui/project-context-panel.tsx` (`tabs`, `ProjectContextData.content`, tab rendering, sheet header)
- Modify: `src/features/research/ui/project-workspace.tsx` (always render the chat; phases nav opens panel tabs; drop the in-main phase sections and "Back to chat" links; project column at `xl`)
- Modify: `app/(app)/research/[projectId]/page.tsx` (pass the phase panels into `context.content` instead of `panels`)
- Test: `test/research-workspace-layout.test.tsx`, `test/research-context-panel.test.tsx`

**Interfaces:**
- Consumes: Task 1 `PanelTab`, `readPanelParam`, `panelHref`; Task 2 width/dock.
- Produces:
  ```ts
  // ProjectContextData.content becomes:
  content: Record<Exclude<PanelTab, "sources">, ReactNode>; // question, synthesis, outline, draft, review, outputs, citations, project
  // ProjectWorkspaceProps loses `panels`; the Sources tab keeps its own list + detail, and the phase Sources content
  // (Find papers form, upload, launch note) renders inside the Sources tab above the list.
  ```
  All tab contents stay mounted once first opened (hide inactive ones with `hidden`), so Draft's unsaved text and each tab's scroll survive switching. The toggle button in the chat header reads `Panel` (aria-label `Show project panel` / `Hide project panel`). The sheet (narrow screens) has a header row with `Back to chat` (closes the sheet) and the tabs. Escape closes both.

- [ ] **Step 1: Write the failing tests**

```tsx
it("keeps the chat on screen while a panel tab is open", () => {
  renderWorkspace({ url: "/research/p1?panel=draft" });
  expect(screen.getByRole("region", { name: /chat/i })).toBeVisible();          // or the chat's existing landmark
  expect(screen.getByRole("tabpanel", { name: "Draft" })).toBeVisible();
});
it("lists the nine tabs in order with a divider before Outputs", () => {
  expect(screen.getAllByRole("tab").map((t) => t.textContent)).toEqual(
    ["Question","Sources","Synthesis","Outline","Draft","Review","Outputs","Citations","Project"]);
});
it("a phase in the project column opens that tab instead of replacing the chat", async () => { /* click "Synthesis" → ?panel=synthesis; chat still visible */ });
it("keeps unsaved Draft text when switching tabs", async () => { /* type in part editor, click Citations, click Draft, text still there */ });
it("keeps the composer text and scroll when the panel opens and closes", async () => { /* type in composer; toggle Panel twice; value unchanged; scrollTop unchanged */ });
it("old ?tab=sources&find=1 opens Sources with Find papers expanded", () => { /* … */ });
it("on a narrow screen the panel is a sheet with Back to chat", async () => { /* canDock false → dialog with "Back to chat"; clicking it closes */ });
```

- [ ] **Step 2: Run** `npx vitest run test/research-workspace-layout.test.tsx test/research-context-panel.test.tsx`. Expected: new cases FAIL.
- [ ] **Step 3: Implement.** Move, don't rewrite, the existing phase components (`SynthesisTab`, outline panel, `DraftTab`, `ReviewTab`, question editor, Sources phase content). Delete the workspace code that only existed to swap chat and phase.
- [ ] **Step 4: Run** the same command, then the whole research suite `npx vitest run test/research-`. Fix tests that asserted the chat is hidden on a phase. Expected: PASS.
- [ ] **Step 5: Commit** `git commit -m "feat(research): phases open beside the chat in one panel"`

---

### Task 4: Panel content fits a narrow column

**Files:**
- Modify: `src/features/research/ui/section-editor.tsx` (two columns side by side only when the panel is ≥ 720px wide; stacked below that: your writing first, then the AI column)
- Modify: `src/features/research/ui/draft-tab.tsx` (its parts strip, which was for narrow screens, shows whenever the project column is hidden or the panel is narrower than 720px)
- Modify as needed: `ui/literature-matrix.tsx` (horizontal scroll inside its own box), `ui/synthesis-tab.tsx`, `ui/outline-board.tsx`, `ui/review-tab.tsx`, `ui/question-editor.tsx` (no fixed widths wider than 400px)
- Test: `test/research-section-editor.test.tsx` (class/structure), browser check for the rest

**Interfaces:**
- Make the panel body a size container (`@container/panel` in Tailwind v4) and use container variants (`@3xl/panel:` ≈ 768px is close; use an arbitrary `@[720px]/panel:` if needed) rather than viewport breakpoints inside panel content.

- [ ] **Step 1: Write the failing test**

```tsx
it("stacks your writing above the AI column inside a narrow panel", () => {
  render(<PanelContainer width={560}><SectionEditor {...props} /></PanelContainer>);
  const yours = screen.getByRole("region", { name: /your writing/i });
  const ai = screen.getByRole("region", { name: /ai/i });
  expect(yours.compareDocumentPosition(ai) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(yours.closest("[data-editor-columns]")).toHaveClass("@[720px]/panel:grid-cols-2");
});
```
(Container queries don't evaluate in jsdom; assert the classes and DOM order, and verify the visual result in the browser in Task 6.)

- [ ] **Step 2: Run** `npx vitest run test/research-section-editor.test.tsx`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Commit** `git commit -m "feat(research): panel content adapts to the panel's width"`

---

### Task 5: Entry points open chat + panel; the Cite helper

**Files:**
- Modify: `src/features/research/ui/research-landing-composer.tsx` (Ask / Search / Analyze / Write / Review open the project with the chat and the matching tab: Ask → no panel, Search → `sources` with `find=1`, Analyze → `synthesis`, Write → `draft`, Review → `review`)
- Modify: `src/features/research/ui/research-chat.tsx` (its two Sources links open the Sources tab instead of navigating away)
- Modify: `src/features/research/ui/project-context-content.tsx` (`ContextCitations` uncited rows get `Cite`)
- Modify: `src/features/research/ui/section-editor.tsx` (remember the last caret position of the open part; expose an insert-citation entry point the panel can call)
- Test: `test/research-landing-composer.test.tsx`, `test/research-chat-ui.test.tsx`, `test/research-context-panel.test.tsx`

**Interfaces:**
- Produces: a small client store or context (e.g. `useOpenPart()` in a new `ui/open-part-context.tsx`) holding `{ partId, insertAtCaret(marker: string): void } | null`, set by the section editor while a part is open.
- `Cite` (on each "In project, not cited" row) is enabled only when a part is open: it switches to the Draft tab and inserts `[@<sourceId>]` at the last caret position (end of text if none), then the normal autosave runs. With no open part the button is replaced by the hint `Open a part in Draft to cite this.` The source then moves to the references list on the next render.

- [ ] **Step 1: Write the failing tests**

```tsx
it.each([["Search", "?panel=sources&find=1"], ["Analyze", "?panel=synthesis"], ["Write", "?panel=draft"], ["Review", "?panel=review"]])(
  "landing mode %s opens the project with the chat and %s", async (mode, query) => { /* … */ });
it("Ask opens the project with no panel", async () => { /* … */ });
it("the chat's Add sources link opens the Sources tab without leaving the chat", async () => { /* … */ });
it("Cite inserts the citation marker at the caret of the open part", async () => {
  /* open part with text "AB", caret after "A", click Cite on source s9 → editor value "A[@s9]B", Draft tab selected */
});
it("Cite is replaced by a hint when no part is open", () => {
  expect(screen.getByText("Open a part in Draft to cite this.")).toBeInTheDocument();
});
```

- [ ] **Step 2: Run** `npx vitest run test/research-landing-composer.test.tsx test/research-chat-ui.test.tsx test/research-context-panel.test.tsx`. Expected: new cases FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Commit** `git commit -m "feat(research): entry points open beside the chat; Cite from the citations list"`

---

### Task 6: Ship

- [ ] **Step 1: Full checks** — `npm run typecheck && npm run lint && npm test && npm run build`. Expected: clean; report the count.
- [ ] **Step 2: Browser check** on the dev server, no paid actions, no student text saved (type into the composer and an editor only to check they survive, then clear without saving):
  - 1440px: chat and panel side by side; drag the handle both ways; reload — width kept; double-click resets to 560.
  - 1366px with a width saved at a wider size: chat keeps ≥420px.
  - 1024px: project column is a drawer; panel docks only if it fits, else sheet.
  - 390px (emulated): panel is a full-screen sheet with Back to chat; no sideways scroll.
  - Each of the nine tabs renders its content; Draft at 560px shows your writing above the AI column.
  - Old links: `?tab=sources&find=1#scholar-search`, `?tab=draft&section=<id>`, `?tab=synthesis&view=…` all open the right tab with the chat beside it.
  - Keyboard: Tab to the handle, arrows resize; Escape closes the panel and focus returns to the Panel button.
- [ ] **Step 3: Commit and open the PR**

```bash
git add -A -- ':!build'
git commit -m "chore(research): piece 3 checks"
git push -u origin feat/research-side-panel
gh pr create --title "Research: chat stays, one resizable side panel (3)" --body "<summary, old-link table, widths checked, test count>"
```
