# Research chat answers from the relevant papers — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Each research chat question sends only the relevant papers' notes (max 5, with a safe fallback to all), lists the rest by title, says so under the reply, and offers a quoted "Ask again using all".

**Architecture:** A pure selector picks source ids from the question, the last two replies' citations and the cards. `buildResearchChatContext` builds the pack from that subset plus a one-line-per-paper "also in this project" list. History relabels out-of-pack citations as `(Author Year)`. A new `ask-all` intent reuses the PR #199 ask-again machinery with every paper.

**Tech Stack:** Next.js 16, React, Prisma, Vitest + Testing Library.

**Spec:** `docs/superpowers/specs/2026-12-15-research-chat-relevant-papers-design.md`

## Global Constraints

- No extra model request per question. Selection is pure code and free.
- Cap **5** papers; named papers always in (naming more than 5 → all); then follow-up papers (most recently cited first); then topic matches (score ≥ 2).
- Fallback to all (no line) when the project has ≤ 5 readable papers, or when nothing was named, there are no follow-up papers and fewer than 2 topic matches.
- Cards render exactly as with all papers sent; a subset never makes a card longer.
- Copy (exact): `Answered from N of M papers · Ask again using all`; quoted `Ask again using all · up to N credits` + `Confirm`; unsent list header `Also in this project (notes not included for this question):`; history label for out-of-pack citations `(Author Year)`.
- New chat rule (replaces the "not in this list" rule): "A paper in neither list is not in this project: say so and offer to add it. A paper in the 'Also in this project' list is in the project but its notes weren't included: say so and suggest Ask again using all. Never describe a paper from memory or cite one that isn't in the notes."
- Draft, Outline, Synthesis, Readiness and Review packs unchanged.
- Branch `feat/research-chat-relevant-papers` from up-to-date `main`. Don't deploy.

## Review Focus

1. **"What about the second one?" after a reply citing 3 papers**: those 3 are sent even with no topic words (Task 1 test).
2. **"Explain Okano 2019" in a 12-paper project**: only Okano (+ topic matches) is sent; no fallback to all (Task 1 test).
3. **A paper that missed selection is asked about by title**: the model gets it in the "Also in this project" list, not described as absent (Task 2 test asserting the list and the rule text).
4. **History citation to a paper not in this turn's pack**: rendered `(Okano 2019)`, never a raw id or a wrong `S` label (Task 3 test).
5. **`Ask again using all` quote vs charge**: the quote prices the full pack, and the charge is capped at it (Task 4 test).

---

### Task 1: The selector (pure)

**Files:**
- Create: `src/features/research/domain/chat-source-selection.ts`
- Test: `test/research-chat-source-selection.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export type SelectableSource = { id: string; title: string; firstAuthorFamily: string | null; year: number | null;
    objective: string; findings: string[]; relevance: string };
  export type ChatSourceSelection = { ids: string[]; mode: "all" | "subset"; reason: "small-project" | "whole-project" | "named-many" | "no-match" | "subset" };
  export const CHAT_SOURCE_CAP = 5;
  export function selectChatSources(input: { question: string; recentCitedIds: readonly string[]; sources: readonly SelectableSource[] }): ChatSourceSelection;
  export function isWholeProjectQuestion(question: string): boolean;
  export function hasFollowUpCue(question: string): boolean;
  ```
- Whole-project phrases and follow-up cues as listed in spec §1 (plus the chat's suggestion chip texts, imported from where they're defined). Named: first-author family name as a whole word (case-insensitive) or 3+ consecutive title words. Follow-up papers apply when `hasFollowUpCue` or the question has no topic words. Topic score as spec §1.4. Output order: named, follow-up, topic (by score). `ids` for `mode: "all"` = every source id in input order.

- [ ] **Step 1: Failing tests:** 4 sources → `small-project`, all; "compare my sources" in 12 → `whole-project`; "Explain Okano 2019" → `["okano"]`, `subset`; 6 names in the question → `named-many`, all; "what about the second one?" with recentCited [a,b,c] → exactly [a,b,c]; "sleep and grades" matching 3 cards (score ≥2) → those 3; 7 topic matches → 5 best; named 2 + follow-up 4 → 2 named then 3 follow-up; nothing named, no follow-up, 1 match → `no-match`, all; family name "Lee" doesn't match "sleep" (whole word).
- [ ] **Step 2: Run, confirm fail** (`npx vitest run test/research-chat-source-selection.test.ts`). **Step 3: Implement. Step 4: Run, confirm pass.**
- [ ] **Step 5: Commit** `feat(research): pick the relevant papers for a chat question`.

---

### Task 2: The chat context from a subset

**Files:**
- Modify: `src/features/research/server/research-chat.ts`, `src/features/research/server/source-pack.ts` (allow restricting `assembleSourcePack` to ids without changing per-card rendering)
- Test: extend `test/research-research-chat.test.ts` (or the existing chat-context test file) and the source-pack tests

**Interfaces:**
- Consumes: Task 1.
- Produces:
  ```ts
  export async function buildResearchChatContext(userId: string, projectId: string, projectTitle: string,
    options?: { question?: string; recentCitedIds?: string[]; all?: boolean }): Promise<ResearchChatContext | null>;
  // ResearchChatContext gains: availableCount: number; selection: ChatSourceSelection; notSent: { id: string; label: string }[]
  export async function assembleSourcePack(userId: string, projectId: string, options?: { onlyIds?: readonly string[] }): Promise<SourcePackResult>;
  ```
