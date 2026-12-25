# Read long papers by section for source cards — Short design

**Status:** approved 2026-12-20, revised 2026-12-21 (headings, rest of methods, page furniture, methods before discussion) · **Owner:** kian

**Why:** cards are written on Groq/OpenRouter (never Gemini), within a free-tier request budget. When a paper doesn't fit, `fitPaperText` (`domain/card-text.ts`) keeps the start and the end and drops the middle, where results usually are. In the paid check (2026-12-20) a real 2026 paper's card came back with no findings at all, so no quotes, no page chips, and a chat/draft that only knows the aim and method.

**Goals:** a long paper's card is built from the parts that hold findings. **Non-goals:** Gemini for cards; reading in pieces; changing the budget or the model; changing short papers. **Anti-goals:** more requests or credits; losing `[Page N]` markers (page chips depend on them); an honest note turning dishonest.

**Approaches:** (chosen) keep sections by priority using the extracted headings; (rejected) score paragraphs for result-like words, which is less predictable and harder to test; (rejected) Gemini or chunked reading, set aside by the owner.

**Design:**
- After `stripReferenceList`, if the body doesn't fit: split it into sections at markdown headings (`#`–`####`) and numbered heading lines (e.g. `4. Results`, `CHAPTER IV`). Classify each by its heading (case-insensitive):
  - abstract: abstract, summary (only before the introduction)
  - results: results, findings, results and discussion, analysis and results, presentation and interpretation of data, analysis and interpretation of data, presentation (or analysis) and discussion of findings or results, chapter four when it is the discussion of findings or results; also data analysis and analysis of data, unless the heading is a subsection of the methods or the paper has another results heading (then it is the statistics part of the methods, and is not read as results)
  - discussion: discussion, conclusion(s), summary of findings, conclusions and recommendations, summary, conclusions and recommendations, discussion of findings, discussion of results, implications
  - limitations: limitations, limitations of the study
  - methods: method(s), methodology, research methodology, methodology of the study, materials and methods, research design
  - introduction: introduction, background, background of the study
  - literature: literature review, review of related literature, related work, theoretical framework, conceptual framework
  - other: anything else
- Fill the budget in this order: abstract (whole), results (whole), methods (first 1,500 characters, for all the methods sections together), discussion (whole), limitations (whole), the rest of the methods while room remains, introduction (first paragraph), then other sections in paper order. Literature last. So a discussion too long for the budget is shortened, and does not push out the sample and the design. A section that doesn't fit whole is cut at a paragraph boundary with `[… rest of <Section> not included …]`.
- Kept sections are put back in paper order. Each starts with the nearest preceding `[Page N]` marker if it doesn't already contain one before its first line. Left-out sections become one line each: `[<Section heading> not included]`.
- Page numbers, and headers and footers repeated on three or more pages, are not a section's text: they are never taken as its first paragraph, and a section that holds nothing else is not listed as read. Nor is one of which only a table or figure caption was sent.
- Card note, from a new `readParts` list stored in the card JSON: `This card was written from the <parts kept>. The <parts skipped> were skipped.` Methods and introduction shortened to the start planned for them do not count as skipped; cut below it for lack of room, or with a methods section left out, they do. Old cards and the fallback keep today's note.
- Fallback: fewer than 2 recognised headings, or no results/discussion section found → today's start-and-end cut and today's note.
- Unchanged: budget, model, request count, references stripping, short papers read whole, `cardPartialRead` set whenever anything was left out.

**Left to the builder:** heading-matching details, as long as the tests' headings classify correctly.
