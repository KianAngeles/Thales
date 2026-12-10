# Page references on research chat replies — Design

**Status:** draft for approval · **Date:** 2026-12-10 · **Owner:** kian

## Why

The research chat answers from the student's source cards and cites whole papers (`[S1]` → a chip for the paper). A student who wants to check a claim has to open the paper and hunt for it. Thales's promise is "every claim tied to a saved source"; this makes that promise checkable in one click. Checking is the main use. Citing is second: when a student quotes a paper, APA wants the page number printed on the journal page.

## What the student sees

```
Short sleep predicted lower GPA  [Okano 2019 · p. 4]
                                       │ click
                                       ▼
┌─ Sources · Okano 2019 ─────────────┐   (side panel; chat stays beside it)
│  PDF, page 4                       │
│  …students sleeping under 6 h had  │
│  ▓▓ significantly lower GPAs ▓▓ …  │
└────────────────────────────────────┘
```

- A citation that points to a specific finding shows the paper **and** where it is: `Okano 2019 · p. 345` (printed page known), `Okano 2019 · PDF p. 4` (printed page unknown), or `Okano 2019 · § Results` (text-only sources).
- Clicking opens that source in the side panel's Sources tab (keeping `chat=`), at that page, with the backing quote highlighted. When the highlight can't be placed in the PDF, it still opens the right page with `Look for: "…"` above it.
- A citation to a whole paper (no finding, or an old card) looks and behaves as today.
- Hovering or focusing the chip shows the quote.

## Goals

1. Chat replies cite findings where they can, and each such citation shows a location and jumps to it.
2. Every location shown is **verified by code** against the paper's stored text. Nothing the model writes becomes a page number.
3. The jump target is always the position in the PDF file. The label prefers the printed page.
4. Works for PDFs and for Europe PMC full text (sections instead of pages).

## Non-goals

- Page numbers in Draft prose, the references list, or exported papers (later; this is chat only).
- Grounding the chat on passages from the papers instead of cards (approach C, rejected).
- Pages for abstract-only or metadata-only sources.
- Automatically re-reading old cards.

## Anti-goals (a failure even if it works)

- A page chip that sends the student to the wrong page. No location is better than a wrong one (existing rule in `domain/source-card.ts`).
- The model typing page numbers into reply text that look like app-verified ones.
- Spending credits without the student asking (re-reading a paper stays a paid, quoted, student-started action).
- Losing the chat when the source opens.

## Rules that must survive

- Citations are resolved in code; the model only emits labels from the pack (`segmentResearchChatCitations`).
- At most 3 sources per claim (`RESEARCH_CHAT_CITATION_RULE`).
- Card readers return a typed shape or null, never throw (`domain/source-card.ts`).
- A finding without an anchor renders without one.
- Student-edited cards keep their edits (`cardEditedAt` contract).

## Approaches considered

- **A. Open the real PDF page, with the quote highlighted; text view for text-only sources. — Chosen.** The student sees the actual page they'd cite, which is the strongest proof. Reuses the Library's `react-pdf` viewer (`PdfSelectableViewer`). Cost: placing a highlight in a PDF text layer is fiddly (quotes wrap across lines and columns), so it falls back to "right page + Look for".
- **B. Open the extracted text only, scrolled to the quote.** Cheapest and uniform, but the student sees Thales's copy, with possible column and table jumbles, which is weaker proof.
- **C. Ground the chat on page-tagged passages instead of cards.** Every claim could get a page, but it rebuilds the chat's grounding, raises the cost of every reply and bypasses the cards students curate. Too big for the goal.

## Design

### 1. Findings carry a quote and a verified location

The card writer (`server/source-cards.ts`) adds one field per finding: `quote`, a short exact passage (roughly 8–40 words) copied from the paper that supports the claim, or empty. Stored in the existing `sourceCard` JSON; **no schema change**.

After generation, code locates each quote in the paper's stored text:
- Normalise both (whitespace, hyphenation at line ends, ligatures, curly quotes) and search. A match must be unique enough to be trusted; a quote found in two places takes the first and is still valid, a quote not found gets no location.
- **PDF text:** the location is the nearest preceding `[Page N]` marker → `pdfPage: N`.
- **Europe PMC text:** the location is the nearest preceding numbered heading → `section: "§2.1 Results"`.
- Verified fields written per finding: `pdfPage | null`, `section | null`, and `quote` (kept only when found; otherwise cleared).
- Every finding also gets a stable `id`. Editing a card keeps each finding's id; a re-read makes new ids.

