# Free Limits Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Thales stays inside Google's, Groq's and Vercel's free limits with ten students on the same day.

**Architecture:** A claim in the database before each Gemini request replaces the count per student; the existing Gemini-limit context keeps moving turns to the next AI. A job deadline travels the same way, through the meter, and the transports read it. Page counts live on the document and feed the one place that prices PDFs.

**Tech Stack:** Next.js 16, Prisma with raw SQL claims, Vitest with a real schema where locking matters.

**Spec:** `docs/superpowers/specs/2026-12-27-free-limits-design.md`

## Global Constraints

- Settings, read once in `src/lib/config/env.ts`, whole numbers, with these defaults: `GEMINI_DAILY_REQUESTS=450`, `GEMINI_STUDENT_REQUESTS=40`, `GEMINI_SCANNED_RESERVE=30` (changed 2026-12-28, and the student share from 60 to 40 on 2026-12-31; Task 1 was built with 18, 5 and 4). A wrong value falls back to the default and logs it. Don't edit `.env`.
- Google's day is the date in `America/Los_Angeles`, daylight saving included.
- Every request to Gemini claims first, retries too. A claim that fails sends nothing. A claim is never given back.
- Charges, prices shown first, free failures and the credits themselves work as today, except the two changes in Task 2A, the price per page in Task 3, and ordinary chat messages (added 2026-12-29): each holds the price the server works out for that exact message, and is never charged above it. The line under the box stays a guide.
- New tables get the same locks as the others: row security on, no grants for `anon` and `authenticated`.
- Students read "Google AI", not "Gemini", in the new sentences. Copy, exact:
  - Settings and the usage panel: `Google AI: 3 of your 40 used today. Thales has 417 left for everyone.` The numbers come from the settings; the 30 kept ones aren't in "left for everyone".
  - Share used: `You've used your 40 Google AI requests for today. Only Google's AI can read this scanned PDF. Try again after 4:00 PM.`
  - Day used: `Google's free AI is used up for today. Only it can read this scanned PDF. Try again after 4:00 PM.`
  - The time is the student's own, with the day when it isn't today.
- Ask kian before applying the migration. No new packages. No AI calls and no credits; only Google's `countTokens`, on made-up PDFs.

## Review Focus

1. Two students, or two tabs, take the last request at the same moment, or one turn asks Gemini twice: the count never passes the limit and nobody gets an error they don't deserve. (Task 1)
2. The day changes in California while a turn is running, on the two daylight saving nights, or for a student in another time zone. (Task 1)
3. A turn is priced for Gemini and then answered by Groq, or the reverse: the charge never passes the price shown. (Tasks 1, 3)
4. The page is closed, reloaded, or pressed twice in the middle of "Regenerate everything", or the document changes between two jobs. (Task 4)
5. A job is stopped near the limit while it is saving: either everything of that job is kept and charged, or nothing is. (Task 5)
6. An export with quotes, emoji, line breaks and thousands of rows is still the same valid file. (Task 6)

---

### Task 1: One Google count

**Files:**
- Create: a migration `add_free_limits`, `src/features/usage/server/gemini-day.ts`, `src/features/usage/domain/gemini-day.ts`
- Modify: `prisma/schema.prisma`, `src/lib/config/env.ts`, `src/features/usage/server/{meter,period,gemini-limit}.ts`, `src/features/usage/domain/{limits,types}.ts`, `src/lib/ai/gemini/*.ts`, `src/lib/ai/turn-attempts.ts`, `src/lib/ai/provider-errors.ts`, `src/features/settings/ui/sections/plan.tsx`, `src/features/usage/ui/usage-panel.tsx`
- Test: create `test/gemini-day.test.ts`, `test/gemini-day-sql.test.ts`; modify `test/gemini-limit-fallback.test.ts` and the usage screens' tests

**Interfaces (produces):**
```prisma
model GeminiDay {
  day      String    @id   // "2026-12-27", in California
  requests Int       @default(0)
  closedAt DateTime?       // Google said the day is used up
}
model GeminiDayStudent {
  day      String
  userId   String          // deleted with the account
  requests Int    @default(0)
  @@id([day, userId])
}
// Document
pageCount Int?             // Task 3
```
```ts
export type GeminiClaim = { ok: true } | { ok: false; reason: "student" | "day"; opensAt: Date };
export function claimGeminiRequest(input: { userId: string; onlyGemini: boolean }): Promise<GeminiClaim>;
export function closeGeminiDay(): Promise<void>;
export function readGeminiDay(userId: string): Promise<{ used: number; share: number; left: number; opensAt: Date }>;
```

