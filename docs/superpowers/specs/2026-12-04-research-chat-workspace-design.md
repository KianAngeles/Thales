# Research: chat-first workspace, parts inside chapters, cited-only references

Status: written design, awaiting the student's approval
Date: 2026-12-04
Prototypes (local, git-ignored): `build/graphite-prototypes/ResearchFlow.dc.html`,
`build/graphite-prototypes/ResearchOptions.dc.html`

## Why

Today, opening Find papers, Synthesis, Draft or Review in a research project
replaces the chat with a full page ("Back to chat"). The student loses the
conversation every time they do the actual work. The student wants the chat to
stay in the middle while everything else opens beside it, and wants to go from
"find papers on X" to "make an introduction from these" without leaving the
conversation.

Second, real theses (especially the Philippine five-chapter format) are built
from named parts: Background, Statement of the Problem, Significance, Scope and
Delimitations, Conceptual Framework, Definition of Terms, and so on. Today a
section is a whole chapter, so one Coach/Structure/Draft mode and one prompt
cover all of Chapter 1. Students need each part handled separately, with a
choice of how that part is shaped.

Third, the References list currently includes every non-excluded project
source whether cited or not. APA (and the student) expect only cited works.

## Goals

1. The project chat never disappears. Sources, Synthesis, Outline, Draft,
   Review, Outputs, Citations and Project open in one **resizable side panel**
   beside it.
2. Paper search, picking, adding and reading can all happen inside the chat.
3. Asking for a section in chat ("make an introduction from these") produces a
   card where the student picks the part's **format** and **how much Thales
   writes** (Coach / Structure / Draft). The result lands in that part's AI
   column, in the Draft panel beside the chat.
4. Chapters contain **parts**. Each part has its own format, mode, sources,
   AI column, word target and critique.
5. References list **cited works only**.

## Non-goals

- Writing a whole paper in one go (still refused, as today).
- AI text ever going into the student's own column or being counted as theirs.
- New citation styles, new templates beyond the parts defined here.
- Changing what any existing Settings value stores.

## Anti-goals (would be a failure even if it "works")

- Chat text that silently becomes section text.
- Draft mode reachable without the student having picked it (for that part)
  and seen the cost.
- A paper cited by the AI that is not in the project, or a citation the model
  typed rather than one resolved in code.
- Losing any existing section text when chapters gain parts.
- Uncited sources quietly disappearing: they must stay visible to the student.

## Rules that must survive (unchanged)

- Citations are resolved in code; the model never emits a citation the user sees.
  Amber "No source" stays.
- Chat never writes into a paper section. Drafting is one part at a time.
- Student text and AI text stay in separate columns; AI words are not counted.
- The "AI writing help" setting (`coach_only` / `up_to_structure` /
  `up_to_draft`) is the ceiling. Modes it excludes are not offered.
- Structure and Draft need read sources assigned to the part (`assist-mode.ts`).
- Every paid action shows its "up to N credits" cost before it runs
  (`formatAssistCost`). Wording is "credits", never "cr".
- Backup-model answers are labeled. The AI-use appendix records AI use per part.

## Approaches considered

### Layout

- **A. One side panel (chosen), resizable.** The existing project context panel
  (Sources, Outputs, Citations, Project) becomes the single side panel and also
  hosts Draft, Synthesis, Outline, Review. Full-page phase tabs go away.
- B. Separate split view with its own panes. Rejected: duplicates the context
  panel.
- C. Keep tabs, dock a mini chat. Rejected: the chat stops being in the middle,
  which is the point.

The student asked for A **with a draggable divider** (the resizing from B).

### Parts inside chapters

- **A. Each part is a full section grouped under its chapter (chosen).** Parts
  reuse everything sections already have: `studentContent`, `aiContent`, assist
  mode, assigned sources, brief, critique, word target, citations, appendix.
- B. A new part record inside each section. Rejected: every section feature
  would be copied to parts and drift.
- C. Headings inside one chapter's text. Rejected: no per-part mode or format.

