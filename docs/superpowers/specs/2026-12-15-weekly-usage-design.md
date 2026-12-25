# Weekly usage in Settings — Short design

**Status:** approved 2026-12-15 · **Owner:** kian

**Why:** students should see where their credits go over a normal week (e.g. chat vs reading papers), not only today.

**Current state:** every AI call is stored as a `UsageEntry` (feature, `actualCredits`, period); each local day is a `UsagePeriod` (`dayKey`). Settings' usage card (`usage-panel.tsx`) shows today split into four groups via `featureGroups`.

**Goals:** last 7 local days, per day, split into the same four groups, plus the week's top group. **Non-goals:** per-chat or per-project costs; a weekly limit; changing the daily allowance; a separate page; the sidebar meter. **Anti-goals:** a slow Settings page; a number that disagrees with today's card.

**Approaches:** (chosen) a section in the existing Settings usage card; (rejected) a separate page, which splits the same information; (rejected) the sidebar meter, which crowds every page.

**Design:**
- Section `Last 7 days` under today's breakdown: one horizontal stacked bar per local day (oldest first, today last and marked `(today)`), segments in the four groups (`Research writing`, `Chat replies`, `Summaries, flashcards and quizzes`, `Source cards, citations and synthesis`), each day's total at the end. Days with no record show 0.
- Summary line: `Most of this week: <group> (<n>%)`; hidden when the week's total is 0.
- Numbers come from settled entries' `actualCredits` (the same source as today's card, so today's row equals today's card).
- Hover or keyboard focus on a bar shows the day's four numbers; a visually hidden table carries the same data for screen readers.
- One query: the user's entries from the last 7 local days (by `UsagePeriod.dayKey`), grouped by day and feature. Graphite tokens only; works at 390px.

**Left to the builder:** chart markup (plain divs or SVG), bar scale (relative to the week's largest day).
