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
