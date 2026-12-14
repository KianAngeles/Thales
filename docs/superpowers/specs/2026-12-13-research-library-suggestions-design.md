# Library suggestions in research — Design

**Status:** draft for approval · **Date:** 2026-12-13 · **Owner:** kian

## Why

A student often already has a paper in their Library (uploaded for studying) but has to find it again or re-upload it to use it in a research project. There is no way to add a Library document to a project today; the only link is the upload path noticing an identical file. Thales should notice for them and let them add it in one click, without downloading anything again.

## What the student sees

```
Papers for "sleep and academic performance"
┌ From your Library ─────────────────────────┐
│ ☐ Okano 2019 · Sleep quality and GPA       │
│ ☐ Hershner 2014 · Causes of sleepiness     │
└────────────────────────────────────────────┘
  10 results from the web
  ☐ Alcohol Consumption, Sleep, and …
```

1. **Paper search results card:** a `From your Library` group above the web results when Library papers match the search. Rows tick and add exactly like web rows (`Add N to project` covers both). Already in the project → locked `In project`.
2. **"Add a few papers first" reply** (project with no readable sources): up to 3 matching Library papers listed with checkboxes and `Add to project`, above the existing search suggestion.
3. **Sources tab → `Add from Library`:** a list of all the student's Library documents (title, date, a `Looks like a paper` tag where it applies) with a search box. Anything can be added from here, by the student's choice.

## Goals

- Suggest Library documents that look like papers and match the topic, at the two moments a student is gathering papers.
- Add without re-uploading: the existing document and its extracted text are reused.
- Let the student add any Library document deliberately from the Sources tab.

## Non-goals

- Suggesting lecture notes, slides or other study material.
- Suggestions anywhere else (Home, Library page, Draft).
- Saving paper-likeness or topic words per document (approach B; a later step if Libraries grow).
- Changing the Library page, apart from one warning line in its delete dialog (§7).

## Anti-goals

- A lecture handout quietly ending up in a thesis bibliography.
- Spending credits without a stated quote (matching and adding are free; reading is the existing paid step).
- Deleting or hiding a Library document because it was added to, or removed from, a project.
- Slowing paper search noticeably.

## Approaches considered

- **A. Match at request time — chosen.** On each paper search and no-sources reply, read each Library document's title and the start of its text, check it looks like a paper, score topic-word overlap. No schema change, nothing to keep in sync, works on existing documents. Cost: repeated work per search; fine at current Library sizes.
- **B. Compute once per document and store.** Faster at any size, but needs a schema change, a backfill, and re-checking every document when the paper check improves.
- **C. Postgres full-text search.** Best ranking, but a schema change plus an index for one card.

## Design

### 1. Which documents are candidates

The student's own documents with `origin` `LIBRARY` or `CHAT_ATTACHMENT`, `extractionStatus` `READY`. Never `RESEARCH_SOURCE` documents (those are already research uploads). Read only `id`, `title`, `createdAt` and the first 4,000 characters of `extractedText` (sliced in SQL, never the whole text).

### 2. "Looks like a paper" (pure, free)

**Header DOI rule:** a DOI counts only when exactly one distinct DOI appears in the opening *before* a references heading (`readHeaderDoi`): References, References Cited, Reference list, Bibliography, Works Cited or Literature Cited, in any case, optionally numbered ("5. References", "V. REFERENCES") or with markdown `#`. A DOI that appears only in a reference list describes a cited paper, not this document, and is ignored on every Library path: the paper check, adding, the `In project` check, the picker and dedupe. DOIs are compared after normalising, so a DOI typed by hand as `https://doi.org/10.…` or in upper case still matches.

True when the opening has a header DOI, or at least two of: the word "Abstract" as a heading or line start, a journal/volume/issue pattern before any references heading (e.g. "Vol.", "Journal of", "pp.", a numbered "Issue 4"), a "Keywords:" line, or a references heading (as above). Headings may carry the extractor's markdown (`## Abstract`, `**Keywords:**`). Used for suggestions only; the `Add from Library` list shows it as a tag.

