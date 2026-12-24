# Price First Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Outside ordinary chat messages, nothing spends a credit without a price shown first, and the charge never passes that price.

**Architecture:** Reuse what flashcards and quizzes have: the server prices the real request, the button posts `quotedCredits`, the action refuses a lower quote before metering, and the meter caps the charge at the hold. A quiz asked for in chat becomes a free offer that a second request accepts by message id.

**Tech Stack:** Next.js 16 server actions and routes, `usePricedAction` and `PricedSubmitButton`, the usage meter, Vitest.

**Spec:** `docs/superpowers/specs/2026-12-24-price-first-design.md`

## Global Constraints

- One function per kind of work makes both the page's price and the server's hold, so the two can't drift.
- Check the quote with `parseQuotedCredits`, answer with `PRICE_CHANGED_MESSAGE` and the new price, before `runMetered` and before any provider call.
- Every priced run uses `capChargeAtHold: true` and `storeChargedCredits: true`, as the study sets do. The section Draft keeps its own way of showing absorbed credits.
- A failed run costs 0 for every run this PR prices (`waiveOnFailure: true`): when the AI answered but the result couldn't be used or saved, the student pays 0. Today only the flashcard and quiz buttons and "Regenerate everything" do this. Saving the result happens inside the metered work, so a failed save is free too. The requests still count toward the daily Gemini limit.
- Never read a price, a question count or a document from the browser as true. The quote can only stop a run.
- Copy, exact:
  - Buttons: the label, then ` · up to N credits` (`1 credit`), as `PricedSubmitButton` does.
  - Offer: `I can make 10 questions from "Sleep and Memory".` and `Make quiz`
  - Used offer: today's quiz card replaces the button.
  - Offer that no longer fits: `This offer is out of date. Ask for the quiz again.`
  - Chat line: `Each message: up to about 30 credits`
- No new packages, no migration, no live AI calls.

## Review Focus

1. The same offer is pressed twice, in two tabs, or resent: one quiz, one charge. (Task 3)
2. The document, notes or papers change between seeing the price and pressing: the new price is shown and nothing runs. (Tasks 1, 2, 3)
3. A student types while the critique price is on screen: the price doesn't jump on every word, and pressing doesn't loop on "The price changed". (Task 2)
4. The price is above the credits left: the button says so in words, and pressing spends nothing. (Tasks 1, 2)
5. A message that only mentions a quiz ("I failed my quiz") gets an ordinary answer, never an offer, and one that asks for two things still gets an answer the student can use. (Task 3)

---

### Task 1: Summaries and missed questions

**Files:**
- Modify: `src/features/usage/domain/estimates.ts`, `src/features/documents/actions/summaries.ts`, `src/features/documents/ui/generate-summary-form.tsx`, `src/features/documents/ui/detail/document-detail-header.tsx`, `app/(app)/documents/[documentId]/page.tsx`, `src/features/flashcards/actions/remediation.ts`, `src/features/quizzes/ui/quiz-results-screen.tsx` and what feeds it
- Test: create `test/priced-summary.test.tsx`, `test/priced-remediation.test.tsx`

**Interfaces (produces):** `estimateSummary(size: StudySourceSize): UsageEstimate`, used by the summary button and by the summary step of "Regenerate everything", whose price must not change.

- [ ] **Step 1: Failing tests**
  - `estimateSummary` of a stored row equals that of the context built on the server, for notes only, a readable PDF and a scanned PDF.
  - Summary: no quote, a low quote and a made-up quote (`-5`, `1e9x`, empty) all refuse before any provider call and return the price. An equal or higher quote runs. The charge is capped at the hold.
  - The button reads `Generate summary · up to N credits`, and `Regenerate summary · …` once there is one.
  - Missed questions: the price is made from the same missed questions as the run, on the results page after an attempt and after a reload. `Make flashcards from 4 · up to N credits`.
- [ ] **Step 2: Run** both files. Expected: FAIL.
- [ ] **Step 3: Implement.** Build the missed-question source in one function that both the price and the action use. The price reaches the page from the server.
- [ ] **Step 4: Run** again, plus the regenerate and quiz results tests. Expected: PASS.
- [ ] **Step 5: Commit** `feat(credits): price summaries and missed-question cards`.

### Task 2: Research

**Files:**
- Modify: `src/features/research/actions/{question,outline,synthesis,critique,review,source-cards}.ts`, `src/features/research/server/generate-section-draft.ts`, the batch reading panel (`batch-card-button.tsx` and what runs it), `src/features/research/ui/{question-coach,outline-panel,section-row,synthesis-panel,critique-panel,review-run,source-card-editor}.tsx`, the server code that loads those tabs
- Create: `src/features/research/server/prices.ts`
- Test: create `test/priced-research.test.tsx`

**Interfaces (produces):** in `prices.ts`, one function per run that returns its `UsageEstimate` from the same input the run builds: `coachPrice`, `outlinePrice`, `briefPrice`, `synthesisPrice`, `critiquePrice`. The AI review keeps `prepareProjectReview(...).estimate`, and one paper keeps `sourceCardEstimate()`.

- [ ] **Step 1: Failing tests**, for each of the eight actions: refused with the new price before any provider call when the quote is missing or low; runs when equal; capped at the hold. Then:
  - Every button shows its price: the first run, the regenerate dialog, one brief in a section row, and one paper from its text or its PDF. "Synthesise 4 sources · up to N credits".
  - The lines about credits left stay where they are today, without repeating the price.
  - Coach: the price is for the longest topic allowed, so it doesn't change while typing.
  - Critique: the text is priced in steps of 2,000 characters, rounded up, on the page and on the server, so small edits don't change it. The price follows the saved text after an autosave.
  - Reading all missing papers: the price per paper that was shown is sent with each paper, checked before each one, and caps it. If it went up, the batch stops and shows the new price.
  - Structure and Coach: never charge more than the price shown. They already check it.
  - A run whose answer can't be used or saved costs 0, for every run above, and still counts its Gemini requests.
  - Above the credits left: disabled, with `This needs up to N credits and you have M left today.`
