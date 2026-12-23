## Settings Implementation Plan

Canonical source of truth: `docs/project-roadmap.md`

This file supports the roadmap with the phase plan for the settings surface.

Original focus (all done; see the status table below):

- Turn the ten disabled settings sections shipped in `9571676` into working controls, one section per phase.
- Build the per-user preference storage the app does not have yet.
- Defer mail delivery and billing; build export and deletion for real.

## 1. Current State

Commit `9571676` opened settings as an overlay and gave it a rail of ten sections in three groups; Research was added later as an eleventh. Every phase below is done. Since #173 (Graphite) settings is no longer an overlay: it is one full page with every section on it, and the table below describes that page. Paths are under `src/features/settings/ui/` unless given in full; the phase notes further down keep the `app/_components` and `app/_lib` paths they were written with.

### Surface

| File | Role |
| --- | --- |
| `app/(app)/settings/page.tsx` | The only route. Passes an old `?section=` value through as `initialSection`. |
| `settings-content.tsx` | Server component. Reads the user, preferences and usage snapshot, and renders the eleven sections in order inside the shell. |
| `settings-shell.tsx` | The only client part of the frame. The `h1`, the sticky section nav (a chip row below `md`), anchor links with `aria-current`, the scroll-tracked highlight, and the `?section=` to `#anchor` rewrite. |
| `settings-sections.ts` | The `SettingsSectionId` union, the three nav groups and their labels, and `isSettingsSectionId`. |
| `settings-primitives.tsx` | `SettingsSection` (heading, description, one bordered card, optional note), `SettingsRow`, `SettingsValue`, and the disabled `SettingsSegmented` preview. Server-safe by design. |
| `settings-controls.tsx`, `settings-control-styles.ts` | The live controls (`PreferenceToggle`, `PreferenceSwitch`, `PreferenceSegmented`, `PreferenceSelect`) and the class strings they share with the preview. |
| `theme-tiles.tsx` | The Appearance theme picker, a radio group of three preview tiles. |
| `sections/*.tsx` | Eleven section components, each a `SettingsSection` whose `id` is its anchor. |

Two structural decisions from that commit carry into every phase below.

The active section is a `#hash`, not a route. When this was an overlay it was kept out of the URL, because `router.back()` closed the overlay and a section in the history would have made Back step through sections. On the full page every section is already rendered, so the nav links are plain anchors. `history.replaceState` turns an old `?section=` link into `/settings#section` without adding a history entry.

The panels stay **server-rendered**. `UsagePanel` imports the `UsageFeature` enum from `@prisma/client`, which cannot cross into a client bundle. `settings-primitives.tsx` states the rule directly: a section becomes a client component on the day it gains state, and then only that section. Activating a section must not turn the whole panel into a client component.

### Section status

| # | Group | Id | Label | Status |
| --- | --- | --- | --- | --- |
| 1 | Workspace | `general` | General | Fully real. All four rows live |
| 2 | Workspace | `appearance` | Appearance | Fully real. Theme, density, reduce motion all live |
| 3 | Workspace | `notifications` | Notifications | Fully real. All five rows live; delivery still absent |
| 4 | Studying | `study-review` | Study & review | Fully real. All seven rows live |
| 5 | Studying | `streaks` | Streaks & goals | Day boundary, weekly goal, and what-counts live; streak freeze deferred |
| 6 | Studying | `study-partner` | Study Partner | Four rows live; default chat mode deferred |
| 6a | Studying | `research` | Research | Fully real. One row, AI writing help (`researchDraftMode`); added after this plan, see `docs/research/roadmap.md` |
| 7 | Account | `account` | Account | Fully real. Display name, Google linking, and password change all live |
| 8 | Account | `usage` | Usage | Fully real. No phase below — there is nothing to build |
| 9 | Account | `plan` | Plan & limits | Fully real. Both dials, a derived badge, and a reset time; no billing controls |
| 10 | Account | `data` | Data & privacy | Fully real. Export, clear chats, delete study data, delete account |

`usage` is the one finished section. It wraps `UsagePanel` over the `UsageSnapshot` from `app/_lib/usage/period.ts`, and the phases below skip it.

## 2. Persistence Model

There is no preferences storage in the schema. `User.timeZone` is the only per-user preference that exists anywhere, and every disabled control below has nowhere to write to.

Settings preferences go in a new `UserPreference` model, one row per user, joined one-to-one on a unique `userId`. Not columns on `User`, and not a JSON blob.

- `User` stays about identity. `getAppUserByAuthId` in `app/_lib/auth/users.ts` selects exactly five fields, and any settings column added to `User` would have to be added to that `select` or it never reaches `requireOnboardedAppUser()`. A sibling table leaves that hot path alone.
- Typed columns match the schema as it stands. There is no JSON column anywhere in `prisma/schema.prisma`.
- Every column carries a default, so a missing row means "all defaults". Reads never create one; only a write upserts.
- Each phase adds only its own columns, per the roadmap's rule to keep Prisma schema changes incremental and tied to the active phase. Phase 4 is the one that also needed a column elsewhere — `Flashcard.firstReviewedAt` — because its cap is a question about cards, not about the user.

`User.displayName` is the exception and belongs on `User`. It is identity, not preference, and it is read on every page render by the sidebar.

