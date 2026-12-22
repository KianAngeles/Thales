# Study Set Size Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Students choose 10, 20 (recommended) or 30 flashcards or quiz questions, and see the most it can cost before they click.

**Architecture:** One domain module holds the allowed counts. `estimates.ts` prices a set from the source's size and the count, so the page and the server get the same number. The generation pipeline takes a target count for every provider. One shared picker component is used on the document page and in a dialog for replacing a set and for collections.

**Tech Stack:** Next.js 16 server actions, Prisma, Vitest, Tailwind v4.

**Spec:** `docs/superpowers/specs/2026-12-23-study-set-size-design.md`

## Global Constraints

- Counts from the buttons: exactly 10, 20 or 30; 20 is the default. Chat: 4 to 30; no number means up to 10.
- No database migration, no new dependency. Never print or edit `.env`; never print a key.
- Live AI calls only in Task 1: at most 6 Gemini (plus 2 more for the thin source, agreed later), 6 Groq and 4 OpenRouter requests, through a throwaway script, no Thales credits and no student documents. Tests never call the network.
- The charge never exceeds the price shown. A generation that saves nothing charges 0.
- Copy, exact:
  - `How many cards?` / `How many questions?`; options `10`, `20 · Recommended`, `30`
  - `Generate flashcards · up to N credits` / `Generate quiz · up to N credits` / `Generate collection quiz · up to N credits`
  - `Replace flashcards · up to N credits` / `Replace quiz · up to N credits`
  - `Made 21 of the 30 you asked for. Thales only keeps good, different ones.` (page, quiz page and chat)
  - `The price changed. Check it and try again.`
  - `Choose 10, 20 or 30.`
- Short sources: at most 1 item per 10 words of readable text (notes plus extracted text), never under 4; no limit when the text can't be counted. Applied on the server before generating, and in the price, for documents, collections and chat.
- Never log text recovered from a rejected Groq reply.
- Leave OpenRouter's model alone; it gets its own PR.

## Review Focus

1. The student asks for 30 on a one-paragraph note: a smaller set with no repeats and the "Made X of the Y" line, not an error and not padding. (Tasks 3 and 4)
2. The model returns more than asked, or the same question twice: extras and repeats are dropped before saving. (Task 3)
3. The first provider fails after spending tokens and the second succeeds: the charge still stays within the price shown. (Task 4)
4. A page left open while the document's text or file changed: nothing runs at the old price if the new one is higher. (Task 4)
5. Replacing a quiz that has scores fails half-way: the old quiz and its scores are still there, and the charge is 0. (Task 4)
6. Groq rejects its own reply: the good items are saved, the tokens are charged within the price shown, and no recovered text reaches the logs. (Tasks 3 and 4)
7. A short note, a scanned PDF and a collection with both: the limit, the price and the number generated agree. (Tasks 2 and 4)

---

### Task 1: Measure long sets before building

**Files:** a throwaway script outside the repo; delete it after. No app code.

- [ ] **Step 1:** Use one long source (about 25,000 characters of a public-domain or repo text) and one thin source (about 150 words). Send the app's own prompts and schemas, changed to ask for 30 items (minimum 4 in the schema, maximum 30).
  - Gemini: 30 questions and 30 cards on the long source with `thinkingConfig: { thinkingBudget: 0 }`; 30 questions without that setting; 20 questions on the thin source.
  - Groq: 30 questions, 30 cards, 20 questions on the thin source, all with `max_tokens: 12000`.
  - OpenRouter: 30 questions with `max_tokens: 12000`.
- [ ] **Step 2:** For each call record: items returned, repeats, whether it was cut off, seconds, output tokens, thinking or reasoning tokens, output tokens per item. Check the answer key of 10 questions per provider by hand.
- [ ] **Step 3: Decide.**
  - Set `OUTPUT_TOKENS_PER_ITEM` for cards and for questions to the highest tokens-per-item seen (thinking and reasoning included, with the chosen Gemini setting), rounded up to the next 10.
  - Gemini: use `thinkingBudget: 0`, unless it gives a wrong answer key or clearly fewer items than the run without it.
  - **Stop and report before Task 2** if Gemini or Groq returns fewer than 25 good items from the long source, is cut off, or takes over 50 seconds. If only OpenRouter does, carry on and report it.

