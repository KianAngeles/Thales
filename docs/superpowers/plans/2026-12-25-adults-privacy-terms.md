# 18+ Step, Privacy Page and Terms Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Nobody uses Thales before confirming they're 18 or older and agreeing to the current terms and privacy page, and every sentence on those pages is true.

**Architecture:** One function says whether an account may use the app: set up, and agreed to the current version. Every guard uses it in place of `onboardingCompleted`. The two pages are public and show the approved text word for word. The export, a student's own PDF files and account deletion use a lighter guard, so they work without agreeing.

**Tech Stack:** Next.js 16, Prisma, Supabase, Vitest.

**Spec:** `docs/superpowers/specs/2026-12-25-adults-privacy-terms-design.md`, `docs/legal/privacy.md`, `docs/legal/terms.md`

## Global Constraints

- The pages show the approved text exactly. If a sentence isn't true in the code, don't change the words or the code: stop and report the sentence.
- `AGREEMENT_VERSION = "2026-12-25"`, in one place. A different saved version means agreeing again.
- The boxes are checked on the server. None is ticked in advance.
- Never save an age, a birthday or which box was missed.
- Copy, exact: the words in the spec's box, and `Tick all three boxes to continue.`
- Amber only for warnings. Everything works at 360 px and by keyboard.
- Ask kian before applying the migration. No new packages. No live AI calls. Don't edit `.env`.

## Review Focus

1. An existing student with an open tab, or a deep link, before agreeing: no page, server action, API route or running chat gets through, no file but their own PDFs opens, and after agreeing they land where they were going. (Task 2)
2. Someone who won't agree: they can download their data, open their own PDFs and delete the account, and the deletion leaves nothing the pages say is gone. (Tasks 2, 3)
3. A visitor who isn't signed in can still browse and read both pages, and a refused or removed student can read them too. (Tasks 1, 2)
4. The version changes later: everyone is asked again once, with no loop between `/onboarding`, `/login` and the page they wanted. (Task 2)

---

### Task 1: The two pages and their links

**Files:**
- Create: `app/(legal)/layout.tsx`, `app/(legal)/privacy/page.tsx`, `app/(legal)/terms/page.tsx`, `src/features/legal/*`
- Modify: `src/features/landing/ui/landing-footer.tsx`, `landing-page.tsx`, `src/features/auth/ui/auth-form-shell.tsx`, `src/features/settings/ui/sections/data-privacy.tsx`
- Test: create `test/legal-pages.test.tsx`