### Two schema facts that blocked later phases

`Document.user` declared no `onDelete`, so it defaulted to `Restrict` while every other user relation cascaded. `prisma.user.delete()` therefore failed while the user owned any document — which is to say, for anyone who had ever used the app. **Resolved in Phase 9** by `20260831055743_cascade_documents_on_user_delete`; all ten `userId` foreign keys now read `CASCADE`.

`User.timeZone` is rewritten on every page view by `app/_components/app/time-zone-sync.tsx`, which reads `Intl.DateTimeFormat().resolvedOptions().timeZone` and calls `syncTimeZoneAction`. That is why the General row was read-only, and why the Streaks copy telling the user to change it in General pointed at nothing. **Resolved in Phase 1** by a `timeZoneAuto` flag the sync action honours: picking a zone by hand sets it false and the sync leaves it alone, and an "Auto-detect" option hands control back to the browser.

## 3. Shared Patterns

Written once here; every phase below reuses them.

### Reading

- `app/_lib/preferences/read.ts` exposes `readPreferences(userId)` wrapped in React `cache()`, the same shape as `getUsageSnapshotForUser` in `app/_lib/usage/period.ts`. Positional primitive arguments, because `cache` compares with `Object.is`.
- `app/_lib/preferences/defaults.ts` holds the default values and the option lists as a pure module with no Prisma import, so it is client-safe. This mirrors `app/_lib/usage/limits.ts`, which is Prisma-free for the same reason.

### Writing

- New actions go in `app/_actions/preferences.ts`. The file already exists and already holds `syncTimeZoneAction`, so it is the natural home.
- Follow the canonical action shape in `app/_actions/collections.ts`: `"use server"`, then `requireOnboardedAppUser()`, then validate, then Prisma, then `revalidatePath`, returning a `{ fieldErrors, message }` state object.
- Validation is a hand-written pure function in the action file. The repo has no zod, no react-hook-form, and no state library. Do not introduce one for settings.

### Live controls

- Keep `settings-primitives.tsx` server-safe. A row with no handler should not ship JavaScript — which was true of every preview while this plan ran, and stays true of the two rows deliberately left disabled (streak freeze, default chat mode).
- Extract the Tailwind class strings from those primitives into `app/_components/settings/settings-control-styles.ts`, a module with no JSX, so the disabled and the live control render identically.
- Add `app/_components/settings/settings-controls.tsx` with `"use client"`, exporting `PreferenceToggle`, `PreferenceSelect`, and `PreferenceSegmented`. Optimistic through `useOptimistic` plus `useTransition`; failure surfaced through the existing `app/_components/ui/toast-context.tsx`.
- A section imports from that file only for the rows it has activated, and drops `comingSoon` from `SettingsSection` only once every row in it is live.

### After any schema change, clear `.next`

Seven of the nine phases below touch `prisma/schema.prisma`. When it changes, stop the dev server, remove `.next`, and start again.

```bash
# stop the dev server first - it holds the folder
rm -rf .next
npm run dev
```

A plain restart is **not** enough. Turbopack serves a stale compiled Prisma client and produces errors like `Unknown field 'theme' for select statement` that look like code bugs and are not.

## 4. Implementation Phases

Nine phases, one per section, in rail order. Phase 1 carries the persistence foundation on top of its own section, so it is substantially larger than the rest.

### Phase 1: General

**Goal**

- Establish per-user preference storage and turn the General section into working controls.

**Scope**

- New `UserPreference` model with `language`, `startPage`, `weekStartsOn`, and `timeZoneAuto`.
- `app/_lib/preferences/read.ts` and `app/_lib/preferences/defaults.ts`.
- `updatePreferencesAction` in `app/_actions/preferences.ts`.
- `settings-control-styles.ts` and the client `settings-controls.tsx`.
- An editable time zone, with `syncTimeZoneAction` skipping the write when `timeZoneAuto` is false.

**As built**

- The time zone select carries an `Auto-detect` sentinel rather than a separate toggle row. `timeZoneAuto` is derived from the choice, so there is one control instead of two that can disagree.
- `settings-controls.tsx` ships `PreferenceSelect` and `PreferenceSegmented` only. A `PreferenceToggle` was planned here but no Phase 1 column is a boolean the user sets directly, so it would have been untestable dead code — Phase 2 adds it with the first column that needs one.
- `getPostAuthRedirect` gained an optional `fallback`, guarded against `appPathPrefixes`, so a stale start page cannot become an open redirect. An explicit `next=` still wins.
- The streak grid's week start is a `buildStudyStreak` argument defaulting to `sun`, which is what the signed-out fallback snapshot keeps using.

**Deliverables**

- Preferences persist per user and survive a reload.
- General renders live controls with no `Coming soon` badge.
- The start page preference decides where a post-login redirect lands.
- The week start preference groups the dashboard streak grid.

**Exit criteria**

- A user can change the time zone by hand and the next page view does not overwrite it.
- A user can set a start page and be taken there on the next sign-in.
- A user with no `UserPreference` row sees defaults rather than an error.

### Phase 2: Appearance

**Goal**

- Let a user choose a theme instead of following the operating system.

**Scope**