- [ ] **Step 1: Failing tests**
  - The claim: 14 ordinary ones pass, the 15th is refused, 4 scanned ones still pass, the 19th of the day is refused. A student's 6th is refused, whatever the day has left. Fifty claims at once never pass a limit (real schema).
  - A refusal changes neither count. A failed or timed-out request stays counted.
  - Google's daily refusal closes the day; its per-minute refusal doesn't. Closed means nobody claims until the next day.
  - Every function that sends to Gemini claims first. A test lists the callers of Gemini's address and fails for a new one that doesn't.
  - A refused claim in the middle of a turn moves on to the next AI. For a scanned PDF it gives the right sentence, before any hold when it's already known.
  - The old count on `UsagePeriod` is no longer read to decide. Old rows and past days' panels still work.
  - Rows older than 30 days are deleted now and then. Deleting an account removes the student's rows and leaves the day's total.
  - Both screens show the line, and nothing about a share when Google's AI isn't set up. "Resets" no longer says both limits share a time.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.** One statement per claim. Show kian the whole SQL and ask before applying it.
- [ ] **Step 4: Run** again, plus every meter and chain test. Expected: PASS.
- [ ] **Step 5: Commit** `feat(usage): one Google count for everyone`.

### Task 2: Chat names without AI

**Files:**
- Modify: `app/api/study-partner/messages/route.ts`, `src/features/study-partner/actions/study-partner.ts`, `src/features/study-partner/server/chain.ts`, `src/features/usage/domain/{estimates,chat-message-price}.ts` (the headroom for the title call), `docs/legal/privacy.md`
- Test: modify the chat entry-point tests