**Result (2026-12-23):**

| Call | Good items | Seconds | Tokens per item |
|---|---|---|---|
| Gemini, 30 questions, thinking off | 30 | 17.9 | 113.0 |
| Gemini, 30 cards, thinking off | 30 | 11.1 | 44.4 |
| Gemini, 30 questions, default thinking | 20 | 11.2 | 109.2 |
| Gemini, 13 questions, thin source | 13 | 12.2 | 95.8 |
| Groq, 30 cards | 29 | 2.9 | 49.3 with reasoning |
| Groq, 20 questions, thin source | 20 | 3.5 | 117.0 with reasoning |
| Groq, 30 questions, four tries | rejected (35 written; 21, 34 and 34 usable of 22, 35 and 35) | 5.5 to 6.8 | not reported |
| OpenRouter, 30 questions | model retired | | |

**Decided:** `OUTPUT_TOKENS_PER_ITEM = { flashcards: 50, quiz: 120 }`, from the long source only: 49.3 and 113.0, rounded up to the next 10. The thin runs are left out. Gemini uses `thinkingBudget: 0`. The stop rule applied; the owner agreed to go on with the Groq recovery in Task 3.

### Task 2: Counts and prices

**Files:**
- Create: `src/features/documents/domain/study-set-size.ts`
- Modify: `src/features/usage/domain/estimates.ts`
- Test: create `test/study-set-size.test.ts`, `test/usage-study-set-estimate.test.ts`

**Interfaces (produces):**
```ts
// study-set-size.ts
export const STUDY_SET_COUNTS = [10, 20, 30] as const;
export type StudySetCount = (typeof STUDY_SET_COUNTS)[number];
export type StudySetKind = "flashcards" | "quiz";
export const RECOMMENDED_STUDY_SET_COUNT: StudySetCount = 20;
export const MAX_STUDY_SET_ITEMS = 30;
export function parseStudySetCount(value: unknown): StudySetCount | null; // "20" or 20
export type StudySetPrices = Record<StudySetCount, number>;
export const MIN_STUDY_SET_ITEMS = 4;
export const WORDS_PER_STUDY_ITEM = 10;
export function countReadableWords(text: string): number; // tokens holding a letter or digit, or non-space characters / 12 if that is more
export function limitStudySetCount(count: number, readableWords: number | null): number; // null = can't be counted = no limit

// estimates.ts
export type StudySourceSize = { promptChars: number; hasPdf: boolean; documentCount: number; readableWords: number | null };
export function studySourceSize(documents: Array<AiDocumentContext | null | undefined>): StudySourceSize;
export function storedSourceSize(record: { title: string; content: string; summary: string | null; extractedText: string | null; extractionStatus: DocumentExtractionStatus; fileSizeBytes: number | null; hasPdf: boolean }): StudySourceSize;
export function studySetOutputTokens(kind: StudySetKind, count: number): number; // count * OUTPUT_TOKENS_PER_ITEM[kind]
export function estimateStudySet(input: { size: StudySourceSize; kind: StudySetKind; count: number }): UsageEstimate; // applies limitStudySetCount itself
export function studySetPrices(size: StudySourceSize, kind: StudySetKind): StudySetPrices;
```
`readableWords` is notes plus extracted text, never the summary. It is null for a PDF whose extraction isn't READY. `AiDocumentContext` gains an optional `readableWords?: number | null`, set by `buildCollectionGroundingContext`, whose composed notes also hold headings and summaries: the total over the documents it reads, or null when one of them is read only through its summary.