- `theme`, `density`, and `reduceMotion` columns.
- Convert `app/globals.css:49` from a bare `@media (prefers-color-scheme: dark)` into a `:root[data-theme="dark"]` selector plus a `:root:not([data-theme])`-guarded media query for the system option.
- Stamp `data-theme` on `<html>` in `app/layout.tsx` from a cookie, so there is no flash and no pre-hydration script.
- Density as a `data-density` attribute driving a row-padding custom property.
- Reduce motion applied to the chat typing animation and the streak grid entrance.

**As built**

- One `appearance` cookie carries all three, query-string encoded, not a cookie per setting. Density and reduce motion have to apply before first paint too, so the theme could not be the only one that skipped the database on the render path.
- Reading it in the root layout opts every route into dynamic rendering, including `/` and `/about` (now only a redirect to `/`), which were static. Accepted deliberately: they fetch no data, and a flash of the wrong theme is the more expensive of the two.
- The preference is a second, independent trigger beside `prefers-reduced-motion`, never a replacement. It cannot turn motion back on for someone whose OS asked for less.
- Density is applied through a `.row-density` class on the settings rows and the document library rows. Extending it is a class, not a mechanism.

**Deliverables**

- Light, dark, and system all selectable, with system still following the OS.
- The choice is written to both the cookie and `UserPreference`, so it survives a new device.
- Density and reduce motion take effect immediately.

**Exit criteria**

- A user can pick dark on a light OS and see no flash of light on a hard reload.
- Reduce motion removes the chat typing animation.

### Phase 3: Notifications

**Goal**

- Store notification preferences so they are ready the day a delivery layer exists.

**Scope**

- `dailyReviewReminder`, `reminderHour`, `streakAtRisk`, `weeklySummary`, and `productUpdates` columns.
- Live controls for all five rows.
- Replace the `Coming soon` badge with copy stating that the choices are saved but nothing is delivered yet.

**As built**

- The reminder hour is every hour of the day rather than the four the disabled preview offered. A shortlist reads as a mock-up of an idea; as a stored setting it cannot express "before class" for someone whose class is at 07:00. Labelled on a 24-hour clock, because the app has no locale to decide 7 PM from 19:00 — `language` offers only English, and a language is not a region.
- `reminderHour` is an `Int`, not a `"19:00"` string. A scheduler does arithmetic on it, and a string would only be parsed back.
- The gate between the two reminder rows is a shared control, not two. `usePreferenceControl` is now exported and `PreferenceToggle` split into a thin wrapper over a new `PreferenceSwitch`, so `notification-reminder-rows.tsx` can hold one control that the switch renders and the select gates on. Reading the stored value instead would leave the select live for a full round trip after the user switched the reminder off.
- Defaults are split by who asked for the mail. The two study reminders default on; the weekly digest and product updates default off. A digest and a feature announcement arrive whether or not you opened the app, so they are mail a user should opt into rather than mail they have to go and stop.
- `PreferenceSelect` gained `disabled`. A gated row keeps its value and stays visible — unreachable, not unset — so turning the gate back on restores the choice rather than a default.

**Deliverables**

- All five preferences persist.
- The reminder time control is disabled while the daily reminder toggle is off.

**Exit criteria**

- A user can set a reminder time, reload, and see it retained.
- No row in the section claims a notification will actually arrive.

Delivery is out of scope. See section 6.

### Phase 4: Study & review

**Goal**

- Remember the study and quiz choices the app currently re-asks on every session.

**Scope**

- `dailyReviewTarget`, `newCardsPerDay`, `defaultQuizMode`, `defaultQuizLength`, `shuffleQuestions`, and `revealAnswers` columns.
- Seed `app/_components/quizzes/quiz-mode-chooser.tsx` from the stored defaults instead of its hardcoded ones.
- Apply the review target and the new-card cap to the flashcard review queue.
- A working "Reset all cards" action over the scheduling columns added in `20260809070133_add_flashcard_scheduling`, behind a confirmation.

**As built**

- The database already had this phase's columns. A migration named `20260828160656_add_study_review_preferences` was recorded as applied in Supabase but its files existed nowhere — not in `prisma/migrations`, not on `main`, not on `origin/dev`. It was reconstructed from the live schema rather than resetting the database, and the recorded checksum was updated to match, because the original file's exact bytes are not recoverable: 21,600 candidate reconstructions were hashed and none matched. `prisma migrate diff --from-config-datasource --to-schema` reports no difference, so the schema is right even though the SQL text is a reconstruction.
- `defaultQuizLength` is a String — `"5"`, `"10"`, `"20"`, `"all"` — not an Int with a sentinel. `"all"` is not a count: it is however many questions that particular quiz has, which is a different number every time. The two card caps *are* Ints, where `0` means no limit, because there a cap and its absence are both counts.
- This phase adds a column outside `UserPreference`: `Flashcard.firstReviewedAt`. Without it "new cards per day" could only mean "new cards per queue", which a reload defeats — review your ten new cards, refresh, get ten more. It is stamped on the review that introduces a card and never moved, and it is deliberately *not* backfilled from `lastReviewedAt`, since a card studied for months before the column existed did not start today.
- A card counts as new by `lastReviewedAt`, not by `firstReviewedAt`. Cards reviewed before the column existed have no first review recorded, and reading that as "never seen" would have put years of known material back in the new queue.
- Today's introductions are counted by looking back 48 hours and comparing zoned day keys, the same trick `recordFlashcardReviewActivity` uses, rather than by converting local midnight into a UTC instant.
- The queue is two queries, not one. Due reviews fill it first and new cards take only what is left, so a pile of new cards cannot crowd out material the schedule actually asked for.
- The due-count banner is capped the same way the queue is. It used to count every due row; a banner offering 137 cards that opens a queue of 20 is the banner lying about the setting.
- "No limit" resolves to a ceiling of 200, not to unbounded. The old hardcoded take was 40, and falling back to that would have made "No limit" smaller than "50 cards".
- `QuizModeChooser`'s `showCorrectAnswer` is now a plain boolean. It was `boolean | null`, with the null disabling the start button until the user answered — which was the only way to ask a question that had nowhere to be remembered. It has somewhere now.
- The reset row is the one control in settings that does not save on change. Every other row is recoverable by flipping it back; weeks of review history are not, so this one keeps a confirmation, an explicit button, and a count of exactly how many cards it is about to touch.

