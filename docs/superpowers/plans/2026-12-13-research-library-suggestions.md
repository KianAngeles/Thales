# Library suggestions in research — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Suggest Library documents that look like papers when a student searches for papers or has no sources yet, let them add those (and any uploaded Library PDF) to a project in one click without re-uploading, and warn before deleting a Library document a project uses.

**Architecture:** Two pure functions (paper check, topic match) run over a light, SQL-sliced read of the student's Library at request time (approach A, no schema change). Matches are stored on the existing papers and no-sources chat cards as `libraryMatches`, annotated live on load like web rows, and imported through the existing chat import route using `library:<documentId>` keys, which call `createSourceFromDocument` with free-only metadata.

**Tech Stack:** Next.js 16, React, Prisma, Zod, Vitest + Testing Library.

**Spec:** `docs/superpowers/specs/2026-12-13-research-library-suggestions-design.md`

## Global Constraints

- Matching and adding spend **no credits** and call **no model**. Metadata comes from the existing free DOI lookup (single DOI on the opening) or the document title, marked unconfirmed. Never `fillInMetadata` on this path.
- Candidates for suggestions: the student's own documents, `origin` `LIBRARY` or `CHAT_ATTACHMENT`, `extractionStatus` `READY`. Never `RESEARCH_SOURCE`. Read `id`, `title`, `createdAt` and `left("extractedText", 4000)` only.
- Suggest only when the document looks like a paper and at least half the query's topic words (minimum 2) match. Top 5 in the results card, top 3 in the no-sources reply.
- A Library document added to a project keeps its `origin` and stays in the Library; deleting the project or the source never touches it.
- Copy (exact): group heading `From your Library`; locked `In project`; deleted `Removed from your Library`; picker button `Add from Library`; tag `Looks like a paper`; disabled `Still being read`; delete-dialog line `Used as a source in N research project(s). Those sources keep their citation and card, but lose the PDF.` (`project` when N is 1).
- Works at 390px. Graphite tokens only. Branch `feat/research-library-suggestions` from up-to-date `main`. Don't deploy.

## Review Focus

1. **Lecture slides with a DOI in a reference slide, or the word "Abstract" once**: not suggested; two signals required unless the DOI is a single first-page DOI (Task 1 test).
2. **Library paper whose DOI equals a project source**: metadata-only discovered source → document attached to it, no second source; source with its own document → `In project`, nothing created (Task 3 test).
3. **Another user's document id in a `library:` key, or a `RESEARCH_SOURCE` document id**: refused as `unknown`, nothing created (Task 3 test).
4. **Web search returns zero or is unavailable, Library has a match**: a card with only the Library group and the existing message line; rate-limited still returns 429 with nothing saved (Task 2 test).
5. **Library document deleted after a card stored it**: row shows `Removed from your Library`, can't be ticked, import returns `unknown` (Task 2 + 3 tests).

---

### Task 1: Paper check and topic match (pure)

**Files:**
- Create: `src/features/research/domain/library-match.ts`
- Test: `test/research-library-match.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export type LibraryCandidate = { id: string; title: string; createdAt: Date; opening: string };
  export function looksLikePaper(opening: string): boolean;
  export function matchLibrary(query: string, candidates: readonly LibraryCandidate[], limit: number): { documentId: string; title: string; score: number }[];
  ```
- `looksLikePaper`: true for a single DOI (`readUploadedDoi`) in the opening, or at least two of: "Abstract" at a line start, a journal/volume/issue pattern (`Vol.`, `Journal of`, `pp.`, `Issue`), a `Keywords:` line, `References`/`Bibliography` at a line start.
- `matchLibrary`: topic words from the query using `MIN_TOPIC_TERM_LENGTH` and `TOPIC_STOP_WORDS`; score = distinct words in the title ×2 + distinct words in the opening; keep `looksLikePaper` documents with ≥ half the query words (minimum 2) present; best score first, ties by newest `createdAt`; cap at `limit`.

- [ ] **Step 1: Failing tests.** Paper opening with "Abstract" + "Journal of Sleep Research, Vol. 12" → true; opening with a single `doi:10.1234/abc` → true; lecture slides text with "Week 3 · Sleep and memory" and one "abstract" mid-sentence → false; slides listing two different DOIs on a references slide → false. Match: query "sleep and academic performance" vs paper "Sleep quality and academic performance in college students" → included; vs paper about "academic integrity" (1 of 3 words) → excluded; vs slides that match all words → excluded; limit 3 of 5 matches returns the 3 best; tie → newest first.
- [ ] **Step 2: Run, confirm fail** (`npx vitest run test/research-library-match.test.ts`). **Step 3: Implement. Step 4: Run, confirm pass.**
- [ ] **Step 5: Commit** `feat(research): library paper check and topic match`.

