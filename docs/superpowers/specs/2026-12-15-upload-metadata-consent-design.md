# Upload details without unasked-for charges — Short design

**Status:** approved 2026-12-15 · **Owner:** kian

**Why:** uploading PDFs as research sources runs a metered AI call per source (`fillInMetadata` in `actions/sources.ts`, `UsageFeature.RESEARCH_SOURCE_METADATA`) with no price shown. It's the one place Thales spends credits without a stated price and a click. Papers without a DOI (local journals, theses) still benefit from the AI step, so it stays as an option.

**Goals:** free details where a DOI or arXiv ID exists; the AI step only on request with its price shown. **Non-goals:** changing Library adds, row PDF attachments, found papers, the metadata form, or confirm. **Anti-goals:** any credit spent on upload without a click; a wrong citation from a DOI in the reference list.

**Approaches:** (chosen) free lookup first, AI step offered with a price; (rejected) keep the automatic AI step and show its cost after, which still spends without asking; (rejected) drop the AI step, which leaves students with papers that have no DOI typing every detail.

**Design:**
- After each uploaded source is created: read a single DOI before a References heading (`readHeaderDoi`, the Library rule) or an arXiv ID on the opening; if found, fill details from the existing free identifier lookup, `metadataVerified: false`. Lookup failure → as "no identifier".
- No identifier: no AI call. Title from the PDF's embedded title, else its first heading, else the file name; `metadataVerified: false`.
- `Fill in details with AI · up to N credits`: on the upload result (one button for all sources without details, combined price) and on each such source's metadata section (single). Runs today's AI metadata step only on click; the charge for each source is capped at its share of the quote; a higher estimate returns the new price without running.
- Upload result lines: `details found from its DOI` / `details not confirmed`.
- Unchanged: duplicate checks, the 50-source cap, the "same paper" merge offer, editing and confirming details by hand.

**Left to the builder:** where the quote is computed (reuse the metadata step's existing estimate), how the combined button runs (one source at a time is fine).
