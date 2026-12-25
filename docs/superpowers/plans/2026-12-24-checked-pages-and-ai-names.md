# Checked Pages and AI Names Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every page shown was found by Thales or typed by the student, and every AI result in Research names its AI.

**Architecture:** One function decides a finding's page: the student's own, else `findingLocation`, else none. The card and its editor use it. The source pack carries no pages at all. A second small function strips bracketed pages from chat text when it is shown, so old answers are covered too. Five nullable columns remember who wrote a section's draft and brief, and whether a synthesis was a backup's. Question help keeps both facts in its own saved answer.

**Tech Stack:** Next.js 16, Prisma, Vitest.

**Spec:** `docs/superpowers/specs/2026-12-24-checked-pages-and-ai-names-design.md`

## Global Constraints

- Better no page than a wrong one. Never show an AI's `pageRef` as it is, and never send any page to an AI in the notes, not even a checked or typed one.
- Never change stored cards or stored chat text to remove a page. Everything is decided when it's read, and an unchecked page stays saved.
- A page the student typed is never removed, in cards, notes, drafts or their own messages.
- Copy, exact: `Written by Groq, a backup AI`, `Written by Gemini`, `Read by Groq`. A card never says "a backup AI".
- The migration's five columns are approved. Ask kian again if the SQL needs anything else. No new packages. No live AI calls.

## Review Focus

1. A student corrected a card by hand, and only some of its pages: theirs stay and the AI's go. If an old card can't show which is which, no page is lost that the student may have typed. (Task 1)
2. `(p < 0.05)`, `(pp. 12-15 of the appendix)`, `(p. 12, Table 3)`, `(Cruz, 2021, p. 4)`, code and formulas stay, and `(PDF p. 6)` goes: only a bracket that is purely a page is removed. (Task 2)
3. An answer still being written: no `(p. 1` flashes on screen, and no text after an unclosed bracket disappears. (Task 2)
4. The student later changes their chosen AI: old results keep the right "backup" wording. (Task 3)

---

### Task 1: Pages on cards and in the AI's notes

**Files:**
- Create: `src/features/research/domain/finding-page.ts`
- Modify: `src/features/research/domain/source-card.ts`, `src/features/research/ui/source-card.tsx`, `source-card-editor.tsx`, `src/features/research/server/source-pack.ts`
- Test: create `test/finding-page.test.ts`; modify the card and pack tests

**Interfaces (produces):** `findingPage(source, card, finding): string | null`

- [ ] **Step 1: Failing tests**
  - A located quote gives the same label as its chat citation. An unlocated one gives null, whatever `pageRef` says.
  - A page typed or changed in the editor is remembered as the student's and shown as typed. An untouched AI page isn't remembered.
  - A card edited by hand before this change: a page that can't be told apart is kept.
  - The card on screen uses it. `renderCard` in the pack writes no page of any kind, so none is in any prompt's notes: chat, synthesis, outline, draft, review, critique.
  - Saving the editor without touching a hidden AI page leaves that page saved.
  - The editor opens with the checked or typed page, not with the AI's.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.** Keep who wrote the page inside the card's own JSON, read through the safe reader, so no migration is needed.
- [ ] **Step 4: Run** again, plus prompt-size and pack tests: a card's notes may only get shorter, and the button's price still equals the charge. Expected: PASS.
- [ ] **Step 5: Commit** `fix(research): show only pages that were checked`.

### Task 2: Pages the AI writes in chat

**Files:**
- Create: `src/lib/ai/unchecked-pages.ts`
- Modify: `src/features/research/domain/chat-citations.ts`, `src/features/study-partner/ui/study-partner-markdown.tsx`, the Study Partner prompt rules, the copy and flag-report code of both chats
- Test: create `test/unchecked-pages.test.ts`

**Interfaces (produces):** `removeUncheckedPages(text: string, allowedPages: readonly string[]): string`

- [ ] **Step 1: Failing tests**
  - Removed with the space before it: `(p. 12)`, `(pp. 3-5)`, `(page 12)`, `(pages 3–5)`, `[p. 12]`, `(PDF p. 6)`. Everything in Review Focus 2 stays.
  - A page in the student's own question is allowed in that answer.
  - Chips and their pages, which the app adds, are untouched.
  - The same on screen, when streaming, when copying and in a flag report.
  - Study Partner's rules say `Never give page numbers. The app can't check them.` once, for every provider.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** again, plus both chats' tests. Expected: PASS.
- [ ] **Step 5: Commit** `fix(chat): remove page numbers nobody checked`.

### Task 3: Name the AI

**Files:**
- Create: a migration `add_section_ai_names`, `src/features/research/ui/written-by.tsx`
- Modify: `prisma/schema.prisma`, `src/features/research/server/{section-draft,sections,generate-section-draft,ai-source-details}.ts` as needed, `src/features/research/actions/outline.ts`, the synthesis, outline, draft, coach and card screens, the export's AI-use page
- Test: create `test/research-ai-names.test.tsx`

**Interfaces (produces):**
```prisma
// ResearchSection, all nullable
aiProvider    AiProvider?
aiWasBackup   Boolean?
briefProvider AiProvider?
briefWasBackup Boolean?

// ResearchArtifact, nullable
wasBackup     Boolean?
```

- [ ] **Step 1: Failing tests**
  - A draft and a brief save who wrote them, in the same write as the text, and clear it when the text is cleared.
  - A synthesis saves whether it was a backup's, in the same write. Question help saves the name and the backup fact in its saved answer (`coachOutput`), so they survive a reload.
  - A card shows `Read by Groq` from the provider it already saves, never "a backup AI".
  - "Backup" is decided when it's written, against the student's chosen AI then. Where it wasn't saved, only the name shows.
  - Nothing saved: no line, never a guess.
  - A brief or synthesis edited by hand says `Written by Groq, a backup AI. Edited by you.`
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.** kian approved the five columns on 2026-12-25; apply exactly that SQL to the development database.
- [ ] **Step 4: Run** again. Expected: PASS.
- [ ] **Step 5: Commit** `feat(research): say which AI wrote it`.

### Task 4: Verify and open the PR

- [ ] **Step 1:** Full test suite, type check, lint and production build. Expected: all pass.
- [ ] **Step 2:** Count, in kian's development database, reading only: findings that show a page today, how many keep one, and how many lose it. Report the numbers, not the titles.
- [ ] **Step 3:** Look at a card, a synthesis, an outline, a draft and both chats in a real browser, with made-up data and a throwaway account. Delete it after.
- [ ] **Step 4:** Use superpowers:requesting-code-review on the whole branch, with the Review Focus list. Fix what it finds, tests first.
- [ ] **Step 5:** Open the PR. Don't merge.
