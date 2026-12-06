# Research piece 4: find papers and add them inside the chat — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A student can type "find papers on sleep and memory" in the project chat, get a results card of up to 10 papers, tick the ones they want, add them to the project, and (with the cost stated first) have them read — without leaving the chat. It works with zero sources in the project.

**Architecture:** No model is involved in searching. The messages route detects a paper-search request (or an explicit `intent: "paper-search"` from a composer chip), runs the same search the Sources panel uses, and stores the result as a structured assistant message using the existing control-prefix storage (`\u001eresearch-chat:…`), so there is **no schema change**. Expiring import tickets are never stored: the card keeps the full `ScholarResult` objects, and a new chat-scoped import route re-reads them from the stored message on the server. Which rows are "already in project" and which still need a card is computed live every time the chat loads. At zero readable sources the composer is enabled; search requests work, anything else gets a fixed non-model reply with a one-click search suggestion.

**Tech Stack:** Next.js 16 (App Router), React, Prisma, Zod, Vitest + Testing Library.

**Spec:** `docs/superpowers/specs/2026-12-04-research-chat-workspace-design.md`, section "4. Paper search and adding papers inside the chat". Prototype: `build/graphite-prototypes/ResearchFlow.dc.html`.

## Global Constraints

- **Searching spends nothing and calls no model.** Importing spends nothing. Only card reading spends credits, and only after the card says "up to N credits" and the student presses the button. Importing never starts reading by itself. (This is one step more careful than the spec's single button; see "Calls made".)
- Search results are never written into a section, never become a citation, and never count as sources until the student adds them. Chat still never writes into a section.
- The model never sees search results as instructions: titles and abstracts are data, rendered as text, never as HTML.
- Stored card JSON holds `ScholarResult` fields only (no tickets, no user ids). The import route accepts `{ projectId, sessionId, messageId, keys }` and ignores anything else; every key must exist in that message, and the message must belong to the caller's project chat.
- Existing limits hold: 50 sources per project, `researchSearch` and `researchImport` rate limits, archived projects reject search and import.
- Up to 10 rows shown first; "Show more" loads up to 15 more (25 total, the existing `pages` limit). Rows already in the project are locked (checkbox disabled, label "In project"), as are rows with a similar-title match until the student chooses.
- No PDF fetching from chat. A result with an open PDF still shows its access label; fetching a PDF stays in Sources → Find papers.
- At zero readable sources: composer enabled; paper-search requests run; any other message gets the fixed reply `Add a few papers first so I can answer from them.` with a `Find papers on "<project question or title>"` button. No model call, no credits.
- Graphite tokens only. Works at 390px (card is one column, checkboxes ≥44px tap targets).
- Never commit `build/graphite-prototypes`. Branch from up-to-date `main`: `feat/research-search-in-chat`. Don't deploy.

## Review Focus

1. A card saved yesterday (ticket would have expired) still imports today: the import route works from stored results, not tickets (test, Task 4).
2. Zero sources, student types "explain my methodology": fixed reply, **no model call** (test asserts the provider is never invoked), suggestion button present (Task 3).
3. Importing 10 when the project has 45 sources: first 5 added, then `cap`, the card says "5 added, 5 not added: project is at 50 sources" and nothing throws (Task 4 + 6).
4. Two rows with the same DOI, or a title similar to an existing source: not silently duplicated; similar rows ask first (Task 4).
5. Out of credits mid-reading: the cards already written stay, the card says how many are left and when credits return, nothing retries in a loop (Task 6).
6. Reload after adding: rows show "In project"; if some added papers have no card yet the card offers "Read N papers" with a fresh quote (Task 5/6).
7. The stored message never contains a ticket, the user id, or HTML (test, Task 1).

---

### Task 1: Paper-search intent and the stored card format

**Files:**
- Create: `src/features/research/domain/paper-search-intent.ts`
- Modify: `src/features/research/domain/chat-reply.ts` (add card storage next to `storeResearchReply` / `readResearchReply`)
- Modify: `src/features/research/domain/chats.ts` (`ResearchChatTurn` gains `card`)
- Test (create): `test/research-paper-search-intent.test.ts`, `test/research-chat-card-storage.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export type PaperSearchRequest = { query: string; fromYear?: number; openAccessOnly?: boolean };
  /** null when the text is not a request to find papers. Pure. */
  export function parsePaperSearchRequest(text: string): PaperSearchRequest | null;

  export type PaperCardRow = ScholarResult; // stored as returned by discovery
  export type PapersCard = {
    kind: "papers";
    query: string;
    filters: { fromYear?: number; openAccessOnly?: boolean };
    results: PaperCardRow[];
    /** Opaque next-page cursors from discovery, so "Show more" can continue. */
    pages: unknown[];
    failedProviders: string[];
  };
  export type NoSourcesCard = { kind: "no-sources"; suggestQuery: string };
  export type ResearchChatCard = PapersCard | NoSourcesCard;

  export function storeResearchCard(card: ResearchChatCard): string;       // "\u001eresearch-chat:card\n" + JSON
  export function readResearchCard(content: string): ResearchChatCard | null; // null on any parse/shape failure
  ```
  `readResearchReply` keeps its current return shape and returns `{ text: "", card }` when content is a card; a corrupt card reads as an empty assistant turn that says `This result could not be shown. Search again.` instead of throwing.
- Consumes: `ScholarResult` from `domain/scholar.ts`.

- [ ] **Step 1: Write the failing tests.** Intent: matches `find papers on sleep and memory`, `Search for studies about remote work`, `look up articles on CRISPR ethics`, `can you suggest some literature on urban heat islands`, `find me sources about inflation since 2019` (→ `fromYear: 2019`), `open access papers on dementia` (→ `openAccessOnly`). Does **not** match `what do my papers say about sleep`, `summarize the sources I added`, `find the methodology in my sources`, `papers`, `find papers` (query under 3 chars), or text over 300 characters. Query has trailing punctuation trimmed and whitespace collapsed. Storage: a papers card round-trips; a card whose JSON is cut off reads as `null`; a card with an extra `ticket` field is stripped on read; titles containing `<script>` come back as plain strings.
- [ ] **Step 2: Run, confirm they fail** (`npx vitest run test/research-paper-search-intent.test.ts test/research-chat-card-storage.test.ts`).
- [ ] **Step 3: Implement.** Intent is one small function: a verb group (`find|search( for)?|look( up| for)|suggest|recommend|show me|get me|give me|pull up`), a noun group (`papers|articles|studies|journals|sources|literature|references|research`), a preposition (`on|about|for|regarding|related to|covering`), and an exclusion check (`my sources|my papers|the sources|in my project|i added|i uploaded|attached`). Year phrases `since|from|after YYYY` set `fromYear` and are removed from the query. Card read validates with Zod and keeps only known `ScholarResult` fields.
- [ ] **Step 4: Run, confirm pass. Commit** `feat(research): paper-search intent and stored chat cards`.

---

### Task 2: One search core for the route and the chat

**Files:**
- Create: `src/features/research/server/scholar/search-for-project.ts`
- Modify: `app/api/research/search/route.ts` (call the core; behaviour and response shape unchanged)
- Create: `src/features/research/domain/scholar-access.ts` (move the access-label logic out of `ui/scholar-search.tsx` so the card and the panel say the same words)
- Modify: `ui/scholar-search.tsx` (import the shared label function)
- Test (create): `test/research-search-for-project.test.ts`; existing search route tests must pass untouched

**Interfaces:**
- Produces:
  ```ts
  export async function searchScholarForProject(input: {
    userId: string; project: { id: string; field: string | null };
    query: string; fromYear?: number; openAccessOnly?: boolean;
    pages?: unknown[]; limit?: number;       // default first page of 10
  }): Promise<
    | { ok: true; results: ScholarResult[]; pages: unknown[]; failed: string[] }
    | { ok: false; reason: "unavailable" | "rate-limited"; retryAfterSeconds?: number }
  >;
  export function scholarAccessLabel(result: Pick<ScholarResult, "isOpenAccess" | "pdfUrl" | "pdfReuseLicense" | "abstract">): string;
  ```
  The core does the rate-limit check, `sweepExpiredScholarCache`, discovery, and de-duplication by `key` and DOI. It does **not** issue tickets and does not decide "already in project"; callers do.
- [ ] **Step 1: Write failing tests** with `discoverScholarWorks` mocked: duplicate keys collapse; the same DOI from two providers collapses to one; `unavailable` maps through; rate limit returns `rate-limited` with seconds.
- [ ] **Step 2: Run, confirm fail. Step 3: Extract** (move code, don't rewrite it). **Step 4: Run the new and existing search tests; confirm pass.**
- [ ] **Step 5: Commit** `refactor(research): share the scholar search core`.

---

### Task 3: The messages route runs searches and answers at zero sources

**Files:**
- Modify: `app/api/research/messages/route.ts`
- Create: `src/features/research/server/chat-search.ts` (builds, stores and returns the card message)
- Modify: `src/features/research/server/chats.ts` (`readProjectResearchChat` annotates cards live)
- Test (create): `test/research-chat-search.test.ts`; extend the existing messages route tests

**Interfaces:**
- Body accepts `intent: "paper-search"` (explicit, from the composer chip; the text is the query) in addition to the existing write-handoff intent.
- Order inside the route, after auth, ownership, archived and message rate-limit checks: (1) explicit paper-search intent or `parsePaperSearchRequest(text)` → search path; (2) write-handoff intent as today; (3) no readable sources → no-sources reply; (4) the existing model path.
- Search path: persist the student's message, call `searchScholarForProject`, persist one assistant message whose content is `storeResearchCard(papers card)`, respond with the same response shape the write-handoff path uses so the client needs one code path for "non-streamed assistant message". No provider call, no usage row, no credits.
  - `unavailable` → assistant text `The paper search is unavailable right now. Try again in a minute, or add a source by hand in Sources.`
  - `rate-limited` → 429 with `retry-after`, nothing persisted for the assistant.
  - zero results → assistant text `I found nothing for "<query>". Try fewer or broader words.` (plain text, not a card).
- No-sources path: persist both messages; the assistant content is `storeResearchCard({ kind: "no-sources", suggestQuery })` where `suggestQuery` is the project's research question when set, else its title (trimmed to 300). Response uses the same non-streamed shape.
- `readProjectResearchChat` maps each papers card row to `{ …result, projectMatch: { kind: "same" | "similar", sourceId, needsCard: boolean } | null }` using `listScholarMatches` / `existingScholarMatch` and `listSourcesNeedingCards`, computed once per load for all cards in the chat, not once per card.
- [ ] **Step 1: Write failing tests:** "find papers on X" persists a papers card and never calls the provider (spy); explicit intent with plain text works; zero sources + "explain my methodology" returns the no-sources card with `suggestQuery` from the project question, provider not called; zero sources + "find papers on X" searches; archived project → 409; rate-limited search → 429 and no assistant row; reload annotates an added paper as `same` and `needsCard` true until its card exists.
- [ ] **Step 2: Run, confirm fail. Step 3: Implement. Step 4: Run, confirm pass.**
- [ ] **Step 5: Commit** `feat(research): paper search and zero-source replies in chat`.

---

### Task 4: Import from a stored card, and card reading scoped to chosen sources

**Files:**
- Create: `app/api/research/chat-papers/import/route.ts`
- Modify: `src/features/research/actions/source-cards.ts` (`planMissingCardsAction`, `generateNextMissingCardAction` accept an optional `onlySourceIds`)
- Modify: `src/features/research/ui/card-batch-runner.ts` (pass `onlySourceIds` through)
- Test (create): `test/research-chat-papers-import.test.ts`; extend `test/research-source-cards*.test.ts`

**Interfaces:**
- Route body (Zod): `{ projectId, sessionId, messageId, keys: string[1..25], acceptSimilar?: string[] }`. Steps: auth; owned, not archived; the message exists in that session, the session belongs to that project and user, and parses as a papers card; each key must be in the card (unknown keys → that key `status: "unknown"`); `researchImport` rate limit once per request (not per key); then `importScholarSource(userId, projectId, result, acceptSimilar.includes(key))` sequentially, stopping at the first `cap` and marking the remaining keys `not-tried`. `revalidatePath` once at the end.
- Response `200`: `{ results: Array<{ key: string; status: "added" | "already" | "similar" | "cap" | "unknown" | "not-tried" | "failed"; sourceId?: string; title?: string }> }`. Per-key failures never fail the whole request.
- `onlySourceIds?: string[]` (max 50) restricts which pending sources the plan counts and the batch generates. Absent → today's behaviour exactly. The plan returns a `count` of cards that will run for just those sources, plus live remaining and allowance credits, as today.
- [ ] **Step 1: Write failing tests:** a stored card from "yesterday" imports (no ticket involved); key not in the card → `unknown`; another user's message id → 404, nothing imported; 45 existing sources + 10 keys → 5 `added`, 1 `cap`, 4 `not-tried`; same DOI twice in the keys → one `added`, one `already`; similar title without `acceptSimilar` → `similar` and nothing written, with it → `added`; archived → 409. Cards: `onlySourceIds` counts only those sources; a scanned PDF among them is excluded from `count`.
- [ ] **Step 2: Run, confirm fail. Step 3: Implement. Step 4: Run, confirm pass.**
- [ ] **Step 5: Commit** `feat(research): import papers from a chat card; scope card reading`.

---

### Task 5: The results card, and a composer that works at zero sources

**Files:**
- Create: `src/features/research/ui/chat-papers-card.tsx`, `src/features/research/ui/chat-no-sources-card.tsx`
- Modify: `src/features/research/ui/research-chat.tsx` (render cards for assistant turns that have `card`; send the explicit intent; stop blocking send at `sourceCount === 0`; add the `Find papers` chip beside the composer actions)
- Test (create): `test/research-chat-papers-card.test.tsx`

**Behaviour (copy exactly):**
- Header: `Papers for "<query>"` and `<n> results`. Each row: checkbox, title, `Authors · year · publication`, access label from `scholarAccessLabel`, and a quiet `provider` tag. Titles and abstracts render as text only. Abstract is not shown in the row (it stays in the source once added).
- Rows with `projectMatch.kind === "same"`: checkbox disabled, `In project`. `similar`: checkbox disabled, `Similar title in project`, and a small `Add anyway` toggle that enables the checkbox for that row and sends it in `acceptSimilar`.
- Footer: `Select all new` · `<n> selected` · primary `Add <n> to project`. Disabled at 0. Free to press; the button never mentions credits (reading does).
- `Show more` appears when stored `pages` has a next cursor and fewer than 25 rows are shown (wired in Task 6).
- Composer: enabled at zero sources, placeholder `Ask about this project's sources, or say "find papers on …"`. The footer line `Grounded on N sources` becomes `No sources yet. Say "find papers on …" to start.` at zero. The `Find papers` chip sets `intent: "paper-search"` for the next send and clears itself after.
- No-sources card: the fixed text, plus a button `Find papers on "<suggestQuery>"` that sends that search in one click.
- Mobile 390px: one column; tap targets ≥44px; footer sticks to the card's bottom edge inside the scroll area, never over the composer.
- [ ] **Step 1: Write failing tests:** rows render with labels; "In project" row is disabled and excluded from the count; `Add anyway` enables a similar row; the add button shows the selected count and is disabled at 0; `<script>` in a title renders as text; the no-sources card button sends the suggested query; composer is enabled at zero sources and send works; the chip sends `intent: "paper-search"` once.
- [ ] **Step 2: Run, confirm fail. Step 3: Implement. Step 4: Run, confirm pass.**
- [ ] **Step 5: Commit** `feat(research): results card and zero-source composer`.

---

### Task 6: Adding, reading with a stated cost, and Show more

**Files:**
- Modify: `src/features/research/ui/chat-papers-card.tsx`
- Create: `app/api/research/chat-papers/more/route.ts`
- Test: extend `test/research-chat-papers-card.test.tsx`; create `test/research-chat-papers-more.test.ts`

**Behaviour:**
- `Add n to project` posts to the Task 4 route. While it runs the button shows `Adding…`. Afterwards each row shows its outcome in place: `Added`, `Already in project`, `Similar title: not added`, `Not added: project is at 50 sources`, or `Couldn't add this one` with a `Try again` that retries only failed rows. Summary line: `<a> added` plus `, <b> not added` when any.
- If `a > 0`, the card shows the reading step: `Read the <a> new papers so I can answer from them? Uses up to <X> credits. You have <R> left.` with `Read papers` and `Not now`. `X`, `R` come from `planMissingCardsAction({ onlySourceIds })`; if the plan says zero cards can run (all scanned PDFs, or all already read) the step says why in one line and offers nothing to press. If the AI provider is not configured, show the plan's own message.
- `Read papers` uses the existing runner with `onlySourceIds`. Progress inside the card: `Reading 3 of 8…` with a `Stop` button (stop ends after the card in flight; finished cards stay). Provider wait is shown as the existing runner's countdown, not an error. When credits run out: `Stopped: out of credits. <k> of <n> read; <m> left. Credits return <date>.` — no retry. On finish: `All <n> read. Ask me about them, or add them to a part.` (the part action is piece 5; do not add a button for it here).
- `Not now` collapses to `Added <a> papers. <a> not read yet.` with a quiet `Read them` link that reopens the quote. After reload the same line appears when the live `needsCard` flag is true.
- `Show more` posts `{ projectId, sessionId, messageId }` to `/api/research/chat-papers/more`, which re-runs the stored query with the stored `pages` cursors (not a new model call), appends new de-duplicated results to the stored card (cap 25 rows total, updates `pages`), and returns the updated card. Same checks as the import route. Rate limit: `researchSearch`.
- [ ] **Step 1: Write failing tests:** mixed outcomes render per row; retry sends only failed keys; the quote shows the plan's numbers and nothing runs until `Read papers`; `Stop` ends the loop after the current card; out-of-credits stops with the exact counts; `Not now` leaves a working `Read them`; Show more appends and de-duplicates, stops at 25, and refuses another user's message (route test).
- [ ] **Step 2: Run, confirm fail. Step 3: Implement. Step 4: Run, confirm pass.**
- [ ] **Step 5: Commit** `feat(research): add, read and show more from the chat card`.

---

### Task 7: Ship

- [ ] **Step 1: Full checks** — `npm run typecheck && npm run lint && npm test && npm run build`. Report the test count (was 2,412 after piece 3).
- [ ] **Step 2: Browser check** on the dev server with real searches (free). Do not press `Read papers` unless told; if you do check reading, use one short paper and say so in the report. Check:
  - New project, zero sources: composer enabled; `explain my methodology` gives the fixed reply and the suggestion button; one click searches.
  - `find papers on sleep and memory` gives a card of up to 10 rows with access labels; chat scroll and the open side panel are undisturbed.
  - Tick three, `Add 3 to project`: rows say `Added`; Sources tab lists them; reading step shows `up to N credits` with the live balance.
  - Reload: rows show `In project`; the `not read yet` line is there.
  - Search again for an overlapping topic: already-added papers are locked.
  - `Show more` loads more; never past 25.
  - 390px and 1440px; keyboard: Tab through checkboxes, Space toggles, Enter on `Add`.
- [ ] **Step 3: Commit and open the PR**

```bash
git add -A -- ':!build'
git commit -m "chore(research): piece 4 checks"
git push -u origin feat/research-search-in-chat
gh pr create --title "Research: find and add papers inside the chat (4)" --body "<summary, what is free vs paid, tests added, screenshots>"
```

---

## Calls made while planning

- **Adding and reading are two steps.** The spec's single button said `Add N · up to X credits`. Adding is free and reading costs credits, so the button says only `Add N to project` and the cost is stated right after, before anything is spent. This matches the rule that credits are never spent without a stated quote.
- **Stored results, not tickets.** Tickets expire in 30 minutes, which would break any card the student comes back to. The card stores the results and the server re-reads them at import time.
- **Live status, not stored status.** "In project" and "not read yet" are computed on every load, so they stay true when the student adds or removes sources elsewhere.
- **No PDF fetching in chat.** Keeps the card simple; the Sources panel still does it.
- **Search detection is a plain pattern, not a model.** It's predictable, free and testable. The `Find papers` chip covers anything it misses.

## Out of scope (piece 5 and later)

The "make an introduction" / "add to a part" card, assigning ticked papers to a part, page references on replies, and the library suggestion card.
