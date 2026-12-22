# Study Set Size Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Students choose 10, 20 (recommended) or 30 flashcards or quiz questions, and see the most it can cost before they click.

**Architecture:** One domain module holds the allowed counts. `estimates.ts` prices a set from the source's size and the count, so the page and the server get the same number. The generation pipeline takes a target count for every provider. One shared picker component is used on the document page and in a dialog for replacing a set and for collections.

**Tech Stack:** Next.js 16 server actions, Prisma, Vitest, Tailwind v4.

**Spec:** `docs/superpowers/specs/2026-12-23-study-set-size-design.md`

## Global Constraints

- Counts from the buttons: exactly 10, 20 or 30; 20 is the default. Chat: 4 to 30; no number means up to 10.
- No database migration, no new dependency. Never print or edit `.env`; never print a key.
- Live AI calls only in Task 1: at most 6 Gemini, 6 Groq and 4 OpenRouter requests, through a throwaway script, no Thales credits and no student documents. Tests never call the network.
- The charge never exceeds the price shown. A generation that saves nothing charges 0.
- Copy, exact:
  - `How many cards?` / `How many questions?`; options `10`, `20 · Recommended`, `30`
  - `Generate flashcards · up to N credits` / `Generate quiz · up to N credits` / `Generate collection quiz · up to N credits`
  - `Replace flashcards · up to N credits` / `Replace quiz · up to N credits`
  - `Made 14 of the 20 you asked for. Shorter documents give fewer.`
  - `The price changed. Check it and try again.`
  - `Choose 10, 20 or 30.`

## Review Focus

1. The student asks for 30 on a one-paragraph note: a smaller set with no repeats and the "Made X of the Y" line, not an error and not padding. (Tasks 3 and 4)
2. The model returns more than asked, or the same question twice: extras and repeats are dropped before saving. (Task 3)
3. The first provider fails after spending tokens and the second succeeds: the charge still stays within the price shown. (Task 4)
4. A page left open while the document's text or file changed: nothing runs at the old price if the new one is higher. (Task 4)
5. Replacing a quiz that has scores fails half-way: the old quiz and its scores are still there, and the charge is 0. (Task 4)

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

// estimates.ts
export type StudySourceSize = { promptChars: number; hasPdf: boolean; documentCount: number };
export function studySourceSize(documents: Array<AiDocumentContext | null | undefined>): StudySourceSize;
export function storedSourceSize(record: { title: string; content: string; summary: string | null; extractedText: string | null; fileSizeBytes: number | null; hasPdf: boolean }): StudySourceSize;
export function studySetOutputTokens(kind: StudySetKind, count: number): number; // count * OUTPUT_TOKENS_PER_ITEM[kind]
export function estimateStudySet(input: { size: StudySourceSize; kind: StudySetKind; count: number }): UsageEstimate;
export function studySetPrices(size: StudySourceSize, kind: StudySetKind): StudySetPrices;
```

- [ ] **Step 1: Failing tests**
  - `parseStudySetCount`: "10", 20 and "30" parse; "15", "", "20.5", null, "1e1" and ["20"] give null.
  - Prices rise with the count: `prices[10] < prices[20] < prices[30]`, for both kinds.
  - A quiz costs more than flashcards at the same count and source.
  - The page's price equals the server's: for a PDF of 450,000 bytes, a 40,000-character extraction, notes and a summary, `storedSourceSize(record)` and `studySourceSize([context])` give the same `promptChars`, and `estimateStudySet` the same credits. Repeat for a notes-only document.
  - The output part of the estimate is exactly `studySetOutputTokens(kind, count)`.
- [ ] **Step 2: Run** `npx vitest run test/study-set-size.test.ts test/usage-study-set-estimate.test.ts`. Expected: FAIL, modules missing.
- [ ] **Step 3: Implement.** Reuse `groundingChars` and `estimatePdfPages`, so a PDF is priced as today. Pass `estimatedOutputTokens` to `estimateUsage` with a `maxOutputTokens` that doesn't clamp it. Leave `estimateGeneration` as it is for research and summaries.
- [ ] **Step 4: Run** again, plus `test/usage-grounding-estimate.test.ts`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(study): set sizes and their prices`.

### Task 3: Every provider makes the size asked for

**Files:**
- Modify: `src/lib/ai/pipelines/document-generation.ts`, `src/lib/ai/gemini/flashcards.ts`, `src/lib/ai/gemini/quiz.ts`, `src/features/study-partner/domain/quiz-intent.ts`
- Test: create `test/study-set-generation.test.ts`; modify `test/ai-document-grounding-fit.test.ts` only if a signature change needs it

**Interfaces:**
- `generateFlashcardsWithFallback(document, count: number, preferredProvider?)`
- `generateQuizWithFallback(document, preferences?, preferredProvider?)`, with the size in `preferences.questionCount`
- `quiz-intent.ts`: `MAX_QUIZ_QUESTIONS` becomes 30; new `DEFAULT_CHAT_QUIZ_QUESTIONS = 10`
- `cleanStudyItems<T extends { prompt: string }>(items: T[], count: number): T[]`, exported from the pipeline: drops a repeated prompt (compared without case, punctuation or extra spaces), then keeps the first `count`

- [ ] **Step 1: Failing tests** (providers mocked as in `ai-document-grounding-fit.test.ts`; `fetch` stubbed for Gemini)
  - Asked for 30: the schema sent has `minItems: 4, maxItems: 30`, for Gemini and the fallbacks, cards and questions.
  - `max_tokens` for the fallbacks is `Math.max(4096, Math.ceil(studySetOutputTokens(kind, count) * 1.5))`.
  - The Gemini body has the thinking setting chosen in Task 1.
  - The prompt has this rule, with the right noun and number: `- Create 30 questions. If the material does not support that many good, different ones, create as many as it does, down to 4. Never repeat a question or pad with trivia.`
  - 32 returned with 2 repeats, asked for 30: 30 saved in order. 14 returned, asked for 20: 14 saved, no error. 3 usable: error, as today.
  - No `questionCount`: up to 10, as today.
  - `detectQuizIntent("quiz me with 25 questions")` gives 25; "make a quiz with thirty questions" gives 30; "quiz me with 50 questions" gives 30; "give me a quiz with twenty-five questions" gives 25.
- [ ] **Step 2: Run** `npx vitest run test/study-set-generation.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.** The minimum for cards becomes 4, matching the usable minimum already enforced. Raise the request timeout to 90 seconds for these calls only.
- [ ] **Step 4: Run** it with `test/ai-document-grounding-fit.test.ts` and the study partner tests. Expected: PASS.
- [ ] **Step 5: Commit** `feat(study): generate the number asked for`.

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
- Build the source, then price it. If the new price is higher than `quotedCredits`, return `{ message: "The price changed. Check it and try again.", quote }` and run nothing.
- Otherwise run with `capChargeAtHold: true` and `waiveOnFailure: true`. The hold is the server's new price, never the posted number, so a changed form can't raise it.
- After success, redirect as today, adding `&asked=<count>` when fewer were saved. The page shows the "Made X of the Y" line only when `asked` is 10, 20 or 30 and larger than the saved count; X comes from the database.
- Collection quizzes redirect to `/quizzes?set=...`: show the same line there.
- "Regenerate everything" uses each set's current size, between 4 and 30, and each step is capped and waived the same way.
- Chat: the hold for a quiz turn uses `studySetOutputTokens("quiz", questionCount ?? 10)`. When fewer than asked were made, the reply adds `You asked for 25, but this document only gave 14 good ones.`

- [ ] **Step 1: Failing tests:** one per rule above, plus:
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