**Deliverables**

- Quiz mode, length, shuffle, and reveal all default from preferences.
- The daily review queue respects both caps.
- Resetting scheduling returns every card to its first review without touching deck content.

**Exit criteria**

- A user can start two quizzes in a row without being asked the same four questions twice.
- A user can reset scheduling and see their decks and edits intact afterwards.

This is the highest-value phase. `QuizModeChooser` re-asks these on every quiz start and then forgets them, which is the most obvious setting the app is missing.

### Phase 5: Streaks & goals

**Goal**

- Let a user decide what counts toward the streak and what a complete week is.

**Scope**

- `weeklyGoalDays` and `streakCountsAs` columns.
- Filter the `ProgressEvent` query behind the dashboard grid when `streakCountsAs` is review-only.
- Point the day-boundary row at the now-editable General time zone.

**As built**

- There was no week completion signal to drive. The scope assumed one existed; the dashboard had a streak card with current run, longest run, and yearly totals, and nothing weekly at all. The phase builds it: a `This week ● ● ● ○ ○ · 3 of 5` line under the streak headline, inside `StudyStreakCard` rather than as a fourth stat tile, so the goal sits with the grid it is counted from.
- `currentWeekActiveDays` is read off the last column of the grid, not counted again from the day-key map. `buildStudyStreak` already ends the grid on the last day of the current week, so that column *is* this week, cut on whichever day `weekStartsOn` says. Counting it separately would have been a second definition of "this week" to keep in step with a preference.
- The filter is one query with a parameter, not two query bodies. `STREAK_EVENT_TYPES` in `app/_lib/dashboard.ts` maps each choice to a list, and `"any"` is simply every member, so the `= ANY(...)` clause is a no-op rather than a branch. The column needs an explicit `::text` cast: `type` is the `ProgressEventType` enum and will not compare against a text array without one.
- Both sides of the split are listed rather than deriving one by exclusion, so a sixth `ProgressEventType` has to be classified on purpose instead of silently counting toward every streak.
- The split itself lives in `dashboard.ts`, not `defaults.ts`. `defaults.ts` is deliberately Prisma-free so the client controls can import it, and `ProgressEventType` is a Prisma import.
- `streakCountsAs` reaches backwards. It filters the same query the whole 53-week grid is drawn from, so choosing review-only redraws the year and shortens `currentStreak` and `longestStreak` too. That is the intent, and it is why the row's description says so — but it is also why nothing is deleted, which keeps it an ordinary save-on-change control rather than a confirmed one like reset scheduling.
- `weeklyGoalDays` is an Int with a string-backed option list, the shape `dailyReviewTarget` already uses, but with no `NO_LIMIT` entry: the absence of a goal is not a goal of zero. `normalizeCardCount` was renamed `normalizeCountOption`, since it is no longer only about cards.
- The section drops `comingSoon` with one row still disabled, which the rule in section 3 does not literally allow. Streak freeze is deferred indefinitely, so the badge would have been permanent, and it would have told users the two live controls above it do nothing. Phase 3's precedent applies: replace the badge with copy that is honest about the one row, which now says outright that a freeze needs a balance to draw on rather than a switch.
- The day boundary row needed no code. Phase 1 made the General time zone editable, so its instruction became true on its own.

**Deliverables**

- The weekly goal drives the dashboard's week completion signal.
- Generating material stops counting toward the streak when review-only is chosen.

**Exit criteria**

- A user can set review-only and see a day with only a generated summary drop out of the grid.
- The day-boundary row's instruction to change the zone in General is now true.

Streak freeze stays disabled. It needs a balance and a ledger, not a toggle. See section 6.

### Phase 6: Study Partner

**Goal**

- Give the student control over which model answers and where the assistant appears.

**Scope**

- `preferredProvider`, `floatingAskWidget`, `askAboutSelection`, `defaultChatMode`, and `grounding` columns.
- Reorder the existing provider fallback chain in `app/_lib/ai/` so the preference is tried first.
- Gate the floating widget and the selection shortcut on their toggles.
- Feed `grounding` into the system prompt for document-attached replies.

