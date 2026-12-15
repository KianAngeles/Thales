# Weekly usage in Settings — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Settings' usage card shows the last 7 local days as stacked bars split into the four existing groups, plus the week's top group.

**Architecture:** A pure function turns per-day, per-feature credit sums into seven rows using the existing `featureGroups` mapping (moved to a shared domain file). One server query reads the sums. A small server component renders the bars with an accessible table.

**Tech Stack:** Next.js 16, React, Prisma, Tailwind v4, Vitest + Testing Library.

**Spec:** `docs/superpowers/specs/2026-12-15-weekly-usage-design.md`

## Global Constraints

- Source of truth: settled `UsageEntry.actualCredits`, the same rule today's card uses, so today's row equals today's card.
- Days are the student's local days (`UsagePeriod.dayKey`), oldest first, today last; a day with no period or no entries shows 0.
- Group labels (exact, from today's card): `Research writing`, `Chat replies`, `Summaries, flashcards and quizzes`, `Source cards, citations and synthesis`.
- Copy (exact): section heading `Last 7 days`; today's row label ends `(today)`; summary `Most of this week: <group> (<n>%)`, hidden when the week's total is 0; percentages rounded to whole numbers.
- One database query. No schema change. No model call. Graphite tokens only; works at 390px; keyboard focus on a bar shows its four numbers.
- Branch `feat/weekly-usage` from up-to-date `main`. Don't deploy.

## Review Focus

1. **Today's row vs today's card**: same number for the same data (Task 1 test).
2. **Days with no usage period** (student didn't use Thales that day): a 0 row, still 7 rows (Task 1 test).
3. **Time zone near midnight**: an entry at 23:30 local lands on that local day, not the UTC day (Task 2 test using `dayKey`).
4. **Unsettled or failed entries** (reserved, released): never counted (Task 2 test).
5. **A new UsageFeature added later**: must map to a group or the type check fails (keep `Record<UsageFeature, UsageGroup>`).

---

### Task 1: The weekly numbers (pure)

**Files:**
- Create: `src/features/usage/domain/usage-groups.ts` (move `UsageGroup`, `featureGroups`, `groupLabels` here from `ui/usage-panel.tsx`; the panel imports them)
- Create: `src/features/usage/domain/weekly-usage.ts`
- Test: `test/usage-weekly.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export type WeeklyUsageRow = { dayKey: string; isToday: boolean; total: number; groups: Record<UsageGroup, number> };
  export type WeeklyUsage = { rows: WeeklyUsageRow[]; total: number; top: { group: UsageGroup; label: string; percent: number } | null };
  export function lastSevenDayKeys(todayKey: string): string[]; // oldest first, ends with todayKey
  export function buildWeeklyUsage(todayKey: string, sums: readonly { dayKey: string; feature: UsageFeature; credits: number }[]): WeeklyUsage;
  ```
- Ties for top group go to the label order in `groupLabels`.

- [ ] **Step 1: Failing tests:** `lastSevenDayKeys("2026-03-01")` crosses the month (`2026-02-23` … `2026-03-01`); empty sums → 7 zero rows, `top` null; CHAT 60 + RESEARCH_SOURCE_CARD 40 on one day → that row's groups and total 100, `top` = Chat replies 60%; sums outside the 7 days ignored; today's row totals equal a direct sum for that day; tie → first in label order.
- [ ] **Step 2: Run, confirm fail** (`npx vitest run test/usage-weekly.test.ts`). **Step 3: Implement. Step 4: Run, confirm pass.**
- [ ] **Step 5: Commit** `feat(usage): weekly usage numbers`.

---

### Task 2: Reading the sums

**Files:**
- Modify: `src/features/usage/server/period.ts` (or a new `server/weekly.ts` beside it)
- Test: `test/usage-weekly-query.test.ts`

**Interfaces:**
- Produces: `export async function readWeeklyUsage(userId: string, timeZone: string, now?: Date): Promise<WeeklyUsage>` — one `groupBy` (or raw SQL) over the user's settled entries joined to their periods whose `dayKey` is in `lastSevenDayKeys(today)`, summing `actualCredits` by `dayKey` and `feature`; today's key from the same day-key helper `openPeriod` uses.

- [ ] **Step 1: Failing tests:** only settled entries counted (reserved/released ignored); entries from another user ignored; an entry whose period's `dayKey` is yesterday lands on yesterday even if its `createdAt` is today in UTC; a single query (spy).
- [ ] **Step 2: Run, confirm fail. Step 3: Implement. Step 4: Run, confirm pass.**
- [ ] **Step 5: Commit** `feat(usage): read the last seven days`.

---

### Task 3: The chart in Settings

**Files:**
- Create: `src/features/usage/ui/weekly-usage-chart.tsx`
- Modify: `src/features/usage/ui/usage-panel.tsx` and the Settings page that renders it (pass `readWeeklyUsage` result)
- Test: `test/usage-weekly-chart.test.tsx`

**Behaviour:** under today's breakdown: heading `Last 7 days`; one row per day (short weekday + date, `(today)` on the last), a horizontal stacked bar scaled to the week's largest day (a 0 day shows an empty track), the day's total at the end; a legend of the four groups; the summary line. Each bar is focusable with an `aria-label` listing its four numbers and a tooltip showing the same on hover/focus; a visually hidden table holds all numbers. Four Graphite tones for the groups (existing tokens only). At 390px rows keep one line; labels truncate before bars shrink below 40% width.

- [ ] **Step 1: Failing tests:** 7 rows, last labelled `(today)`; bar segment widths proportional to values (assert style widths); aria-label includes all four group numbers; summary text `Most of this week: Chat replies (60%)`; summary hidden at 0; hidden table present with the numbers.
- [ ] **Step 2: Run, confirm fail. Step 3: Implement. Step 4: Run, confirm pass.**
- [ ] **Step 5: Commit** `feat(usage): last 7 days in settings`.

---

### Task 4: Ship

- [ ] **Step 1:** `npm run typecheck && npm run lint && npm test && npm run build`; report the count (3,278 before).
- [ ] **Step 2:** superpowers:requesting-code-review on the diff; fix or justify findings.
- [ ] **Step 3: Browser check, free:** open Settings on the dev server; confirm today's row matches today's card, the week shows the recent test days' usage, keyboard focus on a bar shows its numbers, 390px fits. No paid calls.
- [ ] **Step 4:** open the PR, merge once CI passes, pull, keep the dev server on main. Report the test count.
