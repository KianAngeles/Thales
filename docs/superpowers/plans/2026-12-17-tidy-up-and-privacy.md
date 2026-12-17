# Tidy-up and flag privacy text — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking. **Show each task's failing test output before writing its code.**

**Goal:** Tell students honestly that flagged replies are kept for review, and close the small leftovers from recent PRs that affect correctness.

**Architecture:** Independent small fixes, one task each, no schema change.

**Tech Stack:** Next.js 16, React, Prisma, Vitest + Testing Library.

**Spec:** this plan (no separate spec; items come from the PR notes of #196–#206 and `claude/thales-progress.md`).

## Global Constraints

- Copy (exact):
  - Data & privacy section description: `Your documents and everything made from them are private to this account. If you flag a chat reply, that reply, your question and your note are kept so Thales can learn from mistakes; they're deleted with the chat or your account. Deleting can't be undone.`
  - Under the flag form's `Flag` button: `Flagged replies are kept so Thales can learn from mistakes.`
- No credits spent, no model calls, no schema change. Branch `chore/tidy-up-dec-17` from up-to-date `main`. Don't deploy.

## Review Focus

1. Export after flagging a reply contains that flag; after "Clear chats" it doesn't (Task 1).
2. Europe PMC search says `cc by` but the article's own licence is CC BY-NC → no text saved (Task 2).
3. Reorder with a repeated id → refused, positions unchanged (Task 3).
4. Upload whose only DOI is in its references → no "same paper" merge offer (Task 4).
5. `[S2][S1]` after "Morgan (2021)" where S1 matches → no badge (Task 5).

---

### Task 1: Flag privacy text and export

**Files:** `src/features/settings/ui/sections/data-privacy.tsx`, `src/features/research/ui/reply-flag.tsx`, the export route/builder behind `/api/export`.
- Section description and flag-form note as in Global Constraints.
- Export JSON gains `chatReplyFlags`: the user's flags with `reason`, `note`, `question`, `replyText`, `createdAt` (no ids of other users, no provider internals beyond `model`).
- [ ] Failing tests: section text exact; note shown under the flag form; export includes the user's flag and excludes another user's; after the chat is deleted the export has none. Then implement, pass, commit `chore(privacy): say flagged replies are kept; include them in export`.

### Task 2: Europe PMC licence, stricter wins

**Files:** `src/features/research/server/scholar/europe-pmc.ts` and its caller.
- After fetching the text, the article's own licence (`jatsLicenseUrl`) must also pass `isReusableLicence`; if it's missing or not reusable, the text isn't saved and the PDF links are tried as today.
- [ ] Failing tests: search `cc by` + JATS CC BY-NC URL → not saved; both CC BY → saved; JATS licence missing → not saved. Implement, pass, commit `fix(research): europe pmc text needs both licences reusable`.

### Task 3: Reorder refuses duplicate ids

**Files:** `src/features/research/actions/sources.ts` (`reorderSourcesAction`).
- A list with a repeated id, or ids not exactly matching the project's sources, returns `{ message: "That order could not be saved. Reload and try again." }` and writes nothing.
- [ ] Failing tests: duplicate id refused, nothing written; missing id refused; valid order saved as today. Implement, pass, commit `fix(research): refuse malformed source orders`.

### Task 4: Upload merge offer uses the header DOI rule

**Files:** `src/features/research/server/scholar/upload-match.ts`.
- `findDiscoveredUploadMatch` reads the DOI with `readHeaderDoi` (single DOI before a References heading) instead of `readUploadedDoi`; normalise before comparing.
- [ ] Failing tests: DOI only in references → no offer; DOI on page 1 matching a discovered source → offer; `https://doi.org/10.1234/X` matches `10.1234/x`. Implement, pass, commit `fix(research): upload merge offer uses the header DOI rule`.

### Task 5: Author-year before chips

**Files:** the bare-citation rule (`domain/bare-citations.ts` and its matcher from #201).
- The author-year stays plain when **any** chip in the run directly following it (`[S2][S1]`, with spaces or non-breaking spaces between) matches its first author and year.
- [ ] Failing tests: `Morgan (2021) [S2][S1]` with S1 matching → plain; `Morgan (2021)\u00a0[S1]` matching → plain; no chip in the run matching → badge. Implement, pass, commit `fix(research): author-year matches any chip in the run`.

### Task 6: Small UI fixes

**Files:** `scripts/flags-report.mjs`, `src/features/research/ui/reply-flag.tsx`.
- `--days=7` works the same as `--days 7`; an invalid value prints `--days must be a whole number` and exits 1.
- Cancel on the Ask again quote while a reply is streaming returns focus to the Ask again button.
- [ ] Failing tests for both. Implement, pass, commit `fix: flags report days flag; focus after cancel`.

### Task 7: Ship

- [ ] `npm run typecheck && npm run lint && npm test && npm run build`; report the count (3,380 before).
- [ ] superpowers:requesting-code-review on the diff; fix or justify findings.
- [ ] Free browser check: Settings → Data & privacy shows the new description; the flag form shows its note (open it, don't submit). No paid calls.
- [ ] Open the PR, merge once CI passes, pull, keep the dev server on main. Report the test count.
