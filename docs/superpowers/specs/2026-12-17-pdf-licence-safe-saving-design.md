# Save papers only under clearly reusable licences — Short design

**Status:** approved 2026-12-17 · **Owner:** kian

**Why:** before Thales charges money, it should never itself keep a copy of a paper whose licence may not allow it. Today only arXiv PDFs are licence-checked (`mayStoreScholarPdf`), and Europe PMC text allows any Creative Commons licence including non-commercial (`mayStoreEuropePmcText`). Not legal advice; the owner's aim is the most cautious behaviour, with a lawyer's review of student uploads and terms of service before charging.

**Goals:** Thales saves a PDF or full text automatically only under CC0, public domain or CC BY; everything else is added as abstract with a clear way for the student to add their own copy. **Non-goals:** students' own uploads; Library documents; deleting copies already saved (dev data only). **Anti-goals:** a label promising a save the licence won't allow; blocking papers from being added at all; asking students to judge licences.

**Approaches:** (chosen) one allowed list used everywhere; (rejected) ask the student to confirm each licence, which puts a legal judgement on them; (rejected) refuse to add such papers, which loses the abstract and citation.

**Design:**
- One function `isReusableLicence(licence)` true only for CC0 (`cc0`, `cc0-1.0`, the creativecommons.org publicdomain/zero URL), public domain (`public-domain`, `pd`, the publicdomain/mark URL) and CC BY (`cc-by`, `cc-by-4.0` etc., the licenses/by URL). Null, empty, `cc-by-sa`, `cc-by-nc*`, `cc-by-nd*`, `other-oa`, `publisher-specific-oa` and anything else → false.
- `mayStoreScholarPdf` uses it for every host (arXiv included). `mayStoreEuropePmcText` uses it too.
- Labels before adding: `Open PDF · we'll try to save it` only when some link's licence is reusable; otherwise `Free to read · add the PDF yourself` when a PDF exists. Abstract-only and metadata-only labels unchanged.
- After adding, a paper skipped for its licence: `Added: abstract only. Its licence doesn't let Thales keep a copy.` with the existing `Open paper` and `Add PDF`.
- Applies to the chat results card and Sources → Find papers (shared code).

**Left to the builder:** parsing variants of licence strings and URLs, as long as the tests' list holds.
