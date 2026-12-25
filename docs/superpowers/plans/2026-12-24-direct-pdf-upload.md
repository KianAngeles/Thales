# Direct PDF Upload Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** PDFs up to 20 MB go from the browser straight to storage, so uploads work on a host that refuses requests over 4.5 MB.

**Architecture:** A `PendingUpload` row is the pass: it holds the owner, the storage path and the declared size. `startPdfUpload` writes it and returns a signed upload URL. `finishPdfUpload` finds it by id and owner, reads the file from storage, and runs the existing pipeline on its bytes. One browser helper sends the file with progress, and every upload form uses it.

**Tech Stack:** Next.js 16 server actions, Supabase Storage signed upload URLs, Prisma, Vitest.

**Spec:** `docs/superpowers/specs/2026-12-24-direct-pdf-upload-design.md`

## Changes made while building

These replace the task text below where they differ. The spec's "Changed while building" says why.

- **`PendingUpload.settledAt`** (Task 1): a used pass is settled, not deleted, and stays until the sweep. Settled passes count for neither the space nor the 10.
- **Placeholder** (Tasks 2 and 5): where the text says a file is removed and its row too, the file is replaced by a placeholder, then the pass is settled. A failed placeholder leaves the pass counting, at the file's real size.
- **Claim window** (Task 2): finish claims only passes under 2 h 45 min old; the sweep takes those over 3 h.
- **`withPdfUpload`** (Task 3) became `sendFormPdfs` and the `usePdfUpload` hook, because a send inside a React action holds back navigation.
- **Server callers** (Task 4) moved to `uploadId` in Task 2, with the function they used.
- **Closing** (Task 5): a failed or abandoned upload is closed straight away, by its owner, unless it is being finished or is finished.
- **Storage rules** (Task 5): the delete rule goes as well as the upload rule. Only reading stays.
- **Deletion** (Task 5): study data and account deletion put placeholders at every address that could still work. A second migration makes `PendingUpload.userId` optional with `ON DELETE SET NULL`, so an account's passes outlive it, without the file's name.
- **Storage path** (Task 5): `<auth user id>/documents/<random id>.pdf`, without the file's name.

## Global Constraints

