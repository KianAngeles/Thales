# Page references on research chat replies — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Chat replies cite specific findings, each citation shows a verified location (`p. 345`, `PDF p. 4`, `§ Results`), and clicking it opens the paper in the side panel at that place with the backing quote highlighted.

**Architecture:** The card writer adds an exact `quote` to each finding; a pure locator finds the quote in the stored text and records the PDF page (from `[Page N]` markers) or section. Everything lives in the existing `sourceCard` JSON — **no schema change**. The chat's pack numbers findings (`[S2.3]`); on save the route rewrites those to stable `[@<sourceId>#<findingId>]` references; chips look the location up at render time and fall back to the paper chip when the finding is gone. The panel's source view gains an in-panel reader that opens at the location.

**Tech Stack:** Next.js 16, React, react-pdf (already used by `PdfSelectableViewer`), Prisma, Zod, Vitest + Testing Library.

**Spec:** `docs/superpowers/specs/2026-12-10-research-page-references-design.md`

## Global Constraints

- No location is better than a wrong one. Every shown location comes from the locator or verified metadata, never from model text.
- No model call is added. Locating is pure code. The only paid action is the existing card read ("Re-read for page links · up to N credits", student-started, quoted first).
- Labels (exact): `p. <printed>` when the printed page is known; `PDF p. <n>` otherwise; `§ <section heading>` for text-only sources. Chip text: `<Author Year> · <label>`. Highlight fallback: `Look for: "<quote>"`.
- Printed page: from **verified** metadata (`metadataVerified` and `pages` spanning exactly the PDF page count) first, else the text-verified running page number, else none. Computed at render.
- At most 3 sources per claim still holds; findings don't count separately.
- Student card edits keep each finding's `id`, `quote`, `pdfPage`, `section`; those four are never taken from the client.
- Chat stays mounted when a location opens (`panelHrefKeepingChat`).
- Draft, Outline and Readiness packs are unchanged (finding numbers are chat-only).
- Works at 390px. Graphite tokens only. Branch `feat/research-page-references` from up-to-date `main`. Don't deploy.

## Review Focus

1. **Card edited after a reply** (finding deleted, findings reordered): an old chip never shows another finding's page; deleted → paper chip (Task 5 test).
2. **Tampered card save**: a client posting `quote`/`pdfPage`/`id` changes nothing the locator set (Task 2 test).
3. **Quote appears twice or across a page break**: first occurrence; a quote spanning `[Page 4]`→`[Page 5]` takes the page where it starts (Task 1 test).
4. **Model writes `[S1, p. 12]` or `[S9.4]`** (no such source/finding): page label dropped silently; unknown finding → paper chip; unknown source → today's unresolved chip (Task 4 test).
5. **Unverified metadata page range**: label stays `PDF p. N` until the student verifies metadata (Task 3 test).

---

### Task 1: Finding shape and the locator

**Files:**
- Modify: `src/features/research/domain/source-card.ts` (finding type and reader)
- Create: `src/features/research/domain/locate-findings.ts`
- Test: `test/research-source-card.test.ts` (extend), `test/research-locate-findings.test.ts` (create)

**Interfaces:**
- Produces:
  ```ts
  export type SourceCardFinding = {
    claim: string; pageRef: string;
    id: string;                 // "" on cards made before this
    quote: string;              // kept only when located
    pdfPage: number | null; section: string | null;
  };
  export type SourceCard = { …existing; pageCount: number | null; printedPages: Record<string, string> };
  // printedPages: findingId → text-verified running page number

  export function locateFindings(
    text: string,
    findings: readonly { id: string; quote: string; pageRef: string }[],
  ): { pageCount: number | null; located: Record<string, { quote: string; pdfPage: number | null; section: string | null; printedPage: string | null }> };
  export function normaliseForMatch(text: string): string;
  ```
- `readSourceCard` reads the new fields defensively (bad types → empty/null), never throws; old cards read with `id: ""`, `quote: ""`, nulls.
- Locator: normalise (collapse whitespace, join `-\n` hyphenation, NFKC for ligatures, straight quotes); quotes under 6 words or over 60 are skipped; first occurrence wins; `pdfPage` = nearest preceding `[Page N]`; `section` = nearest preceding markdown heading when the text has no page markers; `printedPage` = `pageRef`'s number only if it appears as a standalone line on that page; `pageCount` = highest `[Page N]`, else null.