- [ ] **Step 1: Failing tests**
  - `limitStudySetCount`: 134 words gives 13 for 20 and 30, and 10 for 10; 12 words gives 4; 300 words gives 30; null leaves the count alone.
  - `countReadableWords`: table bars and dashes don't count; a long Japanese text without spaces isn't one word.
  - A 134-word note costs the same for 20 and 30, less than a long one, and exactly the price of 13.
  - A scanned PDF (INSUFFICIENT, FAILED or PENDING) has no limit, with or without notes.
  - A collection of a 60-word note and an 80-word note has 140 words; an unreadable scan beside them changes nothing; one with only a summary makes it null.
  - `parseStudySetCount`: "10", 20 and "30" parse; "15", "", "20.5", null, "1e1" and ["20"] give null.
  - Prices rise with the count: `prices[10] < prices[20] < prices[30]`, for both kinds, on a source of 300 words or more.
  - A quiz costs more than flashcards at the same count and source.
  - The page's price equals the server's: for a PDF of 450,000 bytes, a 40,000-character extraction, notes and a summary, `storedSourceSize(record)` and `studySourceSize([context])` give the same `promptChars`, and `estimateStudySet` the same credits. Repeat for a notes-only document.
  - The output part of the estimate is exactly `studySetOutputTokens(kind, count)`, with the limited count.
- [ ] **Step 2: Run** `npx vitest run test/study-set-size.test.ts test/usage-study-set-estimate.test.ts`. Expected: FAIL, modules missing.
- [ ] **Step 3: Implement.** Reuse `groundingChars` and `estimatePdfPages`, so a PDF is priced as today. Pass `estimatedOutputTokens` to `estimateUsage` with a `maxOutputTokens` that doesn't clamp it. Leave `estimateGeneration` as it is for research and summaries.
- [ ] **Step 4: Run** again, plus `test/usage-grounding-estimate.test.ts`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(study): set sizes and their prices`.

### Task 3: Every provider makes the size asked for

**Files:**
- Modify: `src/lib/ai/pipelines/document-generation.ts`, `src/lib/ai/providers/index.ts`, `src/features/flashcards/actions/remediation.ts` (one card per missed question, from 8 to 30, with no word limit), `src/lib/ai/gemini/flashcards.ts`, `src/lib/ai/gemini/quiz.ts`, `src/features/study-partner/domain/quiz-intent.ts`
- Test: create `test/study-set-generation.test.ts`; modify `test/ai-document-grounding-fit.test.ts` only if a signature change needs it

**Interfaces:**
- `generateFlashcardsWithFallback(document, count: number, preferredProvider?)`
- `generateQuizWithFallback(document, preferences?, preferredProvider?)`, with the size in `preferences.questionCount`
- `quiz-intent.ts`: `MAX_QUIZ_QUESTIONS` becomes 30; new `DEFAULT_CHAT_QUIZ_QUESTIONS = 10`
- `cleanStudyItems<T extends { prompt: string }>(items: T[], count: number): T[]`, exported from the pipeline: drops a repeated prompt (compared without case, punctuation or extra spaces), then keeps the first `count`. The minimum of 4 is checked after it.
- `completeStructured` options gain `timeoutMs?: number` (60 s by default) and `recoverRejected?: boolean`, set only for cards and questions

**Groq recovery:** with `recoverRejected`, when Groq answers 400 with `error.code === "json_validate_failed"` and a non-empty string `error.failed_generation`, count the usage, then return that text parsed like a normal reply (reasoning tags and code fence stripped). Usage comes from the reply if Groq reports it; otherwise it is estimated from the prompt and text lengths with `measured: false`. Text that isn't JSON throws `Groq returned invalid JSON.`, never the parser's own message, which quotes the text. With no text, it fails as today.

- [ ] **Step 1: Failing tests** (providers mocked as in `ai-document-grounding-fit.test.ts`; `fetch` stubbed for Gemini)
  - Asked for 30: the schema sent has `minItems: 4, maxItems: 30`, for Gemini and the fallbacks, cards and questions.
  - `max_tokens` for the fallbacks is `Math.max(4096, Math.ceil(studySetOutputTokens(kind, count) * 1.5))`.
  - The Gemini body has the thinking setting chosen in Task 1.
  - The prompt has this rule, with the right noun and number: `- Create 30 questions. If the material does not support that many good, different ones, create as many as it does, down to 4. Never repeat a question or pad with trivia. Never ask about the same fact twice in different words.`
  - 32 returned with 2 repeats, asked for 30: 30 saved in order. 14 returned, asked for 20: 14 saved, no error. 3 usable: error, as today.
  - No `questionCount`: up to 10, as today.
  - Groq recovery, on a small made-up fixture with the faults seen in Task 1 (the saved replies hold choices from outside the test source, so they stay out of the repo): 22 questions with the last cut short gives 21; 35 with one short of choices gives 30; 35 good ones gives 30; the same for cards. 3 usable, broken JSON and a missing text each go to the next provider. Usage is recorded once as not measured, or as measured when Groq reports it. No console call contains recovered text. A research call that gets the same rejection fails as today.
  - A summary or research call still times out at 60 seconds.
  - `detectQuizIntent("quiz me with 25 questions")` gives 25; "make a quiz with thirty questions" gives 30; "quiz me with 50 questions" gives 30; "give me a quiz with twenty-five questions" gives 25.
- [ ] **Step 2: Run** `npx vitest run test/study-set-generation.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.** The minimum for cards becomes 4, matching the usable minimum already enforced. Raise the request timeout to 90 seconds for these calls only.
- [ ] **Step 4: Run** it with `test/ai-document-grounding-fit.test.ts` and the study partner tests. Expected: PASS.
- [ ] **Step 5:** Run the three saved Groq replies through the finished code once, outside the repo: 21, 30 and 30.
- [ ] **Step 6: Commit** `feat(study): generate the number asked for`.