- Build all readable sources once, select (or all when `options.all` / no question), render the pack from the chosen ids with the per-card size it would have **with all papers** (compute the all-papers allocation first and reuse each card's rendered text). Append the `Also in this project…` list (`Author Year · title` cut to 80 characters) when `mode === "subset"`. Replace the old chat rule with the Global Constraints rule. Log one server line per turn: given, available, mode, reason.

- [ ] **Step 1: Failing tests:** subset of 3 in 12 → pack contains only those cards, list contains the other 9 labels; each subset card's text equals its text in the all-papers pack; `all: true` → 12 cards, no list; the old "not in this list…" sentence is gone and the new rule is present; `availableCount` 12; Draft's section pack unchanged (existing snapshot).
- [ ] **Step 2: Run, confirm fail. Step 3: Implement. Step 4: Run, confirm pass.**
- [ ] **Step 5: Commit** `feat(research): chat context from the chosen papers`.

---

### Task 3: History labels for papers not in this turn's pack

**Files:**
- Modify: the history builder used by the messages route and `ask-again.ts` (`buildResearchHistory`)
- Test: extend its test file

**Behaviour:** a stored citation (`[@id]` or `[@id#finding]`) to a source in this turn's pack keeps today's `S` label rendering; to a readable source not in the pack → `(Author Year)` (`(Title…)` if no author/year); to a missing source → removed.

- [ ] **Step 1: Failing tests:** in-pack citation → `[S2]` as today; out-of-pack → `(Okano 2019)`; no author → `(Sleep quality and GPA…)`; deleted source → dropped; no raw ids in any output.
- [ ] **Step 2: Run, confirm fail. Step 3: Implement. Step 4: Run, confirm pass.**
- [ ] **Step 5: Commit** `feat(research): label earlier citations outside the pack`.

---

### Task 4: Wire it into the route; `ask-all`

**Files:**
- Modify: `app/api/research/messages/route.ts`, `app/api/research/messages/quote/route.ts`, `src/features/research/server/ask-again.ts`
- Test: extend the messages route, quote route and ask-again tests

**Interfaces:**
- Route: before building the context, read the last two assistant replies' cited source ids (from stored citations) and pass `{ question: message, recentCitedIds }`. Ask-again after a flag passes the re-asked question the same way (fresh selection).
- New `ASK_ALL_INTENT = "ask-all"`: `messageId` + `quotedCredits`; uses `prepareAskAgain`-style composition without a flag: real question via `findRealQuestion`, history before it, context with `all: true`, no instruction text. Quote route accepts `mode: "flag" | "all"` (default `flag`). Charge capped at the quote; estimate above it → 409 with the new quote. The stored question uses the `Asked again` marker with a new value `"ALL"`: widen `storeAskAgainQuestion(text, reason: ChatReplyFlagReason | "ALL")` and `readAskAgainQuestion` to accept it; the thread shows `Asked again` for both. `recentCitedIds` ignores sources that no longer exist.
- Thread turns gain `givenCount` (length of the reply's stored `researchSourceIds`).

- [ ] **Step 1: Failing tests:** a narrow question sends a 3-paper context (spy on the chain's document text); provider called once per question; `ask-all` with no flag works, sends every paper, stores the marker question; quote `mode: "all"` equals the metered estimate; estimate above quote → 409, nothing saved; another user's message → 404; ask-again after a flag uses a fresh selection; `givenCount` returned.
- [ ] **Step 2: Run, confirm fail. Step 3: Implement. Step 4: Run, confirm pass.**
- [ ] **Step 5: Commit** `feat(research): relevant-paper chat turns and ask again using all`.

---

### Task 5: The line under the reply

**Files:**
- Modify: `src/features/research/ui/research-chat.tsx`, `src/features/research/ui/reply-flag.tsx` (reuse its quote/confirm piece for `ask-all`), `app/(app)/research/[projectId]/page.tsx` (pass the readable count)
- Test: extend `test/research-reply-flag.test.tsx` / chat tests

**Behaviour:** when `givenCount < readableCount` on a model reply: `Answered from N of M papers · Ask again using all`; first click fetches the `mode: "all"` quote → `Ask again using all · up to N credits` + `Confirm`/`Cancel`; 409 shows the new price. Not on cards, fixed replies or replies given all papers. Keyboard and 390px.

- [ ] **Step 1: Failing tests:** line shows with 4 of 12; hidden at 12 of 12 and on cards; first click sends nothing but the quote request; Confirm sends `intent: "ask-all"` with `quotedCredits`; Cancel restores focus; 409 updates the price.
- [ ] **Step 2: Run, confirm fail. Step 3: Implement. Step 4: Run, confirm pass.**
- [ ] **Step 5: Commit** `feat(research): say how many papers a reply used`.

---

### Task 6: Ship

- [ ] **Step 1:** `npm run typecheck && npm run lint && npm test && npm run build`; report the count (3,169 before).
- [ ] **Step 2:** superpowers:requesting-code-review against this plan and the spec; fix or justify findings in the PR body.
- [ ] **Step 3: Browser check.** In a new chat in the Screen Time project (12 read papers), ask **one** narrow question that names one paper or a specific topic. Report: credits before/after (compare with the 70 measured on #199), the server log line (given/available/mode), and that the reply shows `Answered from N of 12 papers`. Open `Ask again using all` → quote shows → **Cancel**. Delete the test chat afterwards.
- [ ] **Step 4:** commit, push, `gh pr create --title "Research: chat answers from the relevant papers"` with summary, credits before/after, review findings, test count.