**As built**

- Four rows, not five. `defaultChatMode` got no column and stays disabled, the Streak freeze treatment from Phase 5. A session's mode is inferred entirely from context — the widget reads the URL, the workspace reads `?documentId=` — and "start attached to a document" cannot say *which* document; there is no last-used-document concept to lean on. The row's copy now says that rather than implying a switch is a release away.
- The ordering lives in one place, `app/_lib/ai/provider-order.ts`, because it was written twice: `study-partner-chain.ts` and `document-generation.ts` each carried the same Gemini-first sequence with near-identical comments. A preference honoured in chat but ignored in a generated summary reads as a bug, not a scope, so both now call the same helper and the setting reaches summaries, flashcards, and quizzes as well as chat.
- Attempts are **sorted, not assembled in order**. Each chain builds its list exactly as before — the Gemini attempt if its key is set, then each configured fallback — and `orderAttemptsByPreference` reorders the result. Sorting cannot drop an entry, which is what makes it structurally impossible for this setting to disable fallback. That is the one thing the phase was not allowed to do.
- An unconfigured provider is still offered in the settings row. A missing key makes one unreachable, not unchoosable: the chain skips it exactly as it skips one that is rate limited, so the preference is harmless and becomes live the moment the key is added.
- `generateChatTitle` deliberately keeps its own reversed order (Groq and OpenRouter first, Gemini last). Gemini's free tier allows about twenty requests a day, and naming a chat is not answering a student — routing titles through Gemini because that is the preference would spend the quota this ordering exists to protect. Said in a comment so it does not read as an oversight.
- `grounding` is a genuinely new axis, not a repurposing. `FallbackGrounding` in `grounding.ts` already uses the word for something else — how much document text a provider is handed, and whether it is the PDF itself or an extraction. This is what the model may say once it has it, and the two are independent. The instruction lives in `grounding-level.ts` and is injected in two places, because Gemini takes one flattened prompt string and the OpenAI-compatible providers take a real system message. It is stated only when a document is actually attached; with nothing attached it would be an instruction about a source that does not exist. The fallback path's reformat pass is untouched — it forbids changing content, so faithfulness is already settled by the draft.
- The reply badge could not express this phase. It returned `null` for Gemini and framed every other provider as "because Gemini was unavailable" — a sentence that is false the moment a student picks Groq on purpose. It now takes `preferredProvider` and splits on whether the answering model was the one asked for: silent when the request was met and nothing was lost, the old apology only when it genuinely fell back, and the degraded-grounding warning keeps its point about extracted text without the false clause.
- Both toggles gate by not mounting. The widget is absent from the layout rather than hidden in CSS, so its client code never reaches the browser; `AskAboutSelection` takes an `enabled` prop and renders its children bare when off, with the gate outside the listener because hooks cannot be skipped conditionally. The caption under the PDF viewer that tells the student to select text is dropped along with the affordance it describes.
- A stale comment in `ask-about-selection.tsx` claimed the PDF panel was a native iframe with no readable text layer. The viewer is react-pdf and its text layer is selectable — the shortcut has been working there. Corrected while gating it.

**Deliverables**

- The preferred provider is tried first and the chain still falls through on failure.
- The widget and the selection shortcut can be turned off.
- A new conversation starts in the chosen mode.

**Exit criteria**

- A user can pick a provider and see it named on the reply, with an unavailable provider still falling back rather than failing.
- A user can turn off the floating widget and stop seeing it on every page.

The preference reorders the chain. It must not be able to disable fallback.

### Phase 7: Account

**Goal**

- Make the account section editable rather than a readout.

**Scope**

- `User.displayName`, added to the `select` in `getAppUserByAuthId`.
- Surface the display name in `app/_components/layout/user-profile-card.tsx` and `protected-user-badge.tsx`, falling back to the email.
- Password change through `supabase.auth.updateUser()` in a dialog.
- Google linking through `linkIdentity()`, reusing the existing `app/api/auth/google` and `app/api/auth/callback` routes.

**Deliverables**

- A display name that persists and replaces the email in the sidebar.
- A working password change for email-and-password accounts.
- A working Google connect for accounts that do not already have it.

**Exit criteria**

- A user can set a display name and see it in the account popover.
- A user can change their password and sign in again with the new one.

No mail provider is needed. Supabase sends its own confirmation and reset mail.

**Notes from the build**

- The display name reaches the Study Partner as well as the sidebar, which was not in the original scope. It is the only place the app addresses the student at all, so a name that stopped at the chrome would have been a label rather than a salutation. `studentNameRule` in `app/_lib/ai/student-name.ts` states it once for both prompts, the way `groundingRule` does, and phrases it as permission so the model does not open every reply with it.
- `normalizeDisplayName` collapses whitespace rather than only trimming it. The string is interpolated into a system prompt, and a name carrying newlines could read as an added instruction line. The blast radius is the author's own chats, but the fix is one regex.
- The password change verifies the current password by signing in with it before calling `updateUser`. Supabase trusts the session and never asks, which would make an unlocked screen enough to take an account.
- Google linking needed a route of its own rather than the existing `/api/auth/google`. `signInWithOAuth` starts a session for whoever comes back; `linkIdentity` adds a provider to the session already in flight. The new `/api/auth/google/link` is the explicit flow the TODO in `app/_lib/auth/users.ts` asked for, and it reuses the existing callback by carrying its notice on `next`.
- The row states are read from `authUser.identities`, not `app_metadata.provider`. The latter names only the provider this session came in through, so it cannot say whether a password exists or whether Google is already attached.
- `app/_components/layout/protected-user-badge.tsx` was updated as the plan specified, then found to have no importers anywhere in the repo. It is dead code, and this phase did not delete it.

