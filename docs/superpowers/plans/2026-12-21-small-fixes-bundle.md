# Small Fixes Bundle Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Stop the AI-details fill from charging twice for one paper, stop "Ask again using all" from pricing a re-ask that sends no more papers, and stop phase links from scrolling the chat to the top.

**Architecture:** A per-source claim column taken by a conditional write before metering; a new `prepareAskAgain` status checked by both the quote route and the send hold; one `scroll={false}`.

**Tech Stack:** Next.js 16, Prisma + Postgres, Vitest.

**Spec:** docs/superpowers/specs/2026-12-21-small-fixes-bundle-design.md

## Global Constraints
- Credits are spent only after a stated price and a click; never twice for one paper's fill.
- Show each task's failing test output before writing its code.
- Message copy, exact: "This reply already used every paper that fits right now ({given} of {available}). Try again later, when all {available} can be sent."
- Claim window: 10 minutes (`AI_DETAILS_CLAIM_MS = 10 * 60 * 1000`).
- Don't deploy.

## Review Focus
- Two tabs confirming the same multi-paper quote at once: each paper is filled and charged exactly once in total; the second tab's `filled` counts only its own.
- A run that throws mid-source (model error, usage limit): its claim is released, so a retry right away works and is not blocked for 10 minutes.
- A stale claim (older than 10 min, e.g. a crashed server) does not block a new fill.
- "Ask again using all" when the plan would send MORE papers than the reply got (Gemini back): price shown as before, unchanged behaviour.
- The send path (messages route with ASK_ALL intent and a quoted price) refuses the same way as the quote route, charging nothing, if providers changed between quote and send.

---

### Task 1: Claim before metering in the AI-details fill

**Files:**
- Modify: `prisma/schema.prisma` (ResearchSource: `aiDetailsClaimedAt DateTime?`) + new migration
- Modify: `src/features/research/server/ai-source-details.ts`
- Test: the existing test file for ai-source-details (follow its prisma/meter mocking pattern)

**Interfaces:**
- Produces: `claimAiDetails(userId: string, projectId: string, sourceId: string, now: Date): Promise<boolean>` and `releaseAiDetailsClaim(userId: string, sourceId: string, claimedAt: Date): Promise<void>` (exported for tests); `AI_DETAILS_CLAIM_MS`.

- [ ] **Step 1: Write failing tests**
  - `two concurrent fills of the same source meter and extract once`: run two `fillAiDetails` calls for the same one source concurrently with an extractor that resolves after both have started; assert `runMetered` called once, extractor called once, and the two results' `filled` sum to 1.
  - `a claim newer than 10 minutes blocks; an older one does not`: `claimAiDetails` returns false when `aiDetailsClaimedAt` is now − 9 min, true when now − 11 min.
  - `claim is released after a failed extraction`: extractor throws; afterwards `aiDetailsClaimedAt` for that source is null (or `releaseAiDetailsClaim` called with the same timestamp), and an immediate second fill runs.
  - `release only clears its own claim`: `releaseAiDetailsClaim` with an older timestamp leaves a newer claim untouched.
- [ ] **Step 2: Run them; show the failures.**
- [ ] **Step 3: Implement.** Migration adds the nullable column. `claimAiDetails` is one `updateMany` with `where: { id, userId, projectId, metadataVerified: false, year: null, OR: [{ aiDetailsClaimedAt: null }, { aiDetailsClaimedAt: { lt: new Date(now - AI_DETAILS_CLAIM_MS) } }] }`, `data: { aiDetailsClaimedAt: now }`, returns `count === 1`. `releaseAiDetailsClaim` is `updateMany` where `{ id, userId, aiDetailsClaimedAt: claimedAt }` → `null`. In the loop of `fillAiDetails`, after the existing per-source re-check and before `runMetered`: claim, `continue` if false; wrap the metered run and write in `try/finally` that releases. Keep the existing usage-limit early return (release runs via finally). Add a comment that a source confirmed during the model call is charged on purpose (work done; details kept).
- [ ] **Step 4: Run the tests and the full suite; pass.**
- [ ] **Step 5: Commit** `fix(research): claim each source before charging the AI details fill`

### Task 2: "Ask again using all" refuses when it would send no more papers

**Files:**
- Modify: `src/features/research/server/ask-again.ts`
- Modify: the quote route (`app/api/research/messages/quote`) and the messages route's ask-again hold, wherever they switch on `PreparedAskAgain.status`
- Test: existing ask-again and route tests

**Interfaces:**
- Consumes: the reply's given-paper count, read from where the stream's `givenCount` comes from for that stored message (find it; do not recompute from citations).
- Produces: `PreparedAskAgain` gains `{ status: "nothing-more"; given: number; available: number }`; `nothingMoreMessage(given: number, available: number): string` returning the exact copy in Global Constraints.

- [ ] **Step 1: Write failing tests**
  - `prepareAskAgain all: plan sends as many papers as the reply was given → nothing-more` (given 7, available 12, plan sends 7) with `given: 7, available: 12`, and no estimate computed.
  - `prepareAskAgain all: plan sends more → ready` (given 7, plan sends 12), unchanged.
  - `prepareAskAgain flag mode never returns nothing-more`.
  - Quote route: `nothing-more` → non-2xx JSON `{ message: nothingMoreMessage(7, 12) }`, no usage hold.
  - Messages route with ASK_ALL intent: `nothing-more` → same message, nothing metered, no messages stored.
- [ ] **Step 2: Run them; show the failures.**
- [ ] **Step 3: Implement.** In `prepareAskAgain`, after `sent` is known and only for `input.mode === "all"`: if the number of papers in `sent` ≤ the reply's given count, return `nothing-more` with `available` = the context's available count. Map the status in both routes to the message. `AskQuote` already shows a route's `message`; no UI change unless a test shows otherwise.
- [ ] **Step 4: Run the tests and the full suite; pass.**
- [ ] **Step 5: Commit** `fix(research): don't price "ask again using all" when no more papers fit`

### Task 3: Phase links keep the chat's scroll

**Files:**
- Modify: `src/features/research/ui/project-workspace.tsx` (phase `Link` in `ProjectColumn`)
- Test: the existing project-workspace test, or a new one mocking `next/link` to capture props

- [ ] **Step 1: Failing test** `phase links do not scroll the page`: every link in the "Project phases" nav is rendered with `scroll={false}`.
- [ ] **Step 2: Run; show the failure.**
- [ ] **Step 3: Add `scroll={false}` to the phase `Link`.**
- [ ] **Step 4: Run tests; pass. Manually: open a long chat, click a phase, chat stays put.**
- [ ] **Step 5: Commit** `fix(research): phase links keep the chat's scroll position`

### Finish
- [ ] requesting-code-review on the whole branch; fix findings.
- [ ] Open one PR. Report: tests before/after, migration name, and the Review Focus items each with its test.
