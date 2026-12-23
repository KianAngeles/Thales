# PDFs go straight to storage: short design

Date: 2026-12-24. Status: approved by kian in chat ("yes"). Items marked **My call** were added while writing this up.

## Why

Online, the free host refuses any request over 4.5 MB, and today a PDF travels inside one. A 6 MB thesis would fail. **Success:** a 20 MB PDF uploads on the live app from every place that accepts one, and the student can see it moving.

## Approaches considered

- **A. Browser to storage with a one-time pass from Thales.** Works up to 20 MB on the free plan. **Picked.**
- **B. Limit PDFs to 4 MB.** Quick, but refuses ordinary theses.
- **C. Send the PDF in small pieces through the app.** Works, but slower, more code, and uses up the free server time.

## Design

1. **Ask.** The browser sends only the file's name and size. Thales checks sign-in, type, size, the upload limit and the student's space, then writes down the upload and returns a one-time address for that one file.
2. **Send.** The browser sends the PDF to that address with a progress bar.
3. **Finish.** The browser sends only the upload's id. Thales looks it up, checks that it belongs to this student, reads the file from storage, and runs the same checks as today: real size, real PDF, already in the Library, readable text. Then it saves the document. A bad file is deleted.

**Rules**
- The server never takes a file path from the browser, only the upload's id.
- Students can no longer write to storage without a pass. The rule that allowed it is removed.
- 100 MB per student, counting saved PDFs and uploads in progress. At most 10 uploads in progress, the same as the largest batch.
- Uploads left unfinished are deleted after 3 hours. The pass itself lasts 2 hours. (**My call**)
- PDFs that Thales fetches from open-access sites count toward the 100 MB. When there's no room, the paper is still added, without its PDF. (**My call**)
- Settings shows the space used: "42 of 100 MB used". (**My call**: students need to see it to free some.)
- Nobody's existing files are touched, even over 100 MB. Only new uploads are refused.

**What students see**
- `Uploading… 45%`, then `Reading your PDF…`
- `Your storage is full (100 MB). Delete a PDF you no longer need, then try again.`
- `The upload was interrupted. Check your connection and try again.`

## Constraints

- One small migration: a table of uploads in progress, with row level security on. kian approves it before it's applied.
- No new package.
- Uploading now needs the Supabase service role key on the server. It already exists for account deletion.
- The order matters: the new code first, then the storage rule is removed.

## Known limits

- A file is uploaded in full before Thales can see that it isn't a real PDF.
- An interrupted upload starts again from zero.
- A student who misuses their passes could fill up to 200 MB for a few hours. It's cleaned up by itself.

## Not in this change

Pause and resume, other file types, a bigger limit, per-student limits set by kian.