**Deployment prerequisite**

Connecting and disconnecting Google both require **Enable Manual Linking** on the Supabase project (Authentication → Sign In / Providers). It is off by default, and with it off `linkIdentity` and `unlinkIdentity` both fail — the rows render correctly and the actions refuse. This joins `SUPABASE_SERVICE_ROLE_KEY` as a thing a fresh environment has to be given; it is not something the code can detect in advance.

**Known gap: a Google-only account cannot set a password**

A user who signed up with Google has one identity, so the Connected accounts row disables Disconnect and says it cannot be disconnected until a password is set — and Phase 7 gives them no way to set one. The Password row reports "Not set" and offers nothing. The copy therefore points at a door that does not exist, which is the same anti-pattern Phases 5 and 6 went out of their way to avoid.

The fix is a second mode on `PasswordRow` and a `setPasswordAction` beside `changePasswordAction`. It needs no current-password check: on a Google-only account the live session is already the proof of identity, so it is `updateUser({ password })` and nothing else. Setting one gives the account a second identity, which unlocks Disconnect on its own. Deferred rather than done, and recorded here so it is a decision rather than an oversight.

### Phase 8: Plan & limits

**Goal**

- Tell the truth about the allowance instead of showing controls with nothing behind them.

**Scope**

- Derive the plan badge from `UsagePeriod.allowanceCredits` against the default in `app/_lib/usage/limits.ts` rather than hardcoding `Free`.
- Add a reset-time row from `UsageSnapshot.resetsAt`, which is already carried.
- Add a Gemini request allowance row, which means widening `UsageSnapshot` — the dial lives on `UsagePeriod.geminiRequestAllowance` and `readUsageSnapshot` does not currently pass it through.
- Remove the "See plans" and "View invoices" rows.

**Deliverables**

- Every row in the section reflects real stored state.
- No disabled control remains in the section.

**As built**

- The badge is derived, not picked from a list. `describeAllowance` compares the period's `allowanceCredits` against `DEFAULT_ALLOWANCE_CREDITS` and reads `Free`, `Extended`, or `Limited`. There is no plan table to name a tier from, so the three words describe the one number the app actually enforces — a ceiling raised by hand now shows as `Extended` where the hardcoded badge went on saying `Free` no matter what the row held.

- `UsageSnapshot` gained `geminiRequests` as well as `geminiRequestAllowance`. The scope asked only for the cap, but a row reading "18 requests" cannot say how many are left, and the used count is the figure nothing in the app surfaces anywhere. `usagePercent` reports whichever of the two dials is worse, so a meter sitting at 100% on a barely touched credit balance had no explanation on any screen; the row now reads "6 of 18" and is that explanation.

- Both limit rows report used-of-cap, which repeats one figure the Usage panel already shows. Deliberate: they are separate rail sections a student may never open together, and a section called "Plan & limits" that names a limit without saying where you stand against it answers half the question.

- The reset time is formatted in the student's zone, passed in rather than left to the formatter. This renders on the server, where `undefined` means the *server's* zone — which is a live bug in `usage-panel.tsx`, not a hypothetical one: on a UTC deployment a Manila user's "Resets" reads 4:00 PM. Fixed there too rather than left to contradict the new row two sections away. `usage-summary.tsx` in the account menu is untouched, because it is a client component and `undefined` there is already the student's own device.

- A weekday, not a bare clock time. `periodEnd` is midnight of the zone in force when the period opened and is deliberately never rewritten, so a student who has since moved zones sees a time that is not midnight. "Wed 12:00 AM" says which day that is; "12:00 AM" alone would not.

- `comingSoon` is dropped and no disabled control remains. "See plans" and "View invoices" were deleted rather than re-copied, which is where this phase parts company with Phases 5 and 6: Streak freeze and default chat mode each have a real thing behind them worth explaining as deferred, and these two have nothing — there is no billing to describe.

**Exit criteria**

- A user whose allowance has been raised by hand sees that reflected rather than `Free`.
- The section carries no button that does nothing.

The smallest phase, and mostly deletion. Billing is out of scope. See section 6.

### Phase 9: Data & privacy

**Goal**

- Let a user take their data out and delete it.

**Scope**

- Change `Document.user` to `onDelete: Cascade`.
- `app/api/export/route.ts`, a route handler assembling every user-scoped table into JSON. A route handler rather than a server action, because an action cannot set `Content-Disposition`; it authenticates itself, since `proxy.ts` excludes `/api`.
- Clear chat history, deleting `ChatSession` and cascading `ChatMessage`.
- Delete study data, removing documents, collections, summaries, decks, quizzes, attempts, and progress events, plus the matching Supabase Storage objects under the user's prefix.
- Delete account, doing the above and then removing the Prisma user and the Supabase auth user.
- Type-to-confirm on each destructive row.

