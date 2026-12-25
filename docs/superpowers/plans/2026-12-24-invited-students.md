# Invited Students Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Only emails that the owner has invited can use Thales, and the owner manages the list in Settings.

**Architecture:** One server module, `src/server/auth/access.ts`, answers "may this email use Thales?". The Google callback asks it before creating an account. The session helpers and the API guard ask it on every request, so a removal takes effect at once. The owner edits the list through two owner-only actions.

**Tech Stack:** Next.js 16, Prisma, Supabase Auth (Google), Vitest.

**Spec:** `docs/superpowers/specs/2026-12-24-invited-students-design.md`

## Global Constraints

- `INVITE_ONLY`: unset means on in production and off otherwise. `false` (any case, trimmed) means off. Anything else means on.
- `OWNER_EMAIL`: private, server only, never sent to the browser or written in code, tests or docs. If it's missing while the switch is on, only invited emails get in, and the server logs one error.
- Emails are compared trimmed and in lower case.
- Refusing must never delete a student's Thales data.
- Never print or edit `.env`. Add both names to the setup docs with made-up values. No new packages. No AI calls.
- Ask kian before applying the migration.
- Copy, exact:
  - `Thales is invite-only for now. Ask the person who shared it with you for an invite.`
  - Sign-in page while on: `Thales is invite-only for now. Sign in with the Google account that was invited.`
  - Section title `Invited students`, counts `8 invited · 5 joined`, field `Emails, one per line`, button `Invite`, states `Joined` and `Not yet`
  - `They'll lose access straight away. Their work is kept, and inviting them again brings it back.`
  - `Invite-only is off, so anyone can sign in.`
  - `You can invite up to 100 students.`

## Review Focus

1. A student is removed while signed in, and then opens a page, sends a chat message and presses Generate: all refused, no redirect loop between the sign-in page and Home, no credits used. (Task 2)
2. Someone gets a Supabase session without the callback, or changes their Supabase email to an invited one or the owner's: refused. (Task 2)
3. A student calls the invite actions or opens the section's link directly: refused, and the list never reaches their browser. (Task 3)
4. A removed tester signs in with Google again: refused, with their account, documents and sign-in record still there. (Task 2)
5. A pasted list has spaces, commas, capitals, repeats, a name in front of the email, or one bad line: the good ones are added and the bad ones are named. (Task 3)

---

### Task 1: The rule

**Files:**
- Create: a migration `add_invited_email`, `src/server/auth/access.ts`
- Modify: `prisma/schema.prisma`, `src/lib/config/env.ts`, the setup docs
- Test: create `test/invite-access.test.ts`

**Interfaces (produces):**
```prisma
model InvitedEmail {
  email     String   @id
  createdAt DateTime @default(now())
}
```
```ts
export function isInviteOnly(): boolean;
export function isOwnerEmail(email: string | null | undefined): boolean;
export async function mayUseThales(email: string): Promise<boolean>; // true when the switch is off
```

