# Upload details without unasked-for charges — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Uploading PDFs as sources never spends credits: details come free from a DOI/arXiv lookup or a title from the PDF, and the AI details step runs only when the student clicks a priced button.

**Architecture:** A free `fillDetailsForUpload` replaces the automatic `fillInMetadata` call in `addUploadedSourceAction`. The existing AI step moves behind a new server action with a quote-then-confirm flow, available on the upload result (all sources without details) and on each source's metadata section.

**Tech Stack:** Next.js 16 server actions, Prisma, Vitest + Testing Library.

**Spec:** `docs/superpowers/specs/2026-12-15-upload-metadata-consent-design.md`

## Global Constraints

- No metered call on upload. The AI step (`UsageFeature.RESEARCH_SOURCE_METADATA`) runs only from the new action after a shown price; each source's charge is capped at its share of the quote; a higher estimate returns the new price and runs nothing.
- Identifier rule: a single DOI before a References heading (`readHeaderDoi`), else an arXiv ID in the opening (new `readOpeningArxivId`). Lookup via the existing free identifier lookup. Everything written stays `metadataVerified: false`.
- No identifier, or lookup failure: title = PDF embedded title (if non-empty and not a file-ish string like "Microsoft Word - …"), else first markdown heading in the opening, else the file name without extension.
- Copy (exact): result lines `details found from its DOI` / `details found from its arXiv ID` / `details not confirmed`; buttons `Fill in details with AI · up to N credits` (single) and `Fill in details with AI for N papers · up to M credits` (several); confirm `Confirm`.
- Unchanged: duplicate checks, 50-source cap, the "same paper" merge offer, manual edit/confirm.
- Branch `fix/upload-metadata-consent` from up-to-date `main`. Don't deploy.

## Review Focus

1. **Upload of 3 PDFs, none with a DOI**: zero metered calls (spy on `runMetered`), three unconfirmed titles, one combined button (Task 1 + 3 tests).
2. **DOI only in the reference list**: no lookup, falls back to the PDF title (Task 1 test).
3. **Quote shown, then the student edited a title by hand before confirming**: the AI step skips sources whose details are now confirmed or edited, and the charge never exceeds the quote (Task 2 test).
4. **Embedded title "Microsoft Word - final.docx"**: ignored, next fallback used (Task 1 test).
5. **Another user's source id posted to the fill-in action** → refused, nothing charged (Task 2 test).

---

### Task 1: Free details on upload

**Files:**
- Create: `src/features/research/server/upload-details.ts`
- Modify: `src/features/research/domain/library-match.ts` (add `readOpeningArxivId`), `src/features/research/actions/sources.ts` (replace the `fillInMetadata` call in `addUploadedSourceAction`; result reports per-file `details: "doi" | "arxiv" | "none"`)
- Test: `test/research-upload-details.test.ts`, extend the upload action tests

**Interfaces:**
- Produces:
  ```ts
  export function readOpeningArxivId(opening: string): string | null; // e.g. "arXiv:2101.01234v2" → "2101.01234"
  export function pickUploadTitle(input: { embeddedTitle: string | null; opening: string; fileName: string }): string;
  export async function fillDetailsForUpload(userId: string, sourceId: string): Promise<"doi" | "arxiv" | "none">;
  ```
- `fillDetailsForUpload`: reads the source's document opening; DOI rule then arXiv; free lookup; writes details through the existing metadata writer with `metadataVerified: false`; else writes `pickUploadTitle`. Never meters.

- [ ] **Step 1: Failing tests:** DOI on page 1 → lookup called, `"doi"`; DOI only after "References" → no lookup, `"none"`, title from fallback; arXiv ID → `"arxiv"`; lookup throws → `"none"`; `pickUploadTitle` ignores "Microsoft Word - final.docx" and "untitled", uses `## Heading`, else file name without `.pdf`; upload action with 3 no-DOI files makes zero `runMetered` calls and returns `details: "none"` ×3.
- [ ] **Step 2: Run, confirm fail. Step 3: Implement. Step 4: Run, confirm pass.**
- [ ] **Step 5: Commit** `fix(research): free details on upload, no automatic AI step`.

---

### Task 2: The AI details step on request

**Files:**
- Modify: `src/features/research/actions/sources.ts` (move the body of `fillInMetadata` into `server/ai-source-details.ts`, unchanged in what it writes)
- Create: `src/features/research/server/ai-source-details.ts`, `src/features/research/actions/ai-source-details.ts`
- Test: `test/research-ai-source-details.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export async function quoteAiDetailsAction(input: { projectId: string; sourceIds: string[] }): Promise<{ credits: number; sourceIds: string[] } | { message: string }>;
  export async function fillAiDetailsAction(prev: { message?: string; filled?: number; quote?: number }, formData: FormData): Promise<{ message?: string; filled?: number; quote?: number }>;
  // formData: projectId, sourceId[], quotedCredits
  ```
- Eligible sources: owned, in the project, have a document with text, `metadataVerified: false`, and not edited by hand since upload (use the existing edited marker or compare to what Task 1 wrote). Quote = sum of each source's existing metadata estimate. Fill: re-quote; above `quotedCredits` → `{ quote }`, nothing runs; else run each source one at a time with `capChargeAtHold`-style cap at its share; stop on a usage-limit error and report how many were filled.

- [ ] **Step 1: Failing tests:** quote equals the sum of per-source estimates; ineligible sources (confirmed, edited, no text, another user's, another project's) are dropped from the quote and the fill; estimate above `quotedCredits` → `{ quote }`, no metered call; happy path fills 2 and returns `filled: 2`; usage limit after the first → `filled: 1` with the existing limit message.
- [ ] **Step 2: Run, confirm fail. Step 3: Implement. Step 4: Run, confirm pass.**
- [ ] **Step 5: Commit** `feat(research): fill in source details with AI on request`.

---

### Task 3: The buttons

**Files:**
- Modify: `src/features/research/ui/add-source-dialog.tsx` (upload result lines + combined button), the source metadata section (`ui/source-metadata-form.tsx`) (single button)
- Test: extend `test/research-add-source-dialog.test.tsx`, `test/research-source-metadata-form.test.tsx`

**Behaviour:** upload result lists each file with its details line; when any are `none`, the combined button shows; first click fetches the quote and shows `… · up to M credits` with `Confirm`/`Cancel`; confirm runs and shows `Filled in details for N papers.`; a returned `quote` replaces the price. Metadata section: the single button on unconfirmed sources with a document. Keyboard and 390px.

- [ ] **Step 1: Failing tests:** result lines per file; combined button only when some are `none`, labelled with the count; first click requests a quote and runs nothing; confirm posts `quotedCredits`; new quote replaces the price; single button hidden on confirmed sources.
- [ ] **Step 2: Run, confirm fail. Step 3: Implement. Step 4: Run, confirm pass.**
- [ ] **Step 5: Commit** `feat(research): ask before filling in details with AI`.

---

### Task 4: Ship

- [ ] **Step 1:** `npm run typecheck && npm run lint && npm test && npm run build`; report the count (3,297 before).
- [ ] **Step 2:** superpowers:requesting-code-review on the diff; fix or justify findings.
- [ ] **Step 3: Browser check, free:** in a throwaway project upload one PDF with a DOI on page 1 and one without (make them locally, no real paper text); confirm credits unchanged, the first shows `details found from its DOI`, the second `details not confirmed` with the button; open the quote and **Cancel**. Delete the project and the uploads; run the orphan dry run.
- [ ] **Step 4:** open the PR, merge once CI passes, pull, keep the dev server on main. Report the test count and credits before/after.
