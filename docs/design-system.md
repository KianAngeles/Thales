# Design System Notes

Canonical source of truth: `docs/project-roadmap.md`

This file supports the roadmap with design-specific working notes.

Current focus:

- premium academic palette and spacing tokens are now implemented in `app/globals.css`
- shared primitives exist for buttons, badges, cards, inputs, textareas, and empty states
- light and dark mode styling currently follows system preference across marketing, auth, and app shells
- auth surfaces now support a conditional popup-based Google entry state and a matching onboarding card flow without changing the existing visual system
- document surfaces now include real collection cards, editable source forms, PDF upload cards, persisted summary cards, flashcard generation/review cards, attachment metadata, and loading/not-found states within the existing app shell language
- the protected quiz surface now extends the same language with scored result cards, multiple-choice answer states, and saved-attempt navigation without introducing a second visual system
- the protected dashboard now uses the same visual language to organize resume-state hero content, recent document cards, saved output cards, and next-step guidance without placeholder-only sections
- the new study-partner surfaces reuse the same card, badge, and form language for both standalone chat and document-attached chat, with explicit mode labels so general help and grounded help never blur together
- the dashboard now also includes lightweight progress widgets, recent activity cards, and output-coverage summaries that extend the same visual system instead of introducing analytics-specific chrome

Research writing feedback follows the two-column editor as a separate inline section, keeping critique distinct from both student writing and AI-authored text. Reuse the existing typography, semantic status colors, `Button`, `Spinner`, `SectionProse`, and `SourceChip`; this pattern introduces no new visual identity or tokens.

Critique reviews saved writing only. Explain when saving is required, label reports that refer to an earlier version, and identify excluded source cards with their exclusion reasons. Show the reviewed evidence scope and its limits alongside results so feedback never implies verification beyond the sources actually checked.

Citation insertion uses an inline selector in Write view, with author/year/title search and full titles to distinguish sources. Offer existing project sources only; direct missing-source cases to Sources. Insert the stable `[@id]` marker at the caret or after selected words without replacing writing, retain explicit Save, and restore writing focus on insertion, Escape, or cancel. Explain that citing a source neither assigns it to the section nor verifies its claims. Reuse existing controls and tokens.