- [ ] **Step 2: Run** `npx vitest run test/priced-research.test.tsx`. Expected: FAIL.
- [ ] **Step 3: Implement.** Load prices with the tab that shows them, not on every project page. Price briefs from the packs the page already has, in one query where possible.
- [ ] **Step 4: Run** again, plus the tests of the changed files. Expected: PASS.
- [ ] **Step 5: Commit** `feat(credits): price every research run`.

### Task 3: The quiz offer

**Files:**
- Modify: `app/api/study-partner/messages/route.ts`, `src/features/study-partner/server/quiz.ts`, `src/features/study-partner/server/sessions.ts`, `src/features/study-partner/ui/stream.ts`, `study-partner-workspace.tsx`, `widget/chat-widget.tsx`, `quiz-action-card.tsx`, `study-partner-message-thread.tsx`
- Test: create `test/chat-quiz-offer.test.tsx`; modify the chat quiz tests

**Interfaces (produces):**
```ts
export type QuizOffer = { messageId: string; documentTitle: string; questions: number; credits: number };
// new stream event
| { type: "quiz_offer"; offer: QuizOffer }
// accepting: the same route, with this body instead of a message
{ acceptQuizOffer: string /* messageId */; quotedCredits: number }
```

- [ ] **Step 1: Failing tests**
  - A quiz request saves the student's message and the offer, spends 0 and calls no provider, not even to name the chat. The number offered is the one that would be made, after the limit for short texts.
  - No document fits: today's reply, no offer.
  - Accepting loads the reply by id and owner, reads the request again from the student's own message before it, picks the document again, and prices it. Someone else's id, a reply that wasn't an offer and an offer already used are refused, and nothing runs.
  - A higher price returns the new one and the button shows it. An equal one makes the quiz, puts it on that same reply and charges at most the price.
  - The quiz comes from the document the offer names. A picked document with a different title makes nothing, spends 0 and says the offer is out of date. If two documents share the title, the one attached to the student's message is used; with none attached, it is out of date.
  - Old replies are never offers: no document to use, one that can't be read, a failed quiz, every "Thales is busy" message, and an AI reply with the very same sentence.
  - Every wording in the list is still recognised, for any title (quotes, brackets, line breaks), and the current one is in the list. Rewording without keeping the old one fails a test.
  - Two accepts at once make one quiz. A failed one leaves the offer usable and costs 0.
  - After a reload, the offer is still there with today's price. An offer whose attached document was deleted says `That document is gone, so this quiz can't be made.` With none attached, it is out of date.
  - When the document already has a quiz, the document page's warning shows with the button, with today's numbers. A quiz or score that came after it is kept, at 0 credits, and the offer shows again with the new warning.
  - The same in the full page and in the small chat window.
- [ ] **Step 2: Run** `npx vitest run test/chat-quiz-offer.test.tsx`. Expected: FAIL.
- [ ] **Step 3: Implement** without a migration: an offer is an assistant reply with no AI name and no quiz, right after a student message that `detectQuizIntent` recognises, whose whole text is the offer sentence. One file, `src/features/study-partner/domain/quiz-offer.ts`, builds the sentence and reads it back, from a list of every wording ever used. If that can't tell an offer from an old reply for certain, stop and say so. Hold the student's row, or another lock that already exists, while accepting.
- [ ] **Step 4: Run** again, plus the Study Partner tests. Expected: PASS.
- [ ] **Step 5: Commit** `feat(chat): offer a quiz with its price first`.

### Task 4: The line for chat messages

**Files:**
- Modify: `src/features/usage/domain/estimates.ts`, the Study Partner composer and small window, `src/features/research/ui/research-chat.tsx`, the loaders of both
- Test: create `test/chat-message-price.test.tsx`

- [ ] **Step 1: Failing tests**
  - Study Partner: the number comes from `estimateChatTurn` with a full-length message of 2,000 characters, this chat's recent messages and the attached document, rounded up to the next 5. It changes when a document is attached or removed.
  - Project chat: the same, from the request that would carry every paper that fits.
  - The line is part of the message box's description for screen readers, isn't announced on each change, and doesn't move the layout at 360 px.
  - It's hidden when signed out or when no AI is set up.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.** Send the number for each attachable document with the list that already loads. No request while typing.
- [ ] **Step 4: Run** again. Expected: PASS.
- [ ] **Step 5: Commit** `feat(chat): say what a message can cost`.

### Task 5: Keep it that way, verify, open the PR

- [ ] **Step 1:** Create `test/every-run-is-priced.test.ts`. It lists every file that calls `runMetered` or `beginMeteredTurn`, and fails unless the file checks a quote and caps the charge, or is on a short list with a reason. That list may hold only ordinary chat messages. A new caller fails until someone decides. If it finds a run this plan missed, such as the old Study Partner form action, price it the same way and say so in the report.
- [ ] **Step 2:** Full test suite, type check, lint and production build. Expected: all pass.
- [ ] **Step 3:** In a real browser with no AI keys and a throwaway account, look at every priced button at 1440 and 390 px, the offer in both chats, and the chat line. Report each label with its number.
- [ ] **Step 4:** Use superpowers:requesting-code-review on the whole branch, with the Review Focus list. Fix what it finds, tests first.
- [ ] **Step 5:** Open the PR. Don't merge.
