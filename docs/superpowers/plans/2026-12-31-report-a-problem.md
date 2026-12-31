# Report a Problem Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A "Report a problem" email link wherever a student may need it, with the page and time filled in.

**Architecture:** One pure function builds the `mailto:` address; one small client component renders it with the page and time read in the browser. Every place uses that component.

**Tech Stack:** Next.js 16, React, Vitest.

**Spec:** `docs/superpowers/specs/2026-12-31-report-a-problem-design.md`

## Global Constraints

- The address comes from one constant, `CONTACT_ADDRESS = "thales@kianangeles.dev"`, used also by the account deletion message that has it today.
- Copy, exact: link `Report a problem`; small link under replies `Report`; subject `Problem in Thales`; the body as in the spec; the line `Opens your email app. You can also write to thales@kianangeles.dev.`
- Only the path, the time with its zone, and where given a reference or a message id go in the body. Never a query string, hash, name, email, title or chat text.
- Works by keyboard, has a visible focus ring, and fits at 360 px. Amber only for warnings.
- No database change, no new package, no AI calls. Don't edit `.env`.

## Review Focus

1. Paths with spaces, non-Latin letters, `&`, `?`, `#` or `%` give a valid email address, and nothing after `?` or `#` leaks into it. (Task 1)
2. The CSP or the browser doesn't block `mailto:` from a link, a menu item or an error page, including the global error page. (Task 2)
3. Signed out, on the home page, legal pages or an error page, the link still works and adds nothing about anyone. (Task 2)

---

### Task 1: The link

**Files:**
- Create: `src/features/support/domain/report-link.ts`, `src/features/support/ui/report-problem-link.tsx`
- Modify: `src/features/settings/actions/data-privacy.ts` (use the constant)
- Test: create `test/report-link.test.ts`

**Interfaces (produces):**
```ts
export const CONTACT_ADDRESS = "thales@kianangeles.dev";
export function reportLink(input: { path: string; time: Date; timeZone: string; reference?: string; messageId?: string }): string;
export function ReportProblemLink(props: { label?: "Report a problem" | "Report"; reference?: string; messageId?: string; showAddress?: boolean; role?: "menuitem"; className?: string }): JSX.Element;
```

- [ ] **Step 1: Failing tests:** the exact subject and body, line breaks encoded, a path cut at `?` and `#`, every character in Review Focus 1, a reference and a message id only when given, the time in a named zone and in UTC when the browser gives none.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.** The component reads the path and zone when clicked, not when drawn, so a page reached by client navigation reports where the student is.
- [ ] **Step 4: Run** again. Expected: PASS.
- [ ] **Step 5: Commit** `feat(support): a report-a-problem email link`.

### Task 2: Put it everywhere

**Files:**
- Modify: `src/ui/layout/user-profile-card.tsx`, `src/features/settings/ui/sections/data-privacy.tsx`, `src/ui/errors/error-recovery.tsx`, `app/global-error.tsx`, `src/features/study-partner/ui/study-partner-message-thread.tsx`, the small window's thread, `src/features/research/ui/research-chat.tsx` or `reply-flag.tsx`, `src/features/landing/ui/landing-footer.tsx`, `src/features/legal/ui/legal-links.tsx` or the legal layout
- Modify, for the reply's id: `app/api/study-partner/messages/route.ts`, `src/features/study-partner/ui/stream.ts`, `src/features/study-partner/ui/study-partner-workspace.tsx`
- Test: create `test/report-link-places.test.tsx`; modify the tests of those screens

**Changed 2026-12-31, approved by kian:**
- A Study Partner reply that has just arrived has only a temporary id. The route now sends the saved id as `messageId` in the `done` event, in the full page and the small window. "Report" shows only once that id has arrived.
- The id comes from the save, not from a read: `saveTurn` makes both message ids itself. Messages of one turn can share a `createdAt` and are then ordered by id, so the student's id must sort before the reply's.
- In the account menu the link is a menu item, reached with the arrow keys, looking like Settings above it.

- [ ] **Step 1: Failing tests:** each place shows the link with the right label; error pages pass their reference; replies pass their message id and show it only on finished replies; the footer and legal pages show it signed out; the CSP allows it.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.** Keep each place's look. Under replies it is as quiet as Copy.
- [ ] **Step 4: Run** again. Expected: PASS.
- [ ] **Step 5: Commit** `feat(support): report a problem from every place`.

### Task 3: Verify and open the PR

- [ ] **Step 1:** Full test suite, type check, lint and production build. Expected: all pass.
- [ ] **Step 2:** In a real browser at 1440 and 360 px, signed out and with a throwaway account: click each link and report the full address it opens, without sending anything. Delete the account after.
- [ ] **Step 3:** Use superpowers:requesting-code-review on the whole branch, with the Review Focus list. Fix what it finds, tests first.
- [ ] **Step 4:** Open the PR. Don't merge.