### 3. Matching (pure, free)

Topic words from the query (search text, or for the no-sources reply the suggested query) using the existing topic-word rules (`MIN_TOPIC_TERM_LENGTH`, `TOPIC_STOP_WORDS`). Score = distinct query words found in the title (weighted ×2) plus in the opening text. A document is suggested when it looks like a paper and at least half of the query's topic words (minimum 2) appear. Top 5 in the results card, top 3 in the no-sources reply, best score first.

### 4. Adding

Through `createSourceFromDocument` with the existing document id (cap and duplicate rules unchanged). The document keeps its `origin`, so it stays in the Library.

- **Metadata is free only.** If the opening has a header DOI (rule above), fill metadata from the existing free DOI lookup; a DOI only in the reference list is ignored, so the source keeps the document's title, unconfirmed. Otherwise the source takes the document's title, marked unconfirmed, and the student can fill in or confirm details as for any source. No AI metadata call on this path (uploads keep theirs).
- **Same paper already in the project by DOI:** if the matching source has no readable document of its own (none, a scan, or a failed read; discovered or typed in by hand), attach the Library document to it (the same merge the upload path offers, applied directly). Only when the matching source already has a readable (READY) document is the row locked `In project`.
- Reading the paper (source card) is the existing paid step with its quote.

### 5. When the web search comes back empty

Library matching runs on its own, before and independent of the web search. If the web search returns nothing or is unavailable and there are Library matches, the card shows the Library group with the existing message line in place of web results (the stored card allows empty web `results`). If the search is rate-limited, behaviour stays as today (429, nothing saved).

### 6. What `Add from Library` lists

Uploaded PDFs with `origin` `LIBRARY` or `CHAT_ATTACHMENT`. Text read (`READY`) and scanned (`INSUFFICIENT`, lands as metadata-only) are addable; still being read (`PENDING`) shows `Still being read` and can't be ticked; failed reads are left out. Typed notes (no file) and other projects' research uploads are left out.

### 7. Deleting a Library document that a project uses

The Library's existing delete dialog adds one line when the document backs research sources: `Used as a source in N research project(s). Those sources keep their citation and card, but lose the PDF.` Nothing else on the Library page changes.

### 8. Stored cards

The results card's stored JSON gains `libraryMatches: { documentId, title }[]` (max 5) when it is created. Live state (`In project`, document deleted) is filled in on load like the web rows. The no-sources card gains the same field (max 3).

## Edge cases (decided)

- **Document deleted from the Library later:** its row shows `Removed from your Library` and can't be ticked.
- **Same paper in the Library and the web results** (same header DOI): show it once, in the Library group, including on `Show more` pages.
- **Only Library matches, no web results:** the card header counts the papers still in the Library ("2 from your Library"; ones removed since are not counted) and the web-search note shows below, never "0 results".
- **Dates:** a Library row's added date is shown in the student's stored time zone (UTC if unknown).
- **Project deleted:** Library documents stay (PR #191 rule: only hidden project-only documents are removed).
- **Source removed from a project:** the document stays in the Library.
- **No matches:** no Library group; the card looks as today.
- **Scanned Library PDF** (no text): never a candidate; still addable from `Add from Library`, landing as metadata-only as uploads do.

## Calls made during the builder check (check these)

- **Adding from the Library never spends credits.** Metadata comes from the free DOI lookup or the document's title (unconfirmed), not the paid AI fill-in uploads use.
- **A Library paper already in the project by DOI** merges into a source with no readable PDF (none, scanned or failed), or is locked `In project` if that source has a readable PDF.
- **Library matches still show when the web search finds nothing or is down**; a rate limit behaves as today.
- **`Add from Library` lists uploaded PDFs only** (Library and chat attachments), with still-reading ones disabled.
- **One warning line in the Library's delete dialog** when the document is used by a project. This is the one small change to the Library page.

## Left to the builder

- Exact paper-check patterns and weights, as long as slides and notes in tests don't pass.
- Layout of the Library group and the picker (390px must work).
- How the picker searches (title contains is enough).