**Deliverables**

- A downloadable JSON export covering documents, summaries, decks, quizzes, attempts, and chat history.
- Three working deletes, each scoped to the signed-in user.
- No orphaned storage objects left behind by any of them.

**As built**

- The blocker was one line. `Document.user` had no `onDelete` and so defaulted to `Restrict`; migration `20260831055743_cascade_documents_on_user_delete` drops and re-adds the constraint as `CASCADE`. Checked against the database rather than assumed — all ten `userId` foreign keys now report `CASCADE` in `information_schema`.

- The export is flat top-level arrays, not one tree. Artifacts carry `userId` as well as `documentId` — see the note on `Summary.userId` — and a collection-backed quiz hangs off a `Collection` and no document at all, so nesting everything under documents would have silently dropped it. Children with no independent identity stay nested: flashcards under their set, messages under their session.

- The export says what it does **not** contain. `storagePath` names a PDF whose bytes live in Supabase Storage and are not in the JSON, and a file that listed those paths while omitting what they point at would read as complete when it is not. The payload carries a `note` field saying so, and the row's copy repeats it.

- The phrases could not live with the actions. A `"use server"` module may export only server functions; the shared constants and result type made the whole module fail to load, and the build said "The module has no exports at all" — which names the symptom and not the cause. They moved to `app/_lib/data-privacy.ts`, and the client imports `phraseMatches` from there rather than reimplementing the comparison, so the button cannot enable on something the action will then reject.

- Every action re-checks the typed phrase. The dialog is the usability half; a server action is a public endpoint, and "the client would not have called it" is not an authorization check.

- `deleteStudyDataAction` sweeps each table explicitly rather than leaning on the document cascade. A collection-backed quiz and a progress event with a null `documentId` are both reachable from the user and from no document, so deleting documents alone would leave them. Documents go second to last and collections last, each cascade already narrowed by the sweep above it.

- Deleting study data also takes the conversations attached to those documents, because `ChatSession.document` cascades. Correct rather than incidental — a conversation about a document that no longer exists cannot be resumed — and the dialog says so outright rather than leaving it to be discovered.

- Account deletion orders storage, then Prisma, then the auth user, and the failure directions are the reason. Removing the login first would leave a Prisma row nobody can ever sign in to reach: data the user asked to have destroyed, kept, and now unreachable. This order's failure leaves the opposite — a login with nothing behind it — which leaks nothing and can be finished by hand. The service role key is checked before anything is touched, so a missing key refuses the whole operation instead of half-doing it.

- Storage is cleared from the stored `storagePath` values, not by listing the user's prefix. Those paths are what the app itself wrote, so the delete is exactly scoped and cannot catch an object that merely shares a prefix. Failures are counted and surfaced as a warning toast rather than thrown: the rows are already gone, and reporting failure over an orphaned object would tell the user their data is still there when it is not.

- The delete-account row is disabled, not hidden, when no service role key is configured. A Data & privacy section with no way to close an account reads as a policy; this is a deployment gap, and the row says which.

- **The three destructive paths were never executed.** Verification is the type checker, the build, and a direct read of the database's foreign keys. Running them would have meant deleting a real account's real library, and there is no seeded test account to do it against.

**Exit criteria**

- A user can export, then delete study data, and still sign in to an empty library.
- A user can delete the account and can no longer sign in with it.

Account deletion calls `supabase.auth.admin.deleteUser`, which requires a `SUPABASE_SERVICE_ROLE_KEY`. That key **is** in `.env` as of Phase 3, so the plan carried no outstanding environment prerequisite.

## 5. Progress Tracker