### Task 4: Server actions keep the price promise

**Files:**
- Modify: `src/features/flashcards/actions/flashcards.ts`, `src/features/flashcards/server/generation.ts`, `src/features/quizzes/actions/generate.ts`, `src/features/quizzes/server/generation.ts`, `src/features/documents/actions/regenerate.ts`, `src/features/usage/server/meter.ts`, `src/features/usage/domain/estimates.ts` (chat hold), `src/features/study-partner/server/quiz.ts`, `getDocumentNotice` and `app/(app)/documents/[documentId]/page.tsx` for the notice
- Test: create `test/study-set-actions.test.ts`; modify `test/usage-meter.test.ts`

**Interfaces:**
- `runMetered` input gains `waiveOnFailure?: boolean`: when the work throws, it settles with `{ waive: true }`.
- `FlashcardFormState` and `QuizGenerationFormState` gain `quote?: number`.
- The three generate actions read `count` and `quotedCredits` from the form.
- New: `quoteCollectionQuizAction(collectionId: string): Promise<{ prices: StudySetPrices } | { message: string }>`, owner-checked.

**Rules:**
- A missing or invalid `count` returns `Choose 10, 20 or 30.` and queries nothing more. A missing or non-numeric `quotedCredits` is treated as 0.
- Build the source, then price it. Generate `limitStudySetCount(count, size.readableWords)` items, the same number the price used. If the new price is higher than `quotedCredits`, return `{ message: "The price changed. Check it and try again.", quote }` and run nothing.
- Otherwise run with `capChargeAtHold: true` and `waiveOnFailure: true`. The hold is the server's new price, never the posted number, so a changed form can't raise it.
- After success, redirect as today, adding `&asked=<count>` (the number the student chose, not the limited one) when fewer were saved. The page shows the "Made X of the Y" line only when `asked` is 10, 20 or 30 and larger than the saved count; X comes from the database.
- Collection quizzes redirect to `/quizzes?set=...`: show the same line there.
- "Regenerate everything" uses each set's current size, between 4 and 30 and within the word limit, and each step is capped and waived the same way.
- Chat: generate `limitStudySetCount(questionCount ?? 10, words)` questions from the document chosen. The hold uses `studySetOutputTokens("quiz", …)` with the same limit from the attached document, or no limit when the message names a topic, since that can pick another document. When the student gave a number and fewer were made, the reply adds `Made 21 of the 30 you asked for. Thales only keeps good, different ones.`