- [ ] **Step 1: Failing tests:** every `INVITE_ONLY` case above, in production and development; the owner is allowed with an empty list; an invited email in another case is allowed; any other email isn't; no `OWNER_EMAIL` means nobody is the owner, an empty email included; if the database can't be read, the answer is an error, never "allowed"; the new table has row level security on.
- [ ] **Step 2: Run** `npx vitest run test/invite-access.test.ts test/row-level-security.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.** Read both settings in `env.ts`. An unusual `INVITE_ONLY` value must not stop the app from starting.
- [ ] **Step 4: Run** again. Expected: PASS. Show kian the SQL and ask before applying it.
- [ ] **Step 5: Commit** `feat(auth): invited emails and the invite-only switch`.

### Task 2: Every way in

**Files:**
- Modify: `app/api/auth/callback/route.ts`, `src/server/auth/session.ts`, `src/server/guards/require-api-user.ts`, `src/features/auth/actions/auth.ts`, `src/features/auth/domain/notices.ts`, `src/features/auth/ui/auth-form-shell.tsx`, the login, signup and onboarding pages
- Test: create `test/invite-only-sign-in.test.ts`; modify `test/auth-google-redirect.test.ts`, `test/auth-actions.test.ts`

**Interfaces:** `getCurrentUserState()` also returns `refused: boolean`. When it's true, `appUser` is null.

- [ ] **Step 1: Failing tests, with the switch on**
  - Callback, invited: the account is made as today.
  - Callback, not invited: no `User` row, signed out, `/login?notice=invite-only`, in both the normal and the popup flow. The Supabase record is deleted with the admin client only when no `User` row has that auth id or that email. If the deletion fails, the student is still refused and it's logged.
  - Callback: needs a Google identity whose email is the account's email. Otherwise refused, with nothing deleted.
  - `requireAppUser`, `requireOnboardedAppUser`, `getOptionalOnboardedAppUser`, `resolveAppShellViewer` and the onboarding page send a refused student to `/login?notice=invite-only`. `getOptionalOnboardedAppUser` still gives null to a visitor who isn't signed in.
  - A removed student who follows a link from an open page to Library, Study, Quizzes, Flashcards, Research or Study Partner gets the message each time, without a loop.
  - The login page shows itself to a refused student and doesn't redirect them.
  - `requireApiUser`: 403 with the message for `json`, the login page for `redirect`.
  - A refused student's chat message and generation reach no AI provider and change no usage row.
  - `signInAction` and `signUpAction` refuse with the message before calling Supabase. The login page has no email form and no "Create an account". `/signup` goes to `/login` and keeps `next`.
- [ ] **Step 2: Failing tests, with the switch off:** all existing sign-in tests pass unchanged, and `InvitedEmail` is never read.
- [ ] **Step 3: Run** both files. Expected: FAIL.
- [ ] **Step 4: Implement.** Check the list in `getCurrentUserState` and `requireApiUser` only, once per request, so no page or action needs its own check. Search for any other caller of `getAppUserByAuthId`, `getUser` or `getOptionalUser` and report how each one is covered.
- [ ] **Step 5: Run** again, plus `test/another-student-refused.test.ts`. Expected: PASS.
- [ ] **Step 6: Commit** `feat(auth): let in only invited students`.

### Task 3: The owner's list

**Files:**
- Create: `src/features/settings/domain/invites.ts`, `src/features/settings/server/invites.ts`, `src/features/settings/actions/invites.ts`, `src/features/settings/ui/sections/invites.tsx`
- Modify: `settings-content.tsx`, `settings-sections.ts`, `settings-shell.tsx`
- Test: create `test/invited-students.test.tsx`; modify `test/another-student-refused.test.ts` if it asks for the new actions

**Interfaces (produces):**
```ts
export const MAX_INVITES = 100;
export function parseInviteEmails(text: string): { emails: string[]; invalid: string[] };
export async function listInvites(): Promise<Array<{ email: string; joined: boolean }>>; // newest first
export async function inviteStudentsAction(text: string): Promise<{ added: number; alreadyInvited: number; invalid: string[]; message?: string }>;
export async function removeInviteAction(email: string): Promise<{ message?: string }>;
```

- [ ] **Step 1: Failing tests**
  - `parseInviteEmails` splits on new lines, commas, semicolons and spaces, reads `Ana Cruz <ana@school.edu>` as one email, lowers the case, drops repeats, and returns what it couldn't read.
  - Both actions and `listInvites` refuse anyone but the owner, on the server, and change nothing.
  - Adding: new ones are saved, known ones are counted, bad ones are named and stay in the box. If the total would pass 100, nothing is added and the limit message shows. The owner's own email is ignored.
  - Removing asks first with the exact text, then removes only the invite. The `User` row and documents stay.
  - Settings: the owner sees the section and its nav item. A student sees neither, `?section=invites` opens Settings as usual, and no invited email is in the page they receive.
  - With the switch off, the section shows `Invite-only is off, so anyone can sign in.` and still works.
  - At 390 px wide, a long email wraps, and Remove stays reachable with an accessible name that includes the email.
- [ ] **Step 2: Run** `npx vitest run test/invited-students.test.tsx`. Expected: FAIL.
- [ ] **Step 3: Implement** with the existing settings rows, dialog and toast.
- [ ] **Step 4: Run** again, plus `test/settings-page.test.tsx`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(settings): invited students list`.

### Task 4: Verify and open the PR

- [ ] **Step 1:** Full test suite, type check, lint and production build. Expected: all pass. A production build on this computer is invite-only by default, so set `INVITE_ONLY=false` for that run only where a check needs it, on the command line and not in `.env`.
- [ ] **Step 2:** With the migration applied, start a second copy of the app on another port with `INVITE_ONLY=true` and a made-up `OWNER_EMAIL`, both on the command line. Check the sign-in page, a refused throwaway account, inviting it, and removing it while it's signed in. Real Google sign-in is kian's to try. Delete the throwaway accounts and invites.
- [ ] **Step 3:** Use superpowers:requesting-code-review on the whole branch, with the Review Focus list. Fix what it finds, tests first.
- [ ] **Step 4:** Open the PR. Don't merge.