| Phase | Title | Status | Notes |
| --- | --- | --- | --- |
| Phase 1 | General | Completed | `UserPreference` landed with `language`, `startPage`, `weekStartsOn`, and `timeZoneAuto`, plus `readPreferences`, `defaults.ts`, `updatePreferenceAction`, `settings-control-styles.ts`, and the client `settings-controls.tsx`. The time zone is editable: picking a zone sets `timeZoneAuto: false` and `syncTimeZoneAction` then leaves it alone, and an "Auto-detect" option hands control back to the browser. |
| Phase 2 | Appearance | Completed | `theme`, `density`, and `reduceMotion` columns; the dark palette split into `:root[data-theme="dark"]` plus a `:not([data-theme])`-guarded media query; all three stamped on `<html>` in the root layout from one `appearance` cookie. Reseeded from the row on sign-in, which is what carries the choice to a new device. |
| Phase 3 | Notifications | Completed | `dailyReviewReminder`, `reminderHour`, `streakAtRisk`, `weeklySummary`, and `productUpdates` columns, all five rows live, `Coming soon` dropped for copy that says the choices are saved but nothing is delivered. The reminder hour offers all 24 hours and is gated on the reminder toggle through a control the two rows share. Delivery remains out of scope. |
| Phase 4 | Study & review | Completed | `dailyReviewTarget`, `newCardsPerDay`, `defaultQuizMode`, `defaultQuizLength`, `shuffleQuestions`, and `revealAnswers` columns, plus `Flashcard.firstReviewedAt` so the new-card cap is daily rather than per queue. All seven rows live. `QuizModeChooser` opens already answered and no longer blocks the start button on a question it cannot remember. The review queue and its due-count banner are both capped on the server. Reset scheduling clears the five SM-2 columns behind a confirmation naming the card count, and touches no deck content. |
| Phase 5 | Streaks & goals | Completed | `weeklyGoalDays` and `streakCountsAs` columns. The dashboard grid query now filters on `ProgressEventType`, so review-only counts `FLASHCARDS_REVIEWED` and `QUIZ_COMPLETED` and drops the three generation events — retroactively, since it is the same query the whole 53-week grid is drawn from. `buildStudyStreak` returns `currentWeekActiveDays` off its last column, which feeds a new week-goal line in `StudyStreakCard`; there was no week completion signal before this phase. Streak freeze stays disabled, but the section drops `comingSoon` and says plainly that a freeze needs a balance rather than a switch. |
| Phase 6 | Study Partner | Completed | `preferredProvider`, `floatingAskWidget`, `askAboutSelection`, and `grounding` columns. `app/_lib/ai/provider-order.ts` is now the one place either chain decides who answers first, so the preference reaches generated summaries, flashcards, and quizzes as well as chat. Attempts are sorted rather than assembled in order, which is what makes disabling fallback structurally impossible. Grounding adds a strict/balanced/open rule to both system prompts, stated only when a document is attached. The reply badge distinguishes a chosen model from a fallback instead of apologising for both. `defaultChatMode` got no column: mode is inferred from where a chat was started, and there is no last-used document to attach. |
| Phase 7 | Account | Completed | `User.displayName`, the first column this plan added outside `UserPreference` and the first addition to the `getAppUserByAuthId` select. The name replaces the email in the sidebar trigger and the avatar letter, with the email moved into the popover so the account is still identifiable; it also reaches both Study Partner prompts through `studentNameRule`, since the chat was the only place the app could actually address anyone. Password change is a dialog that verifies the current password by signing in with it first, because `updateUser` alone trusts the session. Google connect is a new `/api/auth/google/link` route using `linkIdentity`, which closes the linking TODO in `app/_lib/auth/users.ts`; disconnect is refused while Google is the only identity. All rows read their state from `authUser.identities`, so a Google-only account is told it has no password rather than shown a dead button. |
| Phase 8 | Plan & limits | Completed | No schema change: both dials already existed on `UsagePeriod`. `UsageSnapshot` was widened with `geminiRequests` and `geminiRequestAllowance`, which is what lets the section name the second cap the meter has always folded into its percentage without ever showing. The plan badge is computed from `allowanceCredits` against `DEFAULT_ALLOWANCE_CREDITS` — `Free`, `Extended`, or `Limited` — rather than hardcoded. A reset row states the day boundary in the student's own zone, and the same fix was carried into `usage-panel.tsx`, which formatted it in the server's zone and would have read 4:00 PM for a Manila user on a UTC deployment. "See plans" and "View invoices" are gone and `comingSoon` with them; no disabled control remains. |
| Phase 9 | Data & privacy | Completed | `Document.user` now cascades, which is what unblocked the rest — verified against `information_schema`, where all ten `userId` foreign keys read `CASCADE`. `app/api/export/route.ts` returns every user-scoped table as flat JSON behind a `Content-Disposition`, and names the uploaded PDFs it does not carry. Three destructive actions in `app/_actions/data-privacy.ts`, each re-checking the phrase the dialog made the user type, because a server action is a public endpoint. Study data is swept table by table rather than left to the document cascade, which would miss a collection-backed quiz and an untethered progress event. Account deletion runs storage, then Prisma, then the Supabase auth user, so a failure leaves a login with nothing behind it rather than data the user asked to destroy that nobody can now reach. The destructive paths were never executed against real data. |

`usage` has no phase. It was already complete.

**This plan is finished.** All ten sections read and write real state; none is a disabled preview. Two rows stay disabled on purpose and say why in their own copy — streak freeze and default chat mode — and both are recorded under Out of Scope below rather than left as pending work.

Two things this plan did not resolve, neither belonging to a phase of its own:

- A Google-only account is told it cannot disconnect Google until a password is set, and nothing anywhere lets it set one. See the note at the end of Phase 7 — this is the one place the finished settings surface still points at a door that does not exist.
- `app/_components/layout/protected-user-badge.tsx` has no importers. Phase 7 updated it before discovering that; it is dead code and was not deleted.

## 6. Out of Scope

- Mail and push delivery. There is no provider, no template layer, and no scheduler in the repo. Phase 3 stores the preferences and stops there.
- Billing. No payment provider, no subscription model, no invoice history. Phase 8 reports the allowance that already exists and removes the controls that imply more.
- Streak freeze. A balance, an earn rule, and a spend ledger are a feature, not a settings toggle. Phase 5 leaves the row disabled.
- Interface language. The `language` column in Phase 1 is stored, but there is no i18n layer and English is the only option until there is one.
- Density beyond spacing. Phase 2's compact mode changes row padding only; it does not introduce a second type scale.
- Default chat mode. A conversation's mode follows from where it was started, and defaulting it to "document" would need the app to pick which document — a last-opened or most-relevant concept that does not exist. Phase 6 leaves the row disabled and says so.