- [ ] **Step 1: Failing tests:** one per rule above, plus:
  - A 134-word note asked for 30: 13 requested from the provider, the price of 13 held, and `asked=30` in the redirect. The same limit in a collection, in chat and in "Regenerate everything". A scanned PDF asked for 30 requests 30.
  - A recovered Groq reply is charged for its estimated tokens, never above the price shown.
  - Another student's document or collection is refused, for the actions and the quote.
  - A price rise calls no provider and takes no hold.
  - Provider A reports 200 credits and fails, B reports 60 and succeeds, shown price 145: charged 145.
  - The provider answers but nothing usable can be saved: charged 0, and the existing quiz, attempts and cards are untouched.
- [ ] **Step 2: Run** `npx vitest run test/study-set-actions.test.ts test/usage-meter.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** again. Expected: PASS.
- [ ] **Step 5: Commit** `feat(study): priced, capped generation by size`.

### Task 5: The picker

**Files:**
- Create: `src/features/documents/ui/study-set-picker.tsx`, `src/features/documents/ui/replace-study-set-dialog.tsx`
- Modify: `generate-flashcards-form.tsx`, `generate-quiz-form.tsx`, `generate-collection-quiz-form.tsx`, `detail/regenerate-all-dialog.tsx`, `detail/document-detail-header.tsx`, the document page
- Test: create `test/study-set-picker.test.tsx`

**Interfaces:**
```ts
StudySetPicker({ kind, prices, value, onChange }: { kind: StudySetKind; prices: StudySetPrices; value: StudySetCount; onChange: (count: StudySetCount) => void })
```
It uses the existing `Segmented` radiogroup and renders the hidden `count` and `quotedCredits` inputs. The submit button's label carries the price.

- [ ] **Step 1: Failing tests**
  - 20 is selected at first, and the button reads `Generate quiz · up to 145 credits` for `{ 10: 85, 20: 145, 30: 205 }`. Choosing 30 changes it to 205, and submits `count=30` and `quotedCredits=205`.
  - Arrow keys move the choice.
  - When the action returns `quote: 160`, the button shows 160, the message is announced (`role="alert"`), and pressing again submits 160. Choosing another count goes back to that count's own price.
  - With an existing quiz, the page shows one "Regenerate quiz" button. It opens the dialog with "This replaces your 10 questions and deletes 3 past scores." With no scores: "This replaces your 10 questions." One item uses the singular. Cancel submits nothing.
  - With an existing deck: "This replaces your 8 cards and their review progress."
  - Collection: the first press asks for prices and opens the dialog; a failed price check shows a message and no generate button. The replace warning shows only if a quiz exists.
  - "Regenerate everything" shows `up to N credits` for the sum of its parts.
- [ ] **Step 2: Run** `npx vitest run test/study-set-picker.test.tsx`. Expected: FAIL.
- [ ] **Step 3: Implement.** The document page works out the prices on the server with `storedSourceSize` and passes them down. Touch targets at least 44 px high. The row wraps at 320 px with no sideways scroll. Follow the focus handling in `fill-details-with-ai.tsx`.
- [ ] **Step 4: Run** again, plus the document, library and quiz tests. Expected: PASS.
- [ ] **Step 5: Commit** `feat(study): choose 10, 20 or 30`.

### Task 6: Verify and open the PR

- [ ] **Step 1:** Full test suite, type check, lint and production build. Expected: all pass.
- [ ] **Step 2:** Update the docs that describe flashcard or quiz generation, if any.
- [ ] **Step 3:** Use superpowers:requesting-code-review on the whole branch, with the Review Focus list. Fix what it finds, tests first.
- [ ] **Step 4:** Open the PR. Do not merge. Leave the dev server on port 3000 running the branch.
