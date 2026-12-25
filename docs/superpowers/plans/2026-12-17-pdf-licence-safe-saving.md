# Save papers only under clearly reusable licences — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Thales automatically saves a PDF or Europe PMC text only when its licence is CC0, public domain or CC BY; other papers are added as abstracts with a clear "add the PDF yourself" path.

**Architecture:** One pure `isReusableLicence` replaces the arXiv-only check in `mayStoreScholarPdf` and the any-CC check in `mayStoreEuropePmcText`. Labels and the post-add outcome read the same function, so the promise before adding and what happens after can't disagree.

**Tech Stack:** TypeScript, React, Vitest + Testing Library.

**Spec:** `docs/superpowers/specs/2026-12-17-pdf-licence-safe-saving-design.md`

## Global Constraints

- Reusable (true): `cc0`, `cc0-1.0`, `public-domain`, `pd`, `cc-by`, `cc-by-<version>` (e.g. `cc-by-4.0`), and the creativecommons.org URLs `…/publicdomain/zero/…`, `…/publicdomain/mark/…`, `…/licenses/by/<version>/`. Case-insensitive, trimmed.
- Not reusable (false): null/empty, `cc-by-sa*`, `cc-by-nc*`, `cc-by-nd*`, their URLs, `other-oa`, `publisher-specific-oa`, `implied-oa`, anything else.
- Applies to every host (arXiv included) and to Europe PMC text. Student uploads and Library documents are untouched. Existing saved copies are not removed.
- Copy (exact): before adding `Open PDF · we'll try to save it` (some link reusable) / `Free to read · add the PDF yourself` (a PDF exists, none reusable); after adding `Added: abstract only. Its licence doesn't let Thales keep a copy.`
- Branch `fix/pdf-licence-safe-saving` from up-to-date `main`. Don't deploy. **Show each task's failing test output before writing its code.**

## Review Focus

1. **arXiv paper with CC BY-SA** (allowed before): now not saved, label `Free to read · add the PDF yourself` (Task 1 + 2 tests).
2. **OpenAlex `cc-by-nc` on the publisher link but `cc-by` on a repository copy**: the repository copy is saved (Task 1 test through `rankPdfLinks`).
3. **Europe PMC article under CC BY-NC** (Harand case): no full text saved, falls through to PDF links, which are also checked (Task 1 test).
4. **Licence URL with a trailing slash or `http://`**: still recognised (Task 1 test).
5. **Student uploads a CC BY-NC paper themselves**: stored as today (Task 1 regression test on the upload path).

---

### Task 1: One licence rule

**Files:**
- Modify: `src/features/research/domain/scholar-pdf.ts` (add `isReusableLicence`; `mayStoreScholarPdf` uses it for every host), `src/features/research/server/scholar/europe-pmc.ts` (`mayStoreEuropePmcText` uses it)
- Test: extend `test/research-scholar-pdf.test.ts` and the Europe PMC tests

**Interfaces:**
- Produces: `export function isReusableLicence(licence: string | null | undefined): boolean;` (`mayStoreScholarPdf(url, licence)` keeps its signature.)

- [ ] **Step 1: Failing tests:** every true and false value in Global Constraints; `mayStoreScholarPdf("https://example.org/a.pdf", null)` → false (was true); arXiv + `cc-by-sa-4.0` → false (was true); `rankPdfLinks` with a `cc-by-nc` publisher link and a `cc-by` repository link → only the repository link; `mayStoreEuropePmcText("cc by-nc")` → false, `("cc by")` → true; the student upload path still stores a PDF (no licence check called).
- [ ] **Step 2: Run, show the failures. Step 3: Implement. Step 4: Run, confirm pass.**
- [ ] **Step 5: Commit** `fix(research): save papers only under reusable licences`.

---

### Task 2: Labels and outcomes

**Files:**
- Modify: `src/features/research/domain/scholar-access.ts` (label), the results card and Find papers row outcome where `not-allowed` is shown
- Test: extend `test/research-scholar-access.test.ts` and `test/research-chat-papers-card.test.tsx`

**Behaviour:** label from `canStoreScholarPdf` (now licence-strict): reusable link → `Open PDF · we'll try to save it`; PDF exists but none reusable → `Free to read · add the PDF yourself`; abstract/metadata-only unchanged. A `not-allowed` outcome after adding shows `Added: abstract only. Its licence doesn't let Thales keep a copy.` with the existing `Open paper` and `Add PDF`.

- [ ] **Step 1: Failing tests:** labels for `cc-by`, `cc-by-nc`, null licence with a PDF, no PDF; the outcome line and both actions on a `not-allowed` row in the chat card and in Find papers.
- [ ] **Step 2: Run, show the failures. Step 3: Implement. Step 4: Run, confirm pass.**
- [ ] **Step 5: Commit** `fix(research): say when a licence stops Thales keeping a copy`.

---

### Task 3: Ship

- [ ] **Step 1:** `npm run typecheck && npm run lint && npm test && npm run build`; report the count (3,366 before).
- [ ] **Step 2:** superpowers:requesting-code-review on the diff; fix or justify findings.
- [ ] **Step 3: Browser check, free:** search "find papers on sleep and academic performance" in a throwaway project; report each result's label; add two (one labelled `Free to read…` if any) and report the outcomes. Delete the project and run the orphan dry run. Credits before and after.
- [ ] **Step 4:** open the PR, merge once CI passes, pull, keep the dev server on main. Report the test count.