The existing `pageRef` stays as the model wrote it but is **no longer shown as a location** for findings that have a verified one; for old cards it keeps rendering as today.

### 2. The printed page

`printedPage` is computed, not trusted:
- If the source's metadata page range (`pages`, e.g. "341–352") is **verified** (`metadataVerified`) and spans exactly the PDF's page count, `printedPage = first + pdfPage − 1`.
- Otherwise, if the model's `pageRef` number appears as a standalone line on that PDF page in the stored text (the running page number), use it.
- Otherwise none, and the label says `PDF p. N`.
- Computed when the chip renders, not stored, so confirming or fixing the metadata later updates the label.

### 3. The chat cites findings

- The source pack (`renderPack`) numbers each finding: `F1 … F8` under each source.
- The citation rule allows `[S2.3]` (source 2, finding 3) alongside `[S2]`. The 3-per-claim cap counts sources, not findings.
- `segmentResearchChatCitations` returns `{ kind: "citation"; sourceId; findingIndex?: number }`. A label whose finding doesn't exist resolves to the paper (never to nothing), so a slip by the model degrades to today's chip.
- When the reply is saved, code turns each `[S2.3]` into a reference to that finding's stable `id` (with the source id), so later edits can't make it point at a different finding.
- The chip reads the finding's verified location from the card at render time. If the finding is gone (deleted, or the card was re-read) or has no location, the chip falls back to the paper-only chip. Never a different finding's page.
- The model is told never to write page numbers. Code also removes page numbers written inside a citation bracket (`[S1, p. 12]` → `[S1]`), so nothing in a reply looks like a verified chip. Page numbers in ordinary prose are left alone.

### 4. Opening the location

- Link: the Sources tab with the source selected plus `finding=<finding id>`, built with `panelHrefKeepingChat`. The page or section and the quote are looked up from the finding, so a deep link stays correct or falls back to the source. Deep links work on reload.
- `PdfSelectableViewer` gains `initialPage` and `highlight` (text). It scrolls to the page and marks matching text in that page's text layer; if no match, it shows `Look for: "<quote>"` above the page.
- `SourceTextReader` gains `scrollToSection` and `highlight`, same behaviour.
- Sources without a stored file or text: chip shows the location label, click opens the source's card with the finding highlighted.

### 5. Old cards

Cards made before this have no quotes, so they keep paper-only chips. The source row and card show a quiet `Re-read for page links · up to N credits` using the existing card regeneration path and its quote, **only** when the source has stored text (PDF text extracted, or Europe PMC text) and its card has no quotes. A card read straight from a PDF file with no stored text can never get locations, so it shows nothing. A student-edited card warns that re-reading replaces their edits (existing behaviour, restated before the click). A re-read gives findings new ids, so chips in older replies fall back to paper-only.

## Edge cases (decided)

- **Partial read** (`cardPartialRead`): findings from the read parts get locations normally; nothing is guessed for the middle.
- **Quote found on a page the PDF viewer can't render** (encrypted or damaged file): open the text view at the same place.
- **Student edits a finding's claim:** the quote and location stay (they point at the paper, not the claim). The card editor does not let students edit the quote.
- **Source removed from the project after the reply:** the chip shows as today's unresolved chip; no link.
- **Scanned PDF with no text:** no quotes found, no locations; same as today.
- **Same quote twice in the paper:** first occurrence wins.

## Calls made during the builder check (check these)

- **Stable finding ids.** Replies point at a finding by id, not position. Edits keep ids; a re-read makes new ones, and old chips fall back to the paper. Never a wrong page.
- **Printed page only from verified metadata**, computed when the chip renders.
- **Page numbers inside citation brackets are removed by code**; prose is left alone.
- **"Re-read for page links" only where it can work** (source has stored text, card has no quotes).
- **Finding numbers are added to the pack for the chat only**; Draft, Outline and Readiness packs are unchanged.

## Left to the builder

- Exact normalisation and matching algorithm, as long as a false match is rarer than a miss (prefer missing).
- How the highlight is drawn in the PDF text layer.
- Chip layout and truncation at narrow widths (must work at 390px).
- Prompt wording for the quote field, following the existing "never invent" rules.
- Whether locating runs inline after card generation or as a separate pure step called by it (it must not cost a model call).