## Design

Five pieces, built and merged in this order, one PR each.

### 1. References: cited works only

- `buildProjectReferences` lists only sources cited in student text (any part).
  The current rule "non-excluded OR cited" becomes "cited".
- Citations in the AI column do not count. Only citations in `studentContent`.
- Sources in the project but not cited appear in a separate **"In project, not
  cited"** list in the Citations panel (title, authors, year, a "Cite" helper
  that inserts the citation at the cursor if a part is open). They are not
  exported in References.
- Export (Markdown, BibTeX, and any other export) follows the same rule.
  BibTeX: cited only (builder may add "Export all as BibTeX" if trivial; mark it
  clearly).
- IEEE numbering stays first-cited order; APA/MLA stay alphabetical.
- Reference metadata (authors, year, title, venue) keeps coming from the source
  record, filled at import from OpenAlex / Crossref / Semantic Scholar, with the
  existing "No authors" / "Unconfirmed metadata" flags.

### 2. Parts inside chapters, with formats

**Data.** A section gains:
- `parentId` (nullable, same project): a part points to its chapter. A chapter
  is a section with `parentId = null` and children. Only one level of nesting.
- `format` (nullable string key): the chosen format for this part.
- `kind` or a slot convention so a part knows what it is (e.g.
  `slot: "significance"`), reusing the existing `slot` field and `deriveSlot`.

Ordering: parts are ordered within their chapter; chapters keep their order.
The existing renumber helper (`renumberStatements`) applies per parent.

**Chapters.** A chapter with parts has no writing of its own except an optional
**"Chapter opening"** part. Mode pickers, sources and AI columns live on parts.

**Migration.** Every existing section becomes a chapter. If it has any student
text, AI text, assigned sources, notes or critique, those move to a new part
titled "Chapter opening" under it, so nothing is lost and nothing re-runs.
Template parts are **not** auto-inserted into existing projects; the student
can add them (one-click "Add standard parts for this chapter"). New projects get
the template parts.

**Starting parts per template** (student can add, remove, rename, reorder):

Five-chapter and Proposal:
- Ch1 The Problem and Its Setting: Background of the Study; Statement of the
  Problem; Objectives (off by default); Hypotheses (only if the project has
  hypotheses or is quantitative); Theoretical Framework; Conceptual Framework;
  Scope and Delimitations; Significance of the Study; Definition of Terms.
- Ch2 Review of Related Literature: one part per theme from Synthesis (if
  Synthesis exists; otherwise one "Themes" part); Synthesis; Research Gap.