---

### Task 2: Matches on chat cards

**Files:**
- Create: `src/features/research/server/library-candidates.ts`
- Modify: `src/features/research/domain/chat-reply.ts` (card schemas)
- Modify: `src/features/research/server/chat-search.ts` (`runChatPaperSearch`, `annotateResearchCards`, the no-sources card builder)
- Test: `test/research-library-candidates.test.ts`, extend `test/research-chat-search.test.ts` and `test/research-chat-card-storage.test.ts`

**Interfaces:**
- Consumes: Task 1.
- Produces:
  ```ts
  export async function listLibraryCandidates(userId: string): Promise<LibraryCandidate[]>; // origin LIBRARY|CHAT_ATTACHMENT, READY, opening via left(…, 4000)
  // chat-reply.ts
  export type LibraryMatch = { documentId: string; title: string };
  // PapersCard and NoSourcesCard gain: libraryMatches?: LibraryMatch[]  (max 5 / max 3)
  // live, never stored: libraryLive?: Record<string /*documentId*/, { state: "addable" | "in-project" | "removed"; sourceId?: string }>
  ```
- `runChatPaperSearch`: run Library matching first (independent of the web search). Zero web results or unavailable **and** Library matches → a papers card with `results: []`, `libraryMatches`, and the existing message as the card's note; otherwise today's text reply. Rate-limited → unchanged. Web results whose DOI equals a Library match's opening DOI are dropped from `results` (shown once, in the Library group).
- No-sources card stores up to 3 matches for its `suggestQuery`.
- `annotateResearchCards` fills `libraryLive`: document gone or not the user's → `removed`; a source in this project with that `documentId`, or a source whose DOI equals the document's opening DOI and that has its own document → `in-project`; else `addable`.

- [ ] **Step 1: Failing tests:** candidates query excludes `RESEARCH_SOURCE`, non-READY and other users' documents and never selects the full text (assert the raw query/columns); search with web results + 1 Library match stores both; zero web results + match → card with empty `results` and the Library group; unavailable + match → same; rate-limited → 429 path untouched; duplicate DOI shown only in the Library group; no-sources card stores ≤3; annotation states `removed` / `in-project` / `addable`; schema rejects 6 matches; old cards without the field read fine.
- [ ] **Step 2: Run, confirm fail. Step 3: Implement. Step 4: Run, confirm pass.**
- [ ] **Step 5: Commit** `feat(research): library matches on chat cards`.

---

### Task 3: Adding a Library document to a project

**Files:**
- Create: `src/features/research/server/add-library-source.ts`
- Modify: `app/api/research/chat-papers/import/route.ts` (handle `library:<documentId>` keys)
- Test: `test/research-add-library-source.test.ts`, extend the chat import route tests

**Interfaces:**
- Produces:
  ```ts
  export type LibraryAddResult =
    | { status: "added" | "merged"; sourceId: string }
    | { status: "already"; sourceId: string }
    | { status: "cap" | "unknown" | "still-reading" };
  export async function addLibrarySource(userId: string, projectId: string, documentId: string): Promise<LibraryAddResult>;
  ```
- Steps: document must be the user's, `origin` `LIBRARY|CHAT_ATTACHMENT`, a PDF (`sourceType` PDF); `PENDING` → `still-reading`; `FAILED` → `unknown`. Read the opening DOI (`readUploadedDoi`). If a project source has that DOI: metadata-only (no document) → attach `documentId` to it, recompute access the same way the upload merge does → `merged`; has its own document → `already`. Else `createSourceFromDocument`; then, if DOI, fill metadata from the existing free identifier lookup (`findScholarIdentifier`) leaving `metadataVerified: false`; on lookup failure keep the document title. Never call `fillInMetadata`.
- Import route: keys starting `library:` must be in the stored card's `libraryMatches` (else `unknown`), go through `addLibrarySource`, share the existing per-request rate limit and the 50-source cap stop. No PDF fetching for these.

- [ ] **Step 1: Failing tests:** happy add → new source with that `documentId`, document `origin` unchanged; DOI matches a metadata-only discovered source → `merged`, still one source; DOI matches a source with its own document → `already`, nothing created; another user's document → `unknown`; `RESEARCH_SOURCE` document → `unknown`; `PENDING` → `still-reading`; cap reached → `cap`; no metered call and no `fillInMetadata` (spies); route: a `library:` key not in the card → `unknown`; deleting the project afterwards leaves the Library document (reuse the PR #191 delete test helper).
- [ ] **Step 2: Run, confirm fail. Step 3: Implement. Step 4: Run, confirm pass.**
- [ ] **Step 5: Commit** `feat(research): add library documents to a project for free`.

---

### Task 4: The Library group in the chat cards