- [ ] **Step 1: Failing tests**
  - A first message makes one AI request in all, and the chat is named by `buildSessionTitle`. Renaming by hand still works. Old names stay.
  - No price gets higher.
  - The privacy page's Groq cell reads `The same, but as text only, when it reads papers, when you choose it, or when Gemini can't answer`, and the page says `Last updated 27 December 2026`. Students don't have to agree again, because Groq now gets less.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.** Remove `generateChatTitle` and what only it used.
- [ ] **Step 4: Run** again. Expected: PASS.
- [ ] **Step 5: Commit** `feat(chat): name chats from the first message`.

### Task 2A: The new model, its limits, and the allowance (added 2026-12-28)

- [ ] **Step 1: Failing tests**
  - `gemini-3.5-flash-lite` is the default for every feature. No request to a Gemini 3 model sends `temperature` (Google ignores it) or `thinkingBudget`; it sends `thinkingLevel: "minimal"`, the lowest there is. A 2.5 model set by hand keeps the old settings, because `thinkingLevel` is an error there.
  - A new reply is saved and shown with Google's `modelVersion`, streamed or not, and with the model asked for when Google gives none. Saved replies don't change.
  - The three new defaults. A refusal for the minute goes on to Groq and leaves the day open.
  - A day opened after the change has 2,000 credits; one opened before keeps 1,000, and no screen calls that reduced. Every place that shows or assumes 1,000 is checked.
  - Normal test runs can't reach a real database, whatever `.env` says.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.** If it needs a migration, stop and show kian the SQL.
- [ ] **Step 4: Run** again. Expected: PASS.
- [ ] **Step 5: Commit** `feat(ai): move to gemini-3.5-flash-lite, with its limits`.

### Task 3: Real page counts

**Files:**
- Modify: `src/features/documents/server/{uploads,grounding}.ts`, `src/features/research/server/scholar/import-source.ts`, `src/lib/ai/grounding/fallback.ts`, `src/features/usage/domain/{estimates,credits,limits}.ts`, `src/features/study-partner/server/message-price.ts`, every page that prices a document
- Create: `scripts/save-page-counts.mjs`
- Test: create `test/pdf-page-count.test.ts`; modify the estimate tests

- [ ] **Step 1: Measure first.** With `countTokens` for the model in use, count made-up PDFs of 1, 5 and 20 pages: text only, scanned at normal and at high quality, and slides. Report tokens per page. **Done 2026-12-27:** `countTokens` says 560, but two real requests (20 pages of text, and the same pages scanned) both reported exactly 520. `TOKENS_PER_PDF_PAGE = 520`, decided by kian.
- [ ] **Step 2: Failing tests**
  - Uploads, papers added from search, and a PDF read later all save the count, also for scanned PDFs and ones too long to read. An unreadable PDF saves none.
  - An 8 MB scan of 20 pages is priced as 20 pages, the same on every page, button, chat line and server. Without a count the price is as today.
  - A count from the browser is never used.
- [ ] **Step 3: Run.** Expected: FAIL.
- [ ] **Step 4: Implement.** The script fills in missing counts from the stored PDFs, prints numbers only, and changes nothing without `--write`. Run it without `--write` on the development database and report the result. kian decides about the rest.
- [ ] **Step 5: Run** again. Expected: PASS.
- [ ] **Step 6: Commit** `feat(usage): price PDFs by their real pages`. Then show kian the old and new prices for a 10-page PDF, a 20-page scan and the 141-page thesis, and carry on.

### Task 4: "Regenerate everything" in separate jobs

**Files:**
- Modify: `src/features/documents/actions/regenerate.ts`, `src/features/documents/ui/detail/regenerate-all-dialog.tsx`, its caller and notices
- Test: modify the regenerate tests

**Interfaces (produces):** `regeneratePartAction({ documentId, part: "summary" | "flashcards" | "quiz", quotedCredits })`, one part per call, checked, priced, capped and free on failure by itself.

- [ ] **Step 1: Failing tests**
  - One price first: the sum of the parts' prices, as today. If any part costs more than shown before the first one starts, nothing runs and the new total is shown.
  - Parts run one after another, never two at once, and only parts that exist. The dialog says `1 of 3: summary`, `2 of 3: flashcards`, `3 of 3: quiz`, for screen readers too.
  - A part that fails is named at the end, the next one still runs, and the finished ones are kept and charged. When the credits or the day run out, the rest are skipped with one sentence.
  - Closing the dialog keeps it going and the page shows the progress. Leaving the page stops before the next part. Nothing runs twice after a reload or a double press.
  - A part whose price rose meanwhile is skipped and named, never run at a higher price.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.** Next runs one server action at a time in a tab, so the page must stay usable or say why it isn't.
- [ ] **Step 4: Run** again. Expected: PASS.
- [ ] **Step 5: Commit** `feat(documents): regenerate in separate jobs`.

### Task 5: Four minutes for every AI job

**Files:**
- Create: `src/lib/ai/job-deadline.ts`
- Modify: `src/features/usage/server/meter.ts`, the transports in `src/lib/ai/`, the pages and routes that start AI jobs
- Test: create `test/job-deadline.test.ts`

- [ ] **Step 1: Failing tests**
  - A metered job has 240 seconds from its start. Each request's timeout is the smaller of its own and what's left. With under 15 seconds left, no new request starts.
  - Out of time: the student reads `That took too long, so it was stopped. You weren't charged. Try again in a moment.`, the hold is released and nothing half-made is saved. A chat reply already on screen is kept as today.
  - Every page and route that can start an AI job sets `maxDuration = 300`. A test fails for a new one that doesn't.
  - Paper search and import: list their longest possible time. If one can pass 300 seconds, give it the same limit.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** again. Expected: PASS.
- [ ] **Step 5: Commit** `feat(ai): stop long jobs before the host does`.

### Task 6: Exports in pieces

**Files:**
- Modify: `app/api/export/route.ts`, `app/api/research/[projectId]/export/route.ts`, `app/api/documents/[documentId]/export/route.ts`
- Test: modify the export tests

- [ ] **Step 1: Failing tests**
  - "Export everything" gives the same data as before, is valid JSON, and is sent in pieces of at most 1 MB. A made-up library of 30 MB downloads whole, without loading it all at once.
  - If reading fails halfway, the download fails in the browser. It never ends as a short file that looks complete.
  - Owner checks, the limit on how often, the file name and the headers are unchanged.
  - Make a list of every other answer that could pass 4.5 MB: pages with long PDF text, chat threads, server actions. Report it. Fix the ones that can.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** again. Expected: PASS.
- [ ] **Step 5: Commit** `fix(export): send large files in pieces`.

### Task 7: Verify and open the PR

- [ ] **Step 1:** Full test suite, type check, lint and production build. Expected: all pass.
- [ ] **Step 2:** In a real browser with a pretend AI and throwaway accounts, at 1440 and 390 px: the Google line with some, none and closed; a scanned PDF at each limit; a new chat's name; "Regenerate everything" with one part failing, with the dialog closed, and with the page left; a large export. Delete the accounts after.
- [ ] **Step 3:** Use superpowers:requesting-code-review on the whole branch, with the Review Focus list. Fix what it finds, tests first.
- [ ] **Step 4:** Open the PR. Don't merge.