- 20 MB per PDF (`maxPdfUploadBytes`). 100 MB per student (`100 * 1024 * 1024`). At most `MAX_SOURCE_UPLOAD_BATCH` (10) uploads in progress.
- A pass lasts 2 hours (Supabase's limit). Unfinished uploads are swept after 3 hours.
- No server action or API route accepts a PDF's bytes any more. No path, bucket or owner is ever read from the browser.
- Never print or edit `.env`. Never log a signed URL or token. No new packages. No AI calls.
- Ask kian before applying the migration, and before changing the storage rules in his Supabase project.
- Copy, exact:
  - `Uploading… 45%` and `Reading your PDF…`
  - `Your storage is full (100 MB). Delete a PDF you no longer need, then try again.`
  - `The upload was interrupted. Check your connection and try again.`
  - `You have too many uploads in progress. Wait for one to finish, then try again.`
  - `Only PDF files can be uploaded.` and `Keep the PDF under 20 MB.`
  - `Uploads aren't available right now. Please try again later.`

## Review Focus

1. A student sends another student's upload id to finish: refused, and the file and row are untouched. (Task 2)
2. The browser says 1 MB and sends 20 MB, or sends something that isn't a PDF: the real file is checked, refused and deleted. (Task 2)
3. Finish is sent twice at once, or the page reloads during it: one document, no duplicate, and the saved file isn't deleted. (Task 2)
4. The tab closes half-way, or the server stops during finish: the file is swept later, never while it can still be finished, and never a file a saved document uses. (Task 2)
5. A batch of 10 where the fourth fails: the others are added, and the failed one is named with its reason. (Task 4)

---

### Task 1: The pass

**Files:**
- Create: a migration `add_pending_upload`, `src/features/documents/domain/storage-space.ts`, `src/features/documents/server/pending-uploads.ts`, `src/features/documents/actions/pdf-upload.ts`
- Modify: `prisma/schema.prisma`, `src/lib/storage/pdf-rules.ts` (the two messages)
- Test: create `test/pending-uploads.test.ts`

**Interfaces (produces):**
```prisma
model PendingUpload {
  id           String   @id @default(cuid())
  userId       String
  user         User     @relation(fields: [userId], references: [id], onDelete: Cascade)
  storagePath  String   @unique
  fileName     String
  declaredSize Int
  claimedAt    DateTime?
  createdAt    DateTime @default(now())
  @@index([userId, createdAt])
  @@index([createdAt])
}
```
```ts
// domain/storage-space.ts
export const MAX_STUDENT_STORAGE_BYTES = 100 * 1024 * 1024;
export const STORAGE_FULL_MESSAGE: string;
// server/pending-uploads.ts
export async function usedStorageBytes(userId: string): Promise<{ saved: number; pending: number }>;
export async function sweepPendingUploads(olderThanMs?: number): Promise<number>; // default 3 hours
// actions/pdf-upload.ts
export async function startPdfUploadAction(input: { name: string; size: number }): Promise<{ uploadId: string; url: string } | { message: string }>;
```

- [ ] **Step 1: Check Supabase first** with a throwaway script on kian's project and a made-up PDF: a URL from the admin client's `createSignedUploadUrl` accepts a plain `PUT` of the file with no session and no key; a second `PUT` to the same URL is refused; the bucket refuses 21 MB and a non-PDF type. Remove the test file. Never print the URL. If a second `PUT` replaces the file, or `PUT` needs a key, stop and report.
- [ ] **Step 2: Failing tests**
  - A good request writes one row for this student, with a path from `buildDocumentStoragePath(authUserId, name)`, and returns its id and URL.
  - Refused with the exact message and no row: a `.docx`, a size of 0, a size over 20 MB, a size that isn't a whole number, a name over 255 characters, the upload rate limit, 10 in progress, and saved + pending + this file over 100 MB.
  - Exactly 100 MB in total is allowed.
  - A student already over 100 MB keeps everything and is only refused new uploads.
  - No service role key: `Uploads aren't available right now. Please try again later.`, and the real reason in the log.
  - Storage fails to make a URL: the row is removed.
  - The sweep removes rows older than 3 hours and their files, keeps newer ones, keeps a file that a `Document` row uses, and keeps the row when its file could not be removed, so the next sweep tries again.
- [ ] **Step 3: Run** `npx vitest run test/pending-uploads.test.ts`. Expected: FAIL.
- [ ] **Step 4: Implement.** The migration turns on row level security for the new table (`test/row-level-security.test.ts` checks it). Check the space and the count and write the row in one transaction that locks the student's row, so two requests at once can't both take the last space. Run the sweep in the background from `startPdfUploadAction`, at most once every 10 minutes per server, in batches, following `maybeSweepExpiredRateLimits`.
- [ ] **Step 5: Run** again, plus `test/row-level-security.test.ts`. Expected: PASS. Show kian the SQL and ask before applying it.
- [ ] **Step 6: Commit** `feat(uploads): one-time passes for PDF uploads`.

### Task 2: Finish from storage

**Files:**
- Modify: `src/features/documents/server/uploads.ts`, `src/features/documents/actions/uploads.ts`, `src/features/research/server/scholar/import-source.ts`
- Test: create `test/finish-pdf-upload.test.ts`; modify `test/pdf-upload-hardening.test.ts`

**Interfaces (produces):**
```ts
// Bytes the server already holds: open-access papers.
export async function storePdfBytes(input: { bytes: Uint8Array; fileName: string; title?: string; origin?: DocumentOrigin; collectionId?: string | null }): Promise<PdfUploadResult>;
// A file the browser put in storage.
export async function finishPdfUpload(input: { uploadId: string; title?: string; origin?: DocumentOrigin; collectionId?: string | null }): Promise<PdfUploadResult>;
```
`createPdfDocumentFromUpload(formData)` is removed. Both functions share one private step for signature, hash, reuse, extraction and the `Document` row.

- [ ] **Step 1: Failing tests**
  - Finish: the row is found by id and owner. Another student's id, an unknown id and an id already finished give `The upload was interrupted. Check your connection and try again.`, and storage isn't touched.
  - The claim is one conditional update (`claimedAt` null to now). Two finishes at once: one saves, the other gives that message.
  - The file is missing or can't be read from storage: that message, the row stays claimed for the sweep.
  - The real size is over 20 MB, or would put the student over 100 MB: the right message, file and row removed.
  - Not a PDF, malformed, or too complex: today's messages, file and row removed.
  - Already in the Library: the existing document is returned, and the new copy and row are removed.
  - Success: the `Document` row and the removal of the pass are one transaction. `fileSizeBytes` is the real size, `originalFileName` the student's name for it, `storagePath` the pass's path.
  - Losing the race on the unique hash: the winner's document, and only this upload's file removed.
  - `storePdfBytes` uploads with the admin client, needs no pass, and refuses when space is full.
- [ ] **Step 2: Run** `npx vitest run test/finish-pdf-upload.test.ts test/pdf-upload-hardening.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.** Read and write storage with the admin client in this module only. Keep the existing order: check before saving, and roll back the file if the row fails. In `import-source.ts`, a full storage keeps the paper and shows `STORAGE_FULL_MESSAGE` where the "PDF couldn't be saved" note is shown today.
- [ ] **Step 4: Run** again, plus the scholar import and PDF tests. Expected: PASS.
- [ ] **Step 5: Commit** `feat(uploads): finish an upload from storage`.

### Task 3: The browser helper and the Library

**Files:**
- Create: `src/features/documents/ui/send-pdf.ts`, `src/features/documents/ui/upload-progress.tsx`
- Modify: `src/features/documents/ui/upload-pdf-form.tsx`, `src/features/documents/actions/uploads.ts`
- Test: create `test/send-pdf.test.tsx`

**Interfaces (produces):**
```ts
export type UploadStep = { phase: "sending"; percent: number } | { phase: "reading" };
export async function sendPdf(file: File, options?: { onStep?: (step: UploadStep) => void; signal?: AbortSignal }): Promise<{ uploadId: string } | { message: string }>;
/** Wraps a form action: sends each chosen PDF first, then calls it with `uploadId` fields instead of `file`. */
export function withPdfUpload<S extends { message?: string }>(action: (state: S, form: FormData) => Promise<S>, onStep?: (step: UploadStep, index: number, count: number) => void): (state: S, form: FormData) => Promise<S>;
```

- [ ] **Step 1: Failing tests**
  - `sendPdf` refuses a wrong type or size before any request, with the same words as the server.
  - It sends one `PUT` with the file and `content-type: application/pdf`, reports rising whole percentages, then `reading`.
  - A network error, an abort and a refused `PUT` give the interrupted message.
  - `withPdfUpload` calls the action with `uploadId` and `fileName` and never `file`. If sending fails, the action isn't called and the student's title and collection stay filled in.
  - The Library form shows `Uploading… 45%` in a `role="progressbar"` with its value, then `Reading your PDF…`, and the button is disabled throughout.
- [ ] **Step 2: Run** `npx vitest run test/send-pdf.test.tsx`. Expected: FAIL.
- [ ] **Step 3: Implement** with `XMLHttpRequest`, because `fetch` gives no upload progress. Announce the start, the reading step and the end to screen readers, not every percent. Leaving the page during a send asks first.
- [ ] **Step 4: Run** again. Expected: PASS.
- [ ] **Step 5: Commit** `feat(library): direct uploads with progress`.

### Task 4: Every other place that takes a PDF

**Files:**
- Modify: `study-partner-composer.tsx`, `add-source-dialog.tsx`, `attach-scholar-pdf.tsx`, `row-pdf-upload.tsx`, `research-landing-composer.tsx`, `src/features/research/actions/sources.ts`, `src/features/research/actions/scholar.ts`, `src/features/research/server/sources.ts`, `next.config.ts`
- Test: modify the tests of those files; create `test/no-file-actions.test.ts`

- [ ] **Step 1: Failing tests**
  - Each form sends `uploadId`, never `file`. `addUploadedSource` takes `{ uploadId, title? }`, `attachScholarPdfAction` reads `uploadId`.
  - The project, archive and source cap checks run before finish, as today. When they refuse, the upload is left for the sweep.
  - A batch goes one file after another and shows `Uploading 2 of 5… 45%`. If one fails to send, the rest carry on, and the result names it with its reason, joined with the server's own failures.
  - More than 10 files is refused before anything is sent.
  - `test/no-file-actions.test.ts`: no file under `src/**/actions` or `app/api` uses `instanceof File` or `.arrayBuffer()` on form data, and `serverActions.bodySizeLimit` and `proxyClientMaxBodySize` are at most `4mb`.
- [ ] **Step 2: Run** the changed test files. Expected: FAIL.
- [ ] **Step 3: Implement.** Set both limits in `next.config.ts` to `4mb` and correct the comment beside them.
- [ ] **Step 4: Run** again. Expected: PASS.
- [ ] **Step 5: Commit** `feat(uploads): direct uploads everywhere`.

### Task 5: Space used, account deletion and the storage rule

**Files:**
- Modify: `src/features/settings/ui/sections/data-privacy.tsx` and its loader, `src/features/settings/actions/data-privacy.ts`, `supabase/storage.sql`, `docs/architecture/security.md`
- Test: modify `test/storage-rules.test.ts` and the data and privacy tests

- [ ] **Step 1: Failing tests**
  - Settings shows `42 of 100 MB used`, rounded up, and `0 of 100 MB used` for a new account.
  - Deleting study data or the account also removes files of uploads in progress.
  - `storage.sql` run on a project with the old rule removes it: a signed-in student can't add any file directly, and can still read and delete their own.
- [ ] **Step 2: Run** those tests. Expected: FAIL.
- [ ] **Step 3: Implement.** Drop "Users can upload their own document files" in `storage.sql` and don't recreate it.
- [ ] **Step 4: Run** again. Expected: PASS.
- [ ] **Step 5: Commit** `feat(settings): show storage used, close direct writes`.

### Task 6: Verify and open the PR

- [ ] **Step 1:** Full test suite, type check, lint and production build. Expected: all pass.
- [ ] **Step 2:** With the migration applied, try it in a production build on this computer, with made-up PDFs and a throwaway account: a 1 MB and a 19 MB PDF in the Library, one in a chat, a batch of 3 in a project, a renamed `.docx`, and a closed tab half-way. Confirm that no request to the app is over 4 MB and that the browser console shows no blocked request. Delete everything afterwards.
- [ ] **Step 3:** Use superpowers:requesting-code-review on the whole branch, with the Review Focus list. Fix what it finds, tests first.
- [ ] **Step 4:** Open the PR. Don't merge. Don't remove the storage rule in kian's project yet: it goes after the merge, with his yes.