- Ch3 Research Methodology: Research Design; Locale of the Study; Respondents
  and Sampling; Research Instrument; Validation of the Instrument; Data
  Gathering Procedure; Statistical Treatment / Data Analysis; Ethical
  Considerations. (Proposal: future tense, as today's template says.)
- Ch4 Results and Discussion (five-chapter only): one part per specific
  question from the Question phase.
- Ch5 Summary, Conclusions, and Recommendations (five-chapter only): Summary of
  Findings; Conclusions; Recommendations.

IMRaD: Introduction (Background; Problem and Aim); Methods (Design;
Participants; Materials; Procedure; Analysis); Results (one per question);
Discussion (Interpretation; Limitations; Future Work).

Each template part carries a constant `purpose` and `avoid` text (ADVICE level,
same rules as today's template slots) and a `wordShare` within its chapter.
Chapter word targets are split among parts by `wordShare`; shares within a
chapter sum to 1.

**Formats.** Defined as constants per part type. Default first:

| Part | Formats |
|---|---|
| Background of the Study | Funnel (global → national → local → study) · Problem-first |
| Statement of the Problem | General problem + numbered specific questions · Specific questions only |
| Objectives | General + specific objectives |
| Hypotheses | Null and alternative · Null only |
| Theoretical Framework | One main theory · Several theories combined |
| Conceptual Framework | Input–Process–Output paradigm · Variables (independent → dependent) |
| Scope and Delimitations | Two lists (scope, delimitations) · Paragraphs |
| Significance of the Study | Per beneficiary (student picks beneficiaries) · Paragraphs |
| Definition of Terms | Conceptual and operational · Operational only · Conceptual only |
| RRL themes | Thematic · Foreign and local · Chronological |
| Respondents and Sampling | Population/sample table + text · Text only |
| Statistical Treatment | Per specific question · List of tools |

Parts without a listed format have no format picker. A user-added custom part
has no format.

A format changes the Coach questions, the Structure plan and the Draft output
for that part (passed into the existing section-draft prompt as the part's
shape). "Per beneficiary" asks which beneficiaries before running.

**Conceptual Framework** renders its AI output as a simple diagram block
(boxes and arrows: Input → Process → Output, or IV → DV), plus the text. The
student can copy it. Builder picks the rendering (SVG from structured output is
fine). No image generation.

**Defaults.** A new part starts on Coach and its format's default. Mode and
format are remembered per part. Changing the format never touches student text;
existing AI output is marked "Outdated: written for <old format>".

**Question phase feed.** Statement of the Problem, Objectives, Hypotheses,
Scope and Delimitations and the Variables framework read the project's
`subQuestions`, `hypotheses`, `scope`, `variables` as context. Coach can point
out gaps ("Your Question phase has no delimitations yet").

**Everywhere sections are listed** (outline, Draft section list, Review,
readiness, export, AI-use appendix, word counts, source assignment, staleness):
group parts under chapters. Export writes chapter heading, then part headings.

### 3. Chat stays in the middle, one resizable side panel

- Project page = sidebar | chat (center) | side panel (right, closed by
  default).
- Panel tabs: Sources, Synthesis, Outline, Draft, Review, Outputs, Citations,
  Project. Question phase content stays reachable (builder decides: a Project
  tab section or its own tab).
- **Resizable:** drag handle between chat and panel. Min widths: chat 420px,
  panel 400px. Default panel width ~560px. Width remembered per user in
  localStorage (per-viewer convenience; wrap in try/catch). Double-click the
  handle resets to default. Keyboard: handle is focusable, arrow keys resize
  in 24px steps, `aria-orientation="vertical"`, `role="separator"` with
  `aria-valuenow`.
- Below 1024px wide: panel opens as a full-screen sheet over the chat with a
  "Back to chat" control. No sideways scroll.
- Old links (`?tab=draft&section=…`, `?tab=sources&find=1#scholar-search`,
  `draftHandoffHref`, etc.) open the matching panel tab and target, with the
  chat behind it. No link may 404 or land on a blank state.
- The landing page mode chooser (Ask / Search / Analyze / Write / Review) keeps
  working: each mode opens the project with the chat plus the matching panel.
- The chat keeps its scroll position and composer draft when panels open,
  close or resize.

### 4. Paper search and adding inside the chat

- Messages like "find papers on …" (and the existing Search mode) run the
  existing scholar search (`server/scholar/*`, same providers, same dedup) and
  render a **results card** in the chat: up to 10 results, checkbox per paper,
  "Show more".
- Each row: title, first author (+ others), year, access label using the
  **existing** labels (full text / abstract only / partial read, from the
  access-tier code). Papers already in the project are shown checked and locked
  ("In project").
- "Add N to project · up to X credits" imports the ticked papers
  (`import-source`) and starts card reading (existing batch card runner). The
  cost shown is the existing quote. Progress shows in the card; the chat stays
  usable.
- When reading finishes, the card says which papers are ready to cite, and
  which failed and why.
- **Projects with no read sources (student's decision: search only).** The
  composer is enabled at zero sources. Paper-search requests (and Search mode)
  run the scholar search and show the results card; no model call is needed for
  that. Any other message gets a fixed, non-model reply: "Add a few papers first
  so I can answer from them," plus a one-click search suggestion built from the
  project title or question. No ungrounded answers, no citations. Once at least
  one source is read, the chat behaves as today (strict grounding).
- The full Find papers form (filters, DOI/arXiv) remains in the Sources panel.
- Results cards persist in chat history (stored structured, not as model text),
  so reopening the chat shows the same card with current state.

### 5. Section card in chat

- The existing detector (`detectDraftRequest`) also matches parts by title
  ("make the significance of the study", "write my statement of the problem").
  Add verbs "make", "create" and the part titles to the matcher.
- Instead of today's handoff reply, the chat shows a **section card**:
  - Target part (with a picker if ambiguous; if the part doesn't exist, offer
    "Add <part> to <chapter>" first).
  - "Using:" the papers ticked in the previous results card if this follows one,
    otherwise the part's assigned sources. Ticked papers get **assigned to the
    part** when the student runs it.
  - Format picker (if the part has formats), preselected from the request if
    named ("per beneficiary") else the part's remembered format.
  - How much should Thales write: Coach / Structure / Draft, using
    `offeredModes` (setting ceiling, sources rule, disabled reasons). Preselected
    from the part's remembered mode; new parts Coach.
  - Cost line "Up to N credits · Goes to the AI column of <part>, never into
    your text", Cancel, and a run button labeled by mode.
- Running writes to the part's `aiContent` through the existing drafting path
  (same holds, gate, appendix, critique availability). It opens the Draft panel
  on that part. The chat posts a short "Done" line; it never echoes the drafted
  prose into the chat.
- "Write my whole paper" keeps the current refusal and handoff.

## Calls made during the builder check (not discussed with the student; check these)

- **Chapters always have a part.** Migration creates a "Chapter opening" part
  under every existing section (not only ones with content), carrying all of its
  content. New custom chapters also start with one. A chapter with zero parts
  (last one deleted) shows "Add a part" and nothing else; chapters never hold
  writing themselves.
- **Briefs.** The outline call keeps writing one brief per chapter (no growth
  in call size). A migrated section's brief stays on the chapter. Parts start
  with their fixed `purpose`/`avoid` text and inherit the chapter brief as
  context. A part-level brief is generated only when the student asks for one
  on that part, as a paid action with its cost shown. "Add standard parts" is
  free (no AI call).
- **Reversible** means a working down-migration until the first part-level
  write. After that, fixes go forward only; no merge-back of parts.
- **Ticked but unread papers in the section card.** The card shows them under
  "Using:" with "Reading…" state. Coach can run immediately. Structure/Draft
  stay disabled with the reason "Waiting for 2 papers to finish reading" and
  enable when reading completes. No combined import+read+draft job.
- **Objectives** is not created by default; it appears in the "Add part" menu.
  **Hypotheses** is created only when the project's Question phase has a
  hypothesis filled in; otherwise it is in the "Add part" menu. No new
  "quantitative" field. `wordShare` is re-normalised over the parts that exist.
- **Ch2 theme parts and Ch4 question parts** are a snapshot at creation. A
  "Refresh from Synthesis" / "Refresh from questions" action offers to add parts
  for new themes or questions. It never deletes or renames parts that have text.

## Edge cases (decided)

- Results card when the student has no research question: search still works;
  adding papers works; Draft card explains Structure/Draft need sources.
- Paper import or reading fails for some ticked papers: the rest proceed; failed
  ones stay unticked with the reason.
- Out of credits mid-batch: stop, show what finished, nothing charged beyond
  the quote.
- Part deleted while its card is in chat history: card shows "Part removed".
- A chapter's last part is deleted: the chapter stays with no parts (student
  can add again).
- Two tabs open: last write wins, as today.

## Left to the builder

- Exact component structure, state management, and whether panel tabs live in
  the URL (`?panel=draft&part=…`) — but deep links must work.
- Schema migration details, as long as no data is lost and it is reversible.
- Prompt wording per format (must follow existing grounding and citation rules).
- Diagram rendering for the Conceptual Framework.
- How Question-phase content is reached from the panel.
- Test strategy, beyond: tests for every rule in "Rules that must survive",
  migration (no text lost), cited-only references, resize keyboard behaviour,
  deep links.