**Files:**
- Modify: `src/features/research/ui/chat-papers-card.tsx`, `src/features/research/ui/chat-no-sources-card.tsx`
- Test: extend `test/research-chat-papers-card.test.tsx`, `test/research-chat-no-sources-card.test.tsx`

**Behaviour:** `From your Library` group above web rows when `libraryMatches` is non-empty. Row: checkbox, title, `Added to your Library <date>`; states from `libraryLive` (`In project` locked, `Removed from your Library` disabled). Ticks share the card's selection and `Add N to project` (keys `library:<id>`). Outcomes per row use the existing outcome line (`Added`, `Already in project`, `Not added: project is at 50 sources`, `Still being read`). Empty web `results` → the card's note line where the web list would be. No-sources card: up to 3 rows with checkboxes and `Add to project` above the existing search button; after adding, `router.refresh()`.

- [ ] **Step 1: Failing tests:** group renders above web rows; a Library tick and a web tick send both keys in one request; `in-project` row locked; `removed` row disabled; empty `results` shows the note and no web list; no-sources card adds and refreshes; long title truncates at 390px (assert truncation class); title with `<b>` renders as text.
- [ ] **Step 2: Run, confirm fail. Step 3: Implement. Step 4: Run, confirm pass.**
- [ ] **Step 5: Commit** `feat(research): from-your-library group in chat cards`.

---

### Task 5: `Add from Library` in the Sources tab

**Files:**
- Create: `src/features/research/ui/add-from-library.tsx`, `src/features/research/actions/library-sources.ts`
- Modify: `src/features/research/ui/add-source-dialog.tsx` (new route/tab `Add from Library`)
- Test: `test/research-add-from-library.test.tsx`, `test/research-library-sources-action.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export async function listLibraryForProjectAction(projectId: string): Promise<{ id: string; title: string; createdAt: string; looksLikePaper: boolean; state: "addable" | "in-project" | "still-reading" }[]>;
  export async function addFromLibraryAction(prev: { message?: string; added?: number }, formData: FormData): Promise<{ message?: string; added?: number }>; // documentId[] → addLibrarySource each
  ```
- Lists uploaded PDFs with `origin` `LIBRARY|CHAT_ATTACHMENT`, `READY` or `INSUFFICIENT` addable, `PENDING` shown disabled, `FAILED` and typed notes left out; newest first; title search filters client-side. Results summary uses the same words as Task 4.

- [ ] **Step 1: Failing tests:** list excludes typed notes, `RESEARCH_SOURCE` and failed documents; `PENDING` row disabled with `Still being read`; scanned (`INSUFFICIENT`) addable and lands metadata-only; `Looks like a paper` tag only where Task 1 says so; search filters by title; adding two → `added: 2`; another project's id → refused.
- [ ] **Step 2: Run, confirm fail. Step 3: Implement. Step 4: Run, confirm pass.**
- [ ] **Step 5: Commit** `feat(research): add from library in sources`.

---

### Task 6: Warning in the Library delete dialog

**Files:**
- Modify: `src/features/documents/ui/detail/delete-document-dialog.tsx` (new optional prop `researchUseCount?: number`)
- Modify: the server code that renders the document page to count `researchSources` for the document (owner-scoped `_count`)
- Test: extend the delete dialog test

**Behaviour:** when `researchUseCount > 0`, the dialog shows the exact line from Global Constraints. Nothing else about deleting changes.

- [ ] **Step 1: Failing tests:** count 1 → `Used as a source in 1 research project. …`; count 3 → `… 3 research projects. …`; count 0 → no line.
- [ ] **Step 2: Run, confirm fail. Step 3: Implement. Step 4: Run, confirm pass.**
- [ ] **Step 5: Commit** `feat(documents): warn when a deleted document backs research sources`.

---

### Task 7: Ship

- [ ] **Step 1:** `npm run typecheck && npm run lint && npm test && npm run build`; report the count (2,936 before).
- [ ] **Step 2:** superpowers:requesting-code-review against this plan and the spec; fix or justify findings in the PR body.
- [ ] **Step 3: Browser check, no credits.** Upload one real open-access paper PDF and one non-paper PDF (e.g. a page of your own notes saved as PDF) to the Library. In a throwaway project: search for the paper's topic in chat → it appears under `From your Library`, the notes never do; add it → `Added`, it's in Sources, the Library still lists it; search again → `In project`; no-sources reply in a second fresh project shows it; `Add from Library` lists both, with the tag only on the paper; open the paper in the Library and start Delete → the warning line shows (cancel, don't delete). Credits unchanged. Afterwards delete the throwaway projects and the two test uploads you made (only those), then run the orphan dry run and report it.
- [ ] **Step 4:** commit, push, `gh pr create --title "Research: suggestions from your Library"` with summary, review findings, test count, credits before/after.
