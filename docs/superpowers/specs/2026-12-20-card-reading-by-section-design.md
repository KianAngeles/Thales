# Read long papers by section for source cards — Short design

**Status:** approved 2026-12-20 · **Owner:** kian

**Why:** cards are written on Groq/OpenRouter (never Gemini), within a free-tier request budget. When a paper doesn't fit, `fitPaperText` (`domain/card-text.ts`) keeps the start and the end and drops the middle, where results usually are. In the paid check (2026-12-20) a real 2026 paper's card came back with no findings at all, so no quotes, no page chips, and a chat/draft that only knows the aim and method.

**Goals:** a long paper's card is built from the parts that hold findings. **Non-goals:** Gemini for cards; reading in pieces; changing the budget or the model; changing short papers. **Anti-goals:** more requests or credits; losing `[Page N]` markers (page chips depend on them); an honest note turning dishonest.

**Approaches:** (chosen) keep sections by priority using the extracted headings; (rejected) score paragraphs for result-like words, which is less predictable and harder to test; (rejected) Gemini or chunked reading, set aside by the owner.

**Design:**
- After `stripReferenceList`, if the body doesn't fit: split it into sections at markdown headings (`#`–`####`) and numbered heading lines (e.g. `4. Results`, `CHAPTER IV`). Classify each by its heading (case-insensitive):
  - abstract: abstract, summary (only before the introduction)
  - results: results, findings, results and discussion, analysis and results, presentation and interpretation of data, analysis and interpretation of data
  - discussion: discussion, conclusion(s), summary of findings, conclusions and recommendations, implications
  - limitations: limitations, limitations of the study
  - methods: method(s), methodology, materials and methods, research design
  - introduction: introduction, background, background of the study
  - literature: literature review, review of related literature, related work, theoretical framework, conceptual framework
  - other: anything else
- Fill the budget in this order: abstract (whole), results (whole), discussion (whole), limitations (whole), methods (first 1,500 characters), introduction (first paragraph), then other sections in paper order while room remains. Literature last. A section that doesn't fit whole is cut at a paragraph boundary with `[… rest of <Section> not included …]`.
- Kept sections are put back in paper order. Each starts with the nearest preceding `[Page N]` marker if it doesn't already contain one before its first line. Left-out sections become one line each: `[<Section heading> not included]`.
- Card note, from a new `readParts` list stored in the card JSON: `This card was written from the <parts kept>. The <parts skipped> were skipped.` Old cards and the fallback keep today's note.
- Fallback: fewer than 2 recognised headings, or no results/discussion section found → today's start-and-end cut and today's note.
- Unchanged: budget, model, request count, references stripping, short papers read whole, `cardPartialRead` set whenever anything was left out.

**Left to the builder:** heading-matching details, as long as the tests' headings classify correctly.
