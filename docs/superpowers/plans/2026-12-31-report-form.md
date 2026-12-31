# Report Form Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Signed-in students report a problem from a form inside Thales; it is saved and emailed to kian.

**Architecture:** A server action validates, rate-limits and saves the report, then sends the email after the response with Cloudflare's REST API. The existing `ReportProblemLink` opens the form when someone is signed in, and shows the address with a copy button otherwise.

**Tech Stack:** Next.js 16, Prisma, `fetch` to `https://api.cloudflare.com/client/v4/accounts/{account_id}/email/sending/send`, Vitest.

**Spec:** `docs/superpowers/specs/2026-12-31-report-form-design.md`, `docs/legal/privacy.md`

## Global Constraints

- The privacy page text is approved word for word. If a sentence on it isn't true in the code, stop and show me.
- `AGREEMENT_VERSION = "2026-12-31"`. Terms unchanged.
- Settings, never printed or logged: `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_EMAIL_TOKEN`, `REPORT_FROM_EMAIL`, `REPORT_TO_EMAIL`. All four, or no email at all.
- The REST body: `from`, `to`, `subject`, `text` and `reply_to`. Plain text only, with the student's words as text, never HTML.
- Never in the email or the log: a query string, a hash, a document title or chat text other than the student's own report.
- Copy, exact: as in the spec.
- Ask kian before applying the migration. No new packages. No AI calls. Don't edit `.env`. Send no real email unless kian says so.

## Review Focus

1. A report with line breaks, emoji, quotes or something that looks like a header (`Bcc: x@y.z`) arrives as plain text and can't add a recipient. (Task 1)
2. Cloudflare slow, down, refusing the token or answering 429: the student's form answers at once, the report is saved, and the reason is logged without the token. (Task 1)
3. Pressing Send twice, or six times in an hour from two tabs, saves at most one per press and at most 5 an hour. (Task 1)
4. A refused or removed student, or one who hasn't agreed, can't send; a signed-out visitor sees the address, not a form that fails. (Task 2)

---

### Task 1: Saving and sending

**Files:**
- Create: a migration `add_problem_reports`, `src/features/support/server/{reports,send-report-email}.ts`, `src/features/support/actions/report.ts`
- Modify: `prisma/schema.prisma`, `src/lib/config/env.ts`, `src/server/guards/rate-limit.ts`, `src/features/legal/domain/agreement.ts`, `docs/legal/privacy.md` is already updated
- Test: create `test/problem-reports.test.ts`

**Interfaces (produces):**
```prisma
model ProblemReport {
  id        String   @id @default(cuid())
  userId    String
  user      User     @relation(fields: [userId], references: [id], onDelete: Cascade)
  text      String
  path      String
  reference String?
  messageId String?
  createdAt DateTime @default(now())
  @@index([createdAt])
}
// Row level security on, no access for anon or authenticated, as the other tables.
```
```ts
export function sendReportAction(input: { text: string; path: string; reference?: string; messageId?: string }): Promise<{ ok: true } | { ok: false; message: string }>;
```

**Decided after reading the code (Task 1):**
- **6 months must be true even if nobody reports again.** Deleting reports older than 180 days runs at most once an hour per server, after a signed-in student loads the app (`app/(app)/layout.tsx`, with `after()`) and after a report is sent. It deletes all of them, logs a failure and never throws.
- **Export everything** includes the student's own reports (`problemReports`: text, path, reference, messageId, createdAt), because the privacy page calls it the way to get a copy.
- **A 200 from Cloudflare isn't delivery.** An address in `result.permanent_bounces`, or `success: false`, is logged as a failure. Log only the status and Cloudflare's numeric error codes, never its message, an address, the token, the account id or the student's words.
- The subject is one line: line breaks and control characters become spaces, and the 60 characters never cut an emoji in half.
- What the browser sends isn't trusted: every field is checked to be a string, the path is one line starting with "/", and the reference and reply id are one line of at most 100 characters.
- The limit uses the app's own hourly limiter, so the hour is the clock hour. A report that is too short or too long doesn't count towards it.
- The four settings are documented in `README.md`.

- [ ] **Step 1: Failing tests:** length limits and trimming; the path cut at `?` and `#` and capped at 500 characters; 5 an hour per student; refused before saving when signed out, not agreed or refused; saved, then one email request with the exact fields; every Review Focus 1 and 2 case; no email without all four settings; reports older than 180 days deleted now and then, and with the account.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.** Send the email with `after()`, with a 10-second timeout and no retry.
- [ ] **Step 4: Run** again. Expected: PASS.
- [ ] **Step 5: Commit** `feat(support): save and email problem reports`.

### Task 2: The form, the signed-out address and kian's list

**Files:**
- Modify: `src/features/support/ui/report-problem-link.tsx` and every place that uses it, `src/features/settings/ui/sections/data-privacy.tsx` (or a new owner section beside invites)
- Create: `src/features/support/ui/report-dialog.tsx`, `src/features/support/ui/copy-address.tsx`
- Test: create `test/report-form.test.tsx`; modify the tests of the places

**Decided after reading the code (Task 2):**
- The form lives once in the app shell, for a signed-in student, through a small context. A link inside it opens the form; a link outside it (home page, Privacy, Terms, the two error pages outside the shell) shows the address. Those pages don't check who is signed in, so they show the address to everyone.
- The form is drawn outside the account menu, which closes when its item is used. Closing the form returns the focus to the button that opened it, or to the account menu's button.
- The page path is read when the form opens. A failed or lost send keeps the words in the box.
- The address keeps the email link's filled-in page, time and reference.
- The list hides anything past 180 days, and sits in its own owner section after "Invited students".
- The footer change is made in `docs/brand/home-page/prototype.html` too.
- The form posts to `POST /api/reports`, not to the server action `sendReportAction` named above, which is gone. Next runs a page's server actions one at a time, so a report would wait for a running AI job, up to 4 minutes, with the form locked. The request gives up after 15 seconds. A click outside the form doesn't close it while it has unsent words; Escape and Cancel do, and discard them.

- [ ] **Step 1: Failing tests:** signed in, each link opens the form with the right reference or reply id; the form's messages, focus and screen-reader announcements; signed out, the address and `Copy address`, with `Copied` after; the global error page still works with no app around it; only the owner sees the list, newest first, at most 50, and Delete removes one after a confirmation.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.** The form is the app's own dialog. The list uses `isOwnerSignedIn`.
- [ ] **Step 4: Run** again. Expected: PASS.
- [ ] **Step 5: Commit** `feat(support): a report form in Thales`.

### Task 3: Verify and open the PR

- [ ] **Step 1:** Full test suite, type check, lint and production build. Expected: all pass.
- [ ] **Step 2:** In a real browser at 1440 and 360 px with a throwaway account and the email settings unset: send a report from four places, see it in the owner list, delete it. Delete the account after.
- [ ] **Step 3:** Use superpowers:requesting-code-review on the whole branch, with the Review Focus list. Fix what it finds, tests first.
- [ ] **Step 4:** Open the PR. Don't merge.
