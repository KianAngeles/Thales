# PDFs go straight to storage: short design

Date: 2026-12-24. Status: approved by kian in chat ("yes"). Items marked **My call** were added while writing this up. Updated 2026-12-23 while building, with kian's yes; see "Changed while building".

## Why

Online, the free host refuses any request over 4.5 MB, and today a PDF travels inside one. A 6 MB thesis would fail. **Success:** a 20 MB PDF uploads on the live app from every place that accepts one, and the student can see it moving.

## Approaches considered

- **A. Browser to storage with a one-time pass from Thales.** Works up to 20 MB on the free plan. **Picked.**
- **B. Limit PDFs to 4 MB.** Quick, but refuses ordinary theses.
- **C. Send the PDF in small pieces through the app.** Works, but slower, more code, and uses up the free server time.

## Design

1. **Ask.** The browser sends only the file's name and size. Thales checks sign-in, type, size, the upload limit and the student's space, then writes down the upload and returns a one-time address for that one file.
2. **Send.** The browser sends the PDF to that address with a progress bar.
3. **Finish.** The browser sends only the upload's id. Thales looks it up, checks that it belongs to this student, reads the file from storage, and runs the same checks as today: real size, real PDF, already in the Library, readable text. Then it saves the document. A bad file is replaced by a tiny placeholder.

**Rules**
- The server never takes a file path from the browser, only the upload's id.
- Students can no longer write to storage without a pass, or delete from it directly. The two rules that allowed it are removed. Deleting in Thales works as before, through the server.
- 100 MB per student, counting saved PDFs and uploads in progress. At most 10 uploads in progress, the same as the largest batch.
- An upload that fails, or that the student leaves, is closed straight away and stops counting. One the browser couldn't report is deleted after 3 hours. The pass itself lasts 2 hours, and can be finished for 2 hours 45 minutes. (**My call**)
- The storage path holds the student's folder and a random id ending in `.pdf`, never the file's name. Existing files keep their paths.
- PDFs that Thales fetches from open-access sites count toward the 100 MB. When there's no room, the paper is still added, without its PDF. (**My call**)
- Settings shows the space used: "42 of 100 MB used". (**My call**: students need to see it to free some.)
- Nobody's existing files are touched, even over 100 MB. Only new uploads are refused.

**What students see**
- `Uploading… 45%`, then `Reading your PDF…`
- `Your storage is full (100 MB). Delete a PDF you no longer need, then try again.`
- `The upload was interrupted. Check your connection and try again.`

## Constraints

- Two small migrations: a table of uploads in progress, with row level security on, and one that lets its rows outlive a deleted account. kian approves each before it's applied.
- No new package.
- Uploading now needs the Supabase service role key on the server. It already exists for account deletion.
- The order matters: the new code first, then the two storage rules are removed, with kian's yes.

## Known limits

- A file is uploaded in full before Thales can see that it isn't a real PDF.
- An interrupted upload starts again from zero.
- A student who misuses their passes could fill up to 200 MB for a few hours. It's cleaned up by itself.

## Changed while building

A check on the real project showed that an upload address works again once its file is deleted, until it expires. So:

- **Placeholder.** A used path is never left empty. When Thales refuses a file, finds a duplicate, closes an upload or deletes a document whose pass is still on record, it first puts a tiny placeholder there. Only then does the pass stop counting (`settledAt`). If the placeholder fails, the pass keeps counting. The 3-hour clean-up removes the placeholder and the pass.
- **Closing.** Only the owner can close an upload, by its id. Closing never touches one that is being finished or is finished, so leaving during `Reading your PDF…` still saves the document. Closing twice does nothing.
- **Deleting study data.** Every address that could still work gets a placeholder, unfinished uploads included. The passes stay with the account until the clean-up.
- **Deleting an account.** The same, but the passes stay without their owner and without the file's name. The clean-up needs only the path. It runs when someone next starts an upload, at least 3 hours later.
- **Sending** happens outside React's transitions, so a student can leave the page during an upload. No progress for 60 seconds counts as interrupted.

## Not in this change

Pause and resume, other file types, a bigger limit, per-student limits set by kian.