- [ ] **Step 1: Failing tests.** Reader: old card → `id: ""`, `quote: ""`, `pdfPage: null`; `pdfPage: "4"` (string) → null. Locator: quote on page 4 → `pdfPage: 4`; quote with a line-break hyphen ("sig-\nnificantly") found; quote spanning a page break → start page; quote in two places → first; quote not in text → absent from `located`; 4-word quote → skipped; Europe PMC text with `## 2.1 Results` and no markers → `section: "2.1 Results"`, `pdfPage: null`; `pageRef: "p. 345"` with a standalone `345` line on that page → `printedPage: "345"`, without it → null; `pageCount` = 12 for markers up to `[Page 12]`.
- [ ] **Step 2: Run, confirm fail** (`npx vitest run test/research-source-card.test.ts test/research-locate-findings.test.ts`).
- [ ] **Step 3: Implement.** **Step 4: Run, confirm pass.**
- [ ] **Step 5: Commit** `feat(research): finding quotes and a pure locator`.

---

### Task 2: The card writer records quotes; edits keep them

**Files:**
- Modify: `src/features/research/server/source-cards.ts` (prompt line, JSON schema, write path)
- Modify: `src/features/research/domain/source-card.ts` (`CARD_RULES_VERSION = 3`)
- Modify: the card save action used by `ui/source-card-editor.tsx` (find it from the editor's form action)
- Test: extend the source-card generation and card-save tests

**Interfaces:**
- Consumes: Task 1 `locateFindings`.
- Prompt adds to each finding `"quote"`: a short passage (8–40 words) copied exactly from the paper that supports the claim, or empty; never paraphrased, never invented. Schema requires `claim`, `pageRef`, `quote`.
- After generation, when the source's document has `extractedText`, assign each finding a new `id` (cuid or `crypto.randomUUID()`), run `locateFindings`, store located fields, `pageCount`, `printedPages`, `rulesVersion: 3`. Without stored text (card read straight from a PDF file), ids are still assigned and locations stay null.
- Card save (editor): merge by `id` with the stored card. `id`, `quote`, `pdfPage`, `section` come only from the stored finding with that id; a finding without a known id (new one) gets a fresh `id` and no location. `printedPages` entries for removed ids are dropped.

- [ ] **Step 1: Failing tests:** generated card with a quote present in the text → stored `pdfPage`; quote not in the text → `quote: ""`, `pdfPage: null`; no `extractedText` → ids set, locations null; save posting `quote: "x"`, `pdfPage: 99` for an existing id → stored values unchanged; save with an unknown id → fresh id, no location; reordering findings in a save keeps each id with its own location; no extra model call (spy count unchanged).
- [ ] **Step 2: Run, confirm fail. Step 3: Implement. Step 4: Run, confirm pass.**
- [ ] **Step 5: Commit** `feat(research): source cards keep verified finding locations`.

---

### Task 3: Location labels and links

**Files:**
- Create: `src/features/research/domain/finding-location.ts`
- Test: `test/research-finding-location.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export type FindingLocation = { findingId: string; label: string; quote: string; pdfPage: number | null; section: string | null };
  export function findingLocation(
    source: { metadataVerified: boolean; pages: string | null },
    card: Pick<SourceCard, "pageCount" | "printedPages">,
    finding: SourceCardFinding,
  ): FindingLocation | null;           // null when the finding has no id or no location
  export function findingHref(projectId: string, chatSessionId: string | null, sourceId: string, findingId: string): string;
  // panelHrefKeepingChat(projectId, chatSessionId, "sources", { source: sourceId, finding: findingId }, "source-reader")
  ```
- Label order: verified metadata range (`"341–352"`, `"341-352"`, `"pp. 341-352"`) whose length equals `pageCount` → `p. ${first + pdfPage - 1}`; else `printedPages[id]` → `p. ${it}`; else `PDF p. ${pdfPage}`; text-only → `§ ${section}`.

- [ ] **Step 1: Failing tests:** verified range 341–352 with 12 pages, pdfPage 4 → `p. 344`; same range unverified → `PDF p. 4`; range 341–350 with 12 pages → falls through; `printedPages` hit → `p. 345`; section only → `§ 2.1 Results`; no id → null; `findingHref` keeps `chat=`.
- [ ] **Step 2: Run, confirm fail. Step 3: Implement. Step 4: Run, confirm pass.**
- [ ] **Step 5: Commit** `feat(research): finding location labels`.

---

### Task 4: The chat cites findings and stores stable references

**Files:**
- Modify: `src/features/research/server/source-pack.ts` (`renderPack(packed, { numberFindings?: boolean })`)
- Modify: `src/features/research/server/research-chat.ts` (use `numberFindings: true`)
- Modify: `src/features/research/domain/chat-citations.ts` (rule text, segmenter)
- Modify: `app/api/research/messages/route.ts` (rewrite on save; `saved` event carries the stored text)
- Modify: `src/features/research/ui/research-chat.tsx` (replace the streamed text with the `saved` event's text)
- Test: `test/research-chat-citations.test.ts` (extend), messages route tests, a pack test

**Interfaces:**
- Pack, chat only: each finding line starts `F<n>:` (1-based, card order). Other callers' output is byte-identical.
- Rule adds: "To point at one finding, write [S2.3] (source 2, finding 3). Never write page numbers; the app adds them."
- Segmenter output: `{ kind: "citation"; sourceId: string | null; findingId?: string }`. Accepts `[S2.3]` (resolved via a `findingIdsBySource: Record<string, string[]>` argument; missing finding → paper only), `[@<sourceId>#<findingId>]` (stored form), and drops labels matching `/^(?:p|pp|page|pages)\.?\s*\d/i` inside a citation group.
  ```ts
  export function segmentResearchChatCitations(text: string, sourceIds: readonly string[], findingIdsBySource?: Readonly<Record<string, readonly string[]>>): ChatCitationPart[];
  export function storeFindingCitations(text: string, sourceIds: readonly string[], findingIdsBySource: Readonly<Record<string, readonly string[]>>): string;
  // [S2.3] → [@<sourceId>#<findingId>]; [S2] unchanged; unresolvable finding → [S2]
  ```
- Route: build `findingIdsBySource` from the packed cards (same order as the pack), store `storeFindingCitations(fullText, …)`, send it in the `saved` event as `text`.

- [ ] **Step 1: Failing tests:** `[S2.3]` → source 2 + its third finding id; `[S2.9]` (no 9th) → paper only; `[S9.1]` → unresolved; `[S1, p. 12]` → one chip, no unresolved; `[@src#f1]` round-trips; `storeFindingCitations` leaves `[S2]` and prose page mentions alone; chat pack lines start `F1:`; Draft pack output unchanged (snapshot); route stores the rewritten text and the `saved` event carries it.
- [ ] **Step 2: Run, confirm fail. Step 3: Implement. Step 4: Run, confirm pass.**
- [ ] **Step 5: Commit** `feat(research): chat cites findings with stable references`.

---

### Task 5: Location chips

**Files:**
- Modify: `src/features/research/ui/research-chat-markdown.tsx`
- Modify: `app/(app)/research/[projectId]/page.tsx` (pass locations)
- Test: `test/research-chat-markdown.test.tsx` (extend)

**Interfaces:**
- Consumes: Task 3 `findingLocation`, `findingHref`; Task 4 segmenter.
- Page computes `findingLocations: Record<string /*sourceId*/, Record<string /*findingId*/, FindingLocation>>` from the project's sources once per render, and `findingIdsBySource`; both go to `ResearchChat` → `ResearchChatMarkdown`.
- A citation with a `findingId` that has a location renders `<Author Year> · <label>` as a link to `findingHref(…)`; tooltip and `aria-label` include the quote. Missing finding or no location → today's paper chip. Unresolved stays as today.

- [ ] **Step 1: Failing tests:** stored `[@s1#f2]` with a location renders `Okano 2019 · p. 344` linking to `…panel=sources&source=s1&finding=f2…chat=…`; finding deleted from the card → paper chip; finding exists but no location → paper chip; `<script>` in a quote renders as text; chip fits 390px (no overflow class missing: assert `min-w-0`/truncate classes).
- [ ] **Step 2: Run, confirm fail. Step 3: Implement. Step 4: Run, confirm pass.**
- [ ] **Step 5: Commit** `feat(research): page chips on chat replies`.

---

### Task 6: Open the paper at the location, in the panel

**Files:**
- Modify: `src/features/documents/ui/pdf-selectable-viewer.tsx` (`initialPage?: number`, `highlight?: string`, `onHighlightMissed?: () => void`)
- Modify: `src/features/research/ui/source-reader.tsx`, `src/features/research/ui/source-text-reader.tsx` (`scrollToSection?: string`, `highlight?: string`)
- Modify: `src/features/research/server/context-panel.ts` and `ui/project-context-content.tsx` (`ContextSourceDetail` shows a reader when `finding` is in the URL)
- Test: viewer and reader tests; context panel test

**Interfaces:**
- Consumes: Task 3 `findingLocation`.
- `readProjectContextSource(…, sourceId, findingId?)` additionally returns, only when `findingId` resolves: `reader: { kind: "pdf"; fileUrl: string } | { kind: "text"; text: string } | null` (signed URL via the same helper `app/(app)/research/[projectId]/sources/[sourceId]/page.tsx` uses) and the `FindingLocation`.
- `ContextSourceDetail` renders, above the card: the reader at the location (`initialPage` / `scrollToSection`, `highlight` = quote), with the heading `PDF, page <n>` or `<section>`. Highlight not placed → `Look for: "<quote>"` line above the page. If the PDF fails to load and the document has `extractedText`, show the text reader scrolled to the quote instead (spec edge case). `reader: null` (no file and no text) → the source card with that finding highlighted.
- Highlight: normalise the page's text-layer spans with `normaliseForMatch` and mark the spans covering the quote; give up rather than mark a partial guess.

- [ ] **Step 1: Failing tests:** viewer with `initialPage: 4` scrolls page 4 into view (mock react-pdf); quote present in page 4 text layer → marked spans; absent → `onHighlightMissed` and the Look-for line; text reader scrolls to the heading and marks the quote; `finding` for another user's source → no reader (owner-scoped); unknown finding id → panel shows the source as today; `chat=` preserved in the panel URL.
- [ ] **Step 2: Run, confirm fail. Step 3: Implement. Step 4: Run, confirm pass.**
- [ ] **Step 5: Commit** `feat(research): open a source at a finding's page`.

---

### Task 7: "Re-read for page links"

**Files:**
- Modify: the source row (`ui/source-row-presentation.tsx` or where card actions live) and `ContextSourceDetail`
- Test: extend the source row / card tests

**Behaviour:** shown only when the source's document has `extractedText` (extraction READY) and `readCardRulesVersion(card) < 3`. Text: `Re-read for page links · up to <N> credits` using the existing single-card regeneration action and its quote. When `cardEditedAt` is set, the button first shows `Re-reading replaces your edits to this card.` with `Re-read anyway`. Not shown for cards with no stored text.

- [ ] **Step 1: Failing tests:** v2 card with text → shown with the existing quote; v3 card → hidden; no extracted text → hidden; edited card → warning step first; nothing runs without the click.
- [ ] **Step 2: Run, confirm fail. Step 3: Implement. Step 4: Run, confirm pass.**
- [ ] **Step 5: Commit** `feat(research): re-read a card for page links`.

---

### Task 8: Ship

- [ ] **Step 1:** `npm run typecheck && npm run lint && npm test && npm run build`; report the count (2,795 before).
- [ ] **Step 2:** superpowers:requesting-code-review against this plan and the spec; fix or justify each finding in the PR body.
- [ ] **Step 3: Browser check** in a throwaway project (deleted afterwards). **One paid card read is allowed** (one paper with saved full text; state the quote and credits before/after). Then one chat question about it (normal chat cost; state it). Check: the reply has a location chip; clicking opens the panel at that page with the quote highlighted (or the Look-for line), chat still open; edit the card to delete that finding → the chip becomes a paper chip after reload; a Europe PMC paper (if one is readily available) shows `§ …`; 390px and 1440px; keyboard to the chip and Enter.
- [ ] **Step 4:** commit, push, `gh pr create --title "Research: page references on chat replies"` with summary, credits spent, review findings, test count.