- [ ] **Step 1: Failing tests**
  - Each page shows every heading, paragraph, list item and table cell of its file in `docs/legal`, in order, and nothing else but the site header and footer. Change either side alone and it fails.
  - Both open signed out, signed in, before agreeing, and for a refused student. No redirect.
  - One h1, headings in order, real tables that scroll inside themselves on a phone, a page title, and links that work.
  - The footer has a group `The fine print` with Privacy and Terms. Sign-in and sign-up say `Read the Privacy page and the Terms.` with both links. Settings links to both.
  - Settings' text: `Other students can't see your documents. The AI services receive what they need to answer, and Google may read it.` followed by today's sentences about flagged replies and deleting.
  - Home page answer: `Other students can't. Kian, who runs Thales, can open the database, but only does it to fix problems. The free AI services receive the text they need to answer, and people at Google may read it, so don't upload anything confidential.`
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.** Prefer rendering the files' text over typing it again, if it also works in a production build on Vercel. Always readable on a dark or light setting, and in print.
- [ ] **Step 4: Run** again. Expected: PASS.
- [ ] **Step 5: Commit** `feat(legal): privacy page and terms`.

### Task 2: The step, everywhere

**Files:**
- Create: a migration `add_user_agreement`, `src/features/legal/domain/agreement.ts`
- Modify: `prisma/schema.prisma`, `src/server/auth/{session,users,redirects}.ts`, `src/server/guards/require-api-user.ts`, `app/(auth)/onboarding/page.tsx`, `src/features/auth/actions/{onboarding,auth}.ts`, `app/api/auth/callback/route.ts`, the sign-in and sign-up pages, `app/api/export/route.ts`, `src/features/settings/actions/data-privacy.ts`
- Test: create `test/agreement-gate.test.ts`, `test/agreement-step.test.tsx`

**Interfaces (produces):**
```prisma
// User
agreedVersion String?
agreedAt      DateTime?
```
```ts
export const AGREEMENT_VERSION = "2026-12-25";
export function mayUseApp(user: { onboardingCompleted: boolean; agreedVersion: string | null }): boolean;
```

- [ ] **Step 1: Failing tests**
  - `mayUseApp` is the only place that reads the version. A test lists every reader of `onboardingCompleted` and fails for one that decides access by itself.
  - Signed in without agreeing: the app's pages go to `/onboarding?next=…`; server actions and API routes run nothing and answer as they do today for an account that isn't set up; no chat, upload, file or AI request starts.
  - Export, opening their own PDFs and account deletion work without agreeing, still only for their owner and only for people allowed in.
  - The step lists the student's own PDFs by title under `Download my data`, only when there are some, and stays usable on a phone with many. Nothing else opens before agreeing.
  - The form sends the version it showed. If another version is current by then, nothing is saved and the step shows again.
  - The action needs all three boxes. Missing, wrong or repeated values save nothing and show the message by the boxes, for screen readers too. What was ticked stays ticked.
  - Agreeing saves version and date once, and goes to `next` or the start page. A second press changes nothing.
  - Google, email and existing accounts all meet the step. No loops with an old version, a missing one, or `/onboarding` opened directly after agreeing.
  - The deletion dialog on this page is the one from Settings.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.** Show kian the SQL and ask before applying it. Keep the greeting and "Signed in as". The three "What you can do" lines may go if the page gets long on a phone.
- [ ] **Step 4: Run** again, plus every sign-in, invite and guard test. Expected: PASS.
- [ ] **Step 5: Commit** `feat(auth): agree before using Thales`.

### Task 3: Make the words true

**Files:**
- Modify: `src/lib/ai/gemini/chat.ts`, `src/lib/ai/prompt/student-name.ts` (delete), `src/features/study-partner/server/{chain,draft-prompt}.ts`, both message routes and the price code that passes the name, `src/features/settings/actions/data-privacy.ts`, `src/features/settings/ui/data-privacy-rows.tsx`, the upload, notes and paper forms
- Test: create `test/ai-gets-no-name.test.ts`; modify the deletion and chat tests

- [ ] **Step 1: Failing tests**
  - With a saved name and email, no request to Gemini, Groq or OpenRouter, from any feature, holds either one. Shown prices still match what is sent.
  - Deleting an account removes its email from the invite list in the same transaction, in any letter case. If the deletion fails, the invite stays. The owner's own account still works.
  - The dialog adds: `You'll need a new invite to come back.`, only while Thales is invite-only.
  - The line `Don't add private details about other people, such as names from interviews.` is by the PDF, notes and paper upload boxes, and is part of their description for screen readers.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** again. Expected: PASS.
- [ ] **Step 5: Commit** `fix(privacy): keep names from the AI and clear the invite`.

### Task 4: Encrypt the database connection

**Files:**
- Modify: `src/lib/db/pool.ts`, the scripts that open their own connection, `src/server/guards` or startup checks only if needed
- Create: `certs/supabase-ca.crt`, the public certificate kian downloads from Supabase
- Test: modify `test/database-pool.test.ts`

- [ ] **Step 1: Failing tests**
  - Every connection to a server that isn't this computer is encrypted and checks the server's certificate and name against Supabase's certificate. An `sslmode` in the address can't weaken it.
  - A wrong certificate, a wrong name or no encryption is refused, with a clear message in the log and no address or password in it.
  - A local database for tests still works.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.** The certificate must be found in a production build on Vercel. If checking the certificate can't work with the pooler, stop and say so. Never fall back to an unchecked or unencrypted connection.
- [ ] **Step 4: Run** again, then prove it on the development database by asking it whether the connection is encrypted. Compare how long a page takes before and after.
- [ ] **Step 5: Commit** `fix(security): encrypt and check the database connection`.

### Task 5: Check every sentence, verify, open the PR

- [ ] **Step 1:** Make a table of every factual sentence on both pages: true, false, or can't be checked in the code (such as what Google does), with the file that proves it. Include: what sign-in keeps from Google, what each paper service receives, what the logs hold, cookies and browser storage, small-window chats, what stays after deletion, and tracking.
- [ ] **Step 2:** Full test suite, type check, lint and production build. Expected: all pass.
- [ ] **Step 3:** In a real browser with throwaway accounts, at 1440, 390 and 360 px: both pages, the footer, the step as a new and as an existing student, agreeing from a deep link, downloading and deleting without agreeing. Delete the accounts after.
- [ ] **Step 4:** Use superpowers:requesting-code-review on the whole branch, with the Review Focus list. Fix what it finds, tests first.
- [ ] **Step 5:** Open the PR. Don't merge.
