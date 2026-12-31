# Handoff — 7 August 2026, last updated 3 December 2026

Written at a device switch. Start here. §1 is the newest state; the sections
below it are older entries kept for the history they carry.

---

## 0. Read this first

### `.env` does not travel with the repo

`.gitignore` excludes `.env*`, so **the new machine will not have any API keys**.
Copy `.env` across by hand (USB, password manager, whatever you use — do not
commit it). Without these three keys the app looks fine and silently loses most
of its resilience:

| Key                  | What breaks without it                                            |
| -------------------- | ----------------------------------------------------------------- |
| `GEMINI_API_KEY`     | Everything AI. Also the only model that can read a PDF directly.    |
| `GROQ_API_KEY`       | First fallback. Without it you are back to "Gemini or nothing".     |
| `OPENROUTER_API_KEY` | Second fallback. Off until a model is also set, see below.          |

#### Check for a space before the `=` in `.env`

As of 24 August 2026 the local `.env` has `GROQ_API_KEY =` and
`OPENROUTER_API_KEY =` — **with a space before the equals sign**. dotenv reads
those as variables literally named `"GROQ_API_KEY "` and `"OPENROUTER_API_KEY "`,
so `process.env.GROQ_API_KEY` is `undefined`, `getGroqProvider()` and
`getOpenRouterProvider()` both return `null`, and **every request goes to Gemini
or fails**. Nothing logs a warning; the app just behaves as though the two
fallbacks were never configured.

Delete the space on both lines. It also matters for usage metering: with only
Gemini reachable, its request limits (60 a day for each student) can stop you
before the credit allowance does.

Also needed, and already in `.env`: `DATABASE_URL`, `DIRECT_URL`,
`NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`,
`SUPABASE_SERVICE_ROLE_KEY`, `NEXT_PUBLIC_ENABLE_GOOGLE_AUTH`.

Optional model overrides (sensible defaults are in the code, for Gemini
`gemini-3.5-flash-lite` everywhere; `lib/ai/gemini/model.ts` picks the request
settings from the model's name):
`GEMINI_CHAT_MODEL`, `GROQ_CHAT_MODEL`, `GROQ_STRUCTURED_MODEL`,
`OPENROUTER_CHAT_MODEL`, `OPENROUTER_STRUCTURED_MODEL`.

Optional limits on Google's free AI, whole numbers: `GEMINI_DAILY_REQUESTS` (450,
for everyone together), `GEMINI_STUDENT_REQUESTS` (40, for each student) and
`GEMINI_SCANNED_RESERVE` (30, the day's last ones, only for scanned PDFs). A
wrong value is logged and the default is used. The reserve must be lower than
the day. If it isn't, that is logged and only the reserve is lowered: to its
default if that is below the day, else to 0. Google itself allows this key 500 a
day, 15 a minute and 250,000 tokens a minute.

OpenRouter has no default model. It is used, and offered in Settings, only when
one of its two model settings is set; if only one is, it does both jobs.

### After any schema change, clearing `.next` is mandatory

This bit repeatedly during the session. When `prisma/schema.prisma` changes:

```bash
# stop the dev server first — it holds the folder
rm -rf .next
npm run dev
```

A plain restart is **not** enough. Turbopack serves a stale compiled Prisma
client and you get errors like `Unknown field 'provider' for select statement`
that look like code bugs and are not.

### `npm audit` is not in CI's PR gate — it is a daily alert

Since 9 October 2026, `.github/workflows/dependency-audit.yml` runs
`npm audit --omit=dev --audit-level=high` in two places:
- **On a PR or push that changes `package.json` or `package-lock.json`.** A
  failure there makes that PR red.
- **Daily against `main`.** A failure there opens an issue labelled
  `dependency-audit`, assigned to the owner. It is commented on every day the
  audit stays red, and closed by the first clean run.

It used to run on every PR, so an advisory published overnight turned
unrelated PRs red (#125, #129). Dependabot security alerts and fixes are on
too.

To check that the alert still reaches you, run the workflow by hand with
**test_alert** ticked. That opens the issue. A normal run then closes it.

---

## 0b. Graphite design — stages 1–8, done 3 December 2026

The whole app now uses the Graphite look: monochrome, flat, hairline borders,
one type family. The prototypes it was built from live in
`build/graphite-prototypes/` on the machine that did the work; `build/` is
never committed, so treat this section as the record.

### Tokens (`app/globals.css`)

- **Colour.** Grounds `background`, `sidebar`, `surface`, `surface-2`,
  `active`; lines `border`, `border-strong`, `border-stronger`; text
  `foreground`, `body`, `muted`, `faint`, `disabled`; `primary` /
  `primary-strong` / `on-primary` for the one main action on a screen;
  `warning` (amber), the only colour, for warnings and errors and nothing
  else, with one exception: `--brand-ribbon`, the ribbon in the logo;
  `scrim` behind overlays; `ring` for focus. Light is the inverse of
  dark under the same names. `faint`, `warning` and `ring` were darkened from
  the prototype values so text clears 4.5:1, and the focus ring 3:1, on every
  ground they actually sit on.
- **Type scale.** `text-label` 11, `text-meta` 12, `text-ui` 13 (the base),
  `text-reading` 14, `text-title` 18, `text-figure` 22. Geist and Geist Mono
  only; no display face.
- **Radii.** `rounded-row` 6, `rounded-control` 8, `rounded-panel` 10,
  `rounded-card` 12, `rounded-dialog` 16.
- **Rules.** No gradients. No shadows except on layers that float (menus,
  dialogs, toasts, the floating helper, the composer popover), which use
  `shadow-[var(--shadow)]`. No uppercase eyebrows. `primary` is never a
  decorative tint.
- **Theme and motion.** `data-theme` on `<html>` (no attribute = follow the
  system); reduced motion is the OS setting or `data-reduce-motion="true"`
  from Settings → Appearance. Either one makes every transition and animation
  instant except spinners.
- **Removed in stage 8:** the pre-Graphite aliases `surface-strong`, `accent`,
  `success`, `error`, `shadow-soft*`, `font-serif` / `font-display`, and the
  classes `.grid-fade` and `.lift-card`. Nothing referred to them any more.

### Navigation and redirects

Sections are now Home, Library, Study and Research, with chats reached from
New chat and the recent-chats list (`/study-partner`). The old index
pages redirect permanently (`next.config.ts`, query string kept):
`/dashboard` → `/home`, `/documents` → `/library`, and `/flashcards`,
`/quizzes` → `/study` unless the URL carries `?set=` (opening one deck or
quiz stays on its own page). `/documents/[id]`, `/flashcards/review` and
`/quizzes/weak-spots` did not move. The stored start-page values
(`dashboard`, `documents`, `study-partner`) are unchanged; only their labels
changed.

### The shared sidebar (`src/ui/layout/app-sidebar.tsx`)

One sidebar for every signed-in page: New chat, the four sections with
counts, recent chats, and the account menu (Settings, Sign out). At `lg` and up it is
220px, collapsible to 60px; below `lg` it is a top bar with a Menu button that
opens it as a drawer (Escape or the button closes it and returns focus to
Menu). Settings is a full page, `/settings`, in the same shell; the account
menu's Settings item links there.

### The Settings page (`src/features/settings/ui/`)

All eleven sections are on one page. `settings-shell.tsx` (the only client
part of the frame) draws the `h1`, a sticky 190px section nav grouped
Workspace / Studying / Account, and a 700px content column. From `md` the
two together are capped at 930px (190 + 40 gap + 700) and centred in the
main column, so a wide window gets even margins. Below `md` the nav is a
sticky row of chips that scrolls sideways. Each section is an anchor
(`/settings#appearance`); the ids and groups live in `settings-sections.ts`.
The nav highlights the section scrolled to, or the one clicked until the
reader scrolls again. An old `?section=` link scrolls to that section and
the address is rewritten to the `#anchor` form. Each section is a heading,
one line of description, then one bordered card of `SettingsRow`s
(`settings-primitives.tsx`); Appearance puts `ThemeTiles` (a radio group)
above its card and Usage is its own card (`usage-panel.tsx`). The pop-up and
its `@modal` slot were removed in #173, so there is no parallel or
intercepting route left in `app/(app)`.

### Focus-mode screens

Flashcard review (`flashcard-review-session.tsx`) and taking a quiz
(`quiz-focus-shell.tsx`) cover the whole window with no sidebar: a sticky
header with close (back to Study), the title (the page's `h1`) and progress.
A quiz runs in either layout, One at a time or All questions; switching
inside a quiz is local to that run and never touches the saved default.

### Phone and accessibility rules worth keeping

- On touch screens every control gets a 44×44 hit area without changing its
  drawn size (`@media (pointer: coarse)` in `globals.css`; text fields are
  44px tall). A link that truncates clips that box, so it pads itself with
  `pointer-coarse:py-3.5 pointer-coarse:-my-3.5` instead.
- `main` has 96px of bottom padding below `lg` so the floating helper button
  never covers the last control; full-height pages cancel it (`-mb-24`).
- The viewport uses `interactive-widget=resizes-content`, so the chat composer
  stays above the Android keyboard.
- Every focusable element shows a ring: components draw their own, and a
  base-layer `:focus-visible` outline catches the rest.

### Shown in the prototypes, not built

- A library suggestion card in chat ("you have a document about this").
- Page references on chat replies (jump to page 12 of the PDF).
- "Ask Thales about this card" from flashcard review.
- Flagging a flashcard during review.
- PDF thumbnails in Library.
- A per-document "Review missed questions".
- A weekly breakdown in usage.
- Review timing (time per card / session length).

---

## 1. Research Workspace — R0–R7 built

**Phase 13 (Research Workspace) is built through R7.** The M1 release gate
was met on a real account on 18 September 2026 within the scope recorded in
`testing.md` §6. R4's partial pass on 21 September 2026 is recorded in §6a.
R5 verification finished on 22 November 2026. **M2 — Plan and defend your
paper** landed with R6 on 22 November 2026. **M3 — Scholar search** landed
with R7 on 23 November 2026. The signed-in M2 release-candidate acceptance
check is still to be done. For open usage work, see §4b. The plan lives in
`docs/research/` — `roadmap.md` is the phase spec, `architecture.md` §3 is the
budget argument everything downstream obeys, `data-model.md` §6 lists the SQL
Prisma cannot express, `testing.md` §7 says how that SQL is verified.

### What is built

| Phase | State | Proof |
| --- | --- | --- |
| R0 | Done | `model ResearchProject`; `/research` library with create, rename, archive, delete; workspace shell with six phase tabs behind `?tab=`; sidebar entry; dashboard card; account export and study-data delete |
| R1 | Done | `server/question-coach.ts` at ADVICE level behind `runMetered`; §8 bare author-year backstop; candidates with trade-offs; save-and-edit question form; coach run cached on `coachOutput`/`coachGeneratedAt` |
| R2 | Done | `ResearchSource` + `ResearchNote`; derived access tier; cached source cards; notes; Sources tab; `/research/[projectId]/sources/[sourceId]` |
| R3 | Done | `ResearchArtifact` + project chat; literature matrix, coverage warnings and staleness as pure derivations at zero AI cost; one metered Synthesize run producing themes, contradictions and a gap analysis; citation closure in `citation-validation.ts` |
| R4 | Done, **manually verified 21 Sept 2026 — partially** | `ResearchSection` + `SectionSources` + `ResearchNote.sectionId`; free template skeleton via `createMany`; one metered call for every brief, single-brief regeneration (since D11 grounded on the section's assigned sources only); cross-project assignment rejection; methodology guidance; word targets. The Definition of Done was driven on a real account and met **apart from its assignment clause** — three sources onto one section, never all eleven across the outline. Four issues filed — #107, #108, #109, #110 — all closed by 1 October 2026. That clause, note filing, the generic no-synthesis path and a dark-mode walk were not covered (`testing.md` §6a) |
| R5 | Built, verification finished 22 November 2026 | The R5 migration: `DraftAssistMode`; `studentContent`, `aiContent`, `assistMode` (default `COACH`) and `aiFirstUsedAt` on `ResearchSection`; `UserPreference.researchDraftMode` (default `"assisted"`, renamed `"up_to_draft"` by R5-2's migration); `ProgressEventType.RESEARCH_SECTION_DRAFTED`, classified under the streak's "any" per D6. Applied 9 Oct 2026 — existing sections came out `COACH`, empty and unstamped. `domain/assist-mode.ts`: which modes a preference permits (`coach_only` → Coach; `up_to_structure` → Coach and Structure; `up_to_draft` → all three), Structure and Draft disabled on a section with no assigned source, an unknown value read as `coach_only`. Plus the D4 amendment: the values renamed from `coach` / `off` / `assisted` by migration `rename_research_draft_mode_values`, `PREFERENCE_DEFAULTS.researchDraftMode` and the strict `normalizeResearchDraftMode`. Mutation-checked. R5-3: `researchDraftMode` read and saved, and a Research settings section with the "AI writing help" row. R5-4: `server/drafting.ts` (one section, its own sources, Coach through the #107 contract), `server/section-draft.ts` (the one writer), `actions/draft.ts` (the gate, before metering), and the provenance trigger owning `aiFirstUsedAt` and the D12 high-water mark `aiStrongestMode`. R5-5: stable `[@sourceId]` citations. R5-6: critique, read-only by construction. R5-8: the Draft tab's section editor. R5-9: the assist-mode picker and AI content block. R5-10 (12 November 2026): the critique panel is reachable below the Draft editor, reads saved student writing, renders source-linked feedback, provider/coverage labels and named source exclusions, and marks comments outdated after edits; another-tab text changes are refused before spending. Component/action tests cover pending, errors, empty and unsaved text, citations, and unchanged writing columns. Browser verification passed on 22 November 2026. R5-11 (12 November 2026): the citation picker searches project sources by author/year/title, inserts stable markers at the cursor without deleting selected words, and offers a Sources link when a source is missing. Insertion is local until Save; no AI text changes. Component tests cover these paths. R5-13 now records a draft event after each successfully persisted Structure/Draft generation and revalidates the dashboard, with best-effort bookkeeping. Coach and failed/refused runs are excluded. The R5-14 automated checks passed, and the signed-in localhost follow-up is recorded in `research/testing.md` §6 |
| R6 | Built 22 November 2026 | Review shows readiness and grouped, section-linked defense questions. Markdown exports the paper and references with an optional AI-use appendix. BibTeX is a separate download. The signed-in localhost pass checked a real gap in Review, APA 7 Markdown and historical Draft provenance from a Draft-to-Structure fixture. The release-candidate acceptance check is still to be done (`research/testing.md`, R6-12). |
| R7 | Built 23 November 2026 | Sources offers provider search, DOI and arXiv lookup, duplicate detection, import at the achievable access tier, and validated OA PDF fetching. Live OpenAlex and Crossref calls used an isolated integration database. The signed-in localhost pass imported a Crossref DOI and confirmed the duplicate badge. Deployment verification is still to be done (`research/testing.md`, R7-15). |

### Research workspace redesign (#158–#168)

- [#158](https://github.com/KianAngeles/Thales/pull/158) added the conversational
  landing composer. [#159](https://github.com/KianAngeles/Thales/pull/159) and
  [#160](https://github.com/KianAngeles/Thales/pull/160) shipped persistent
  per-project chats and the chat-first layout with phase navigation.
- [#163](https://github.com/KianAngeles/Thales/pull/163) and
  [#164](https://github.com/KianAngeles/Thales/pull/164) added the project
  context panel and citation click-through. [#165](https://github.com/KianAngeles/Thales/pull/165)
  added the Write-mode handoff card. [#166](https://github.com/KianAngeles/Thales/pull/166)
  capped the initial citation display at three chips per claim and resolved
  bare-number markers from the saved source pack.
- [#167](https://github.com/KianAngeles/Thales/pull/167) polished sidebar
  selection, project-chat rows, and the collapsed rail.
  [#168](https://github.com/KianAngeles/Thales/pull/168) shipped draft quotes,
  the Draft charge cap, and Coach on a plain section open. The same merge
  range includes session retry in #161 and tooling upkeep in #162.

**Integrity rules.** The model selects source markers. Only code resolves
them against the saved source pack and emits the citations. Chat can offer
a Write handoff and must never write into a paper section. Drafting runs in the
editor for one section at a time. Coach is the default and Draft requires
opt-in. Student text and AI text stay in separate fields.

### What R3-19 verified, and what it did not

The M1 manual pass (`testing.md` §6) ran on a real account with real providers
on 18 September 2026. **It was a partial pass.** Both halves are recorded here
because a checklist that looks complete is worse than one that admits a gap.

Verified live:

- The matrix renders 12 rows under the "NO AI — BUILT FROM YOUR SOURCE CARDS"
  badge; missing fields show "—" and nothing is invented.
- Coverage excludes the unread 12th source, by name.
- One Synthesize run produced 4 themes, contradictions with candidate
  explanations, and a gap analysis with a drafted justification.
- Every claim carries source chips, and the chips resolve to the correct source
  detail page. Zero claims were demoted to interpretations.
- The gap analysis genuinely cross-checked the saved research question.
- Chips resolved from stored `sourceIds` with no regeneration — credits
  unchanged across the check.
- **Staleness**: marking the 12th source `READ` produced "1 source added since
  this was generated." Themes, contradictions and gap were unchanged word for
  word, no spinner, credits unchanged. Nothing re-ran. This is the specific
  behaviour §6 names as the gate.

**Not run. Do not read the checklist as complete:**

- The account export check of `matchesResearchQuestion` true/false.
- Light and dark mode over the Synthesis tab.
- Scanned-PDF behaviour at add time — and note there is a possible spec/code
  mismatch here, unresolved. Worth starting from.
- Account deletion with a project present — the failure mode `Document.user`
  once caused.

### What the pass found, and what was done about it

Three defects, all fixed on `fix/research-r3-19-findings`. **All three had
passing unit tests while being wrong**, which is the reason they are written up
as known traps rather than just closed — see `grounding-and-citations.md` §8a
and `testing.md` §3a.

1. **A hole in the citation validator.** `theme.name` and
   `contradiction.summary` went through `.trim()` while every other generated
   string went through `validateProse`. On those two fields — the headline text
   a student reads first — §8 rule 5, the bare author-year backstop, was never
   consulted. A model could have emitted "Reyes (2021) and the attention
   debate" as a theme name and had it stored and rendered. The function's own
   docstring already promised this could not happen. This is an integrity fix,
   not a cosmetic one.
2. **Raw `[Sn]` markers reaching the student** in every prose field except the
   claim bullets.
3. **A sub-question coverage check that could never fire**, because a single
   word shared by the whole collection counted as full support.

### Eleven research migrations, all applied

`add_research_project`, `add_research_writing_usage_feature`,
`add_research_coach_output`, `add_research_source_and_note`,
`add_research_source_metadata_usage`, `add_research_artifact_and_chat`,
`add_research_card_partial_read`, `add_research_section`,
`add_research_section_draft`, `rename_research_draft_mode_values`, and
`add_research_draft_provenance`. The last is R5-4's: `aiContentMode`,
`aiPackSourceIds`, `aiStrongestMode`, and the `ResearchSection_ai_provenance`
trigger that owns `aiFirstUsedAt` and `aiStrongestMode`. 33 migrations in the
tree overall. `prisma migrate status` is clean (checked 12 October 2026, after
applying `add_research_draft_provenance`; the trigger is live and enabled).

**All of them are hand-written**, because no `shadowDatabaseUrl` is
configured — `prisma migrate dev` cannot generate one and `migrate diff
--from-migrations` fails outright (roadmap.md §12, risk 13, still open). Write
the SQL by hand, show it before applying, and run `prisma migrate status`
against `DIRECT_URL` afterwards.

### Budget before you test anything

Measured on a real account. Source cards run on Groq and OpenRouter;
synthesis and outline briefs were answered by `gemini-2.5-flash` on every run
on record (`UsageEntry.provider`). Anyone driving this feature manually should
plan against these:

| Thing | Measured cost |
| --- | --- |
| One source card (R3-19) | ~56 credits |
| One Synthesize run, 11 cards in the pack — 18 Sept 2026, before #121 turned Gemini thinking off | 317 credits |
| One Synthesize run, 12 cards in the pack — 8 Oct 2026 | **145 credits**, against a 275-credit hold |
| Regenerate all briefs, 3 of 4 sections rewritten — 8 Oct 2026 | **121 credits**, against a 294-credit hold |

- **The 8 October hold baseline ran high.** #101 (holds too small) closed on
  8 October 2026: #116 sizes a research hold from the prompt the run sends, and
  neither 8 October run was under-held. The gap has inverted — the hold is
  1.9–2.4x the charge, and the gate compares the *hold* with what is left, so a
  student with 200 credits remaining could be refused a 121-credit brief run.
  These are the measurements that opened **#126**. See **Usage holds** in §4b
  for the synthesis and drafting changes that followed.
- **Partial reads are the norm on free providers, not the exception.** 7 of 12
  normal-length papers required a partial read on Groq. If you are testing
  grounding quality and the cards look thin, that is why, and it is expected
  behaviour rather than a bug.
- **An 11-card pack measured 6,657 tokens against Groq's 8,000 cap** — about
  17% headroom. **13 or more sources gets refused.** The 25-source synthesis
  scope in D5 is not reachable on a free provider; it assumes a paid tier.
- Related, and closed 1 October 2026 by #120: **issue #95**, the 80k-vs-8K
  request-limit mismatch on flashcards, quizzes and summaries. Same root
  constraint, different surface — the general form of the problem the
  research pack works around locally.
- R4 measured the old under-estimate on a different feature — 189 credits
  against an 81-credit hold. See *R4 cost, measured* below.

### Follow-ups from the R3-19 pass — all closed

| # | What | Closed |
| --- | --- | --- |
| [#99](https://github.com/KianAngeles/Thales/issues/99) | Card generation fills required schema fields with boilerplate when the paper says nothing. This is what made the sub-question check blind, and what makes Theme 2 look like nine papers agreeing when it is one sentence copied nine times. The fix — fields carry only what the paper states, empty is a supported state — means regenerating every existing card, so it was deliberately not in the findings PR | 28 Sept 2026, #123 — cards built before it are flagged, not rewritten |
| [#100](https://github.com/KianAngeles/Thales/issues/100) | Duplicate-claim detection surfaced as a coverage warning | 1 Oct 2026, #119 |
| [#101](https://github.com/KianAngeles/Thales/issues/101) | The synthesis cost estimate being systematically low | 8 Oct 2026, by #116 and #121 and a live re-measurement; the inverse problem is #126 |
| [#95](https://github.com/KianAngeles/Thales/issues/95) | The 80k-vs-8K mismatch on flashcards, quizzes and summaries (pre-existing) | 1 Oct 2026, #120 |

### What the R4 pass verified, and what it did not

The Outline pass ran in the browser over two days, ending 21 September 2026,
on project `cmu14e6tn0000jkv8d99tlkqv` — free tier, though the brief runs were
answered by `gemini-2.5-flash`, not Groq. Full record in
`testing.md` §6a. Same discipline as R3-19 above: both halves, because a
checklist that looks complete is worse than one that admits a gap.

Verified live:

- The skeleton produced 4 IMRaD sections with word targets, 12,000 across 4,
  and **cost nothing**. Coverage flags named every unassigned section and
  source, and updated correctly when three sources were assigned to one
  section: 4 unsupported sections → "3 of 4", 12 unassigned sources → 9.
- That assignment persisted across a reload; the badge moved NO SOURCES →
  "3 sources".
- **11 qualifying sources across 4 sections fit — no refusal.** Note this is
  the pack brief generation sends, not an assignment result — nine of the
  eleven were unassigned at the time, and #108 is the proof the two are
  independent. Do not read them as one number.
- Mixed grounding reads correctly: Introduction and Discussion carry "What your
  sources contribute" with resolved chips, Methods carries Methodology Guidance
  badged PROCESS GUIDANCE with no chips, Results has no literature block, and
  no raw `[Sn]` appears anywhere.
- Reordering survived a full reload. A middle delete left numbering 1, 2, 3.
- Two sections both named "Appendix", created either side of a delete, got
  **distinct** briefs.
- A hand-edited brief survived regenerate-all: the dialog offered overwrite as
  an unchecked opt-in, said afterwards that the edit was left as it was, and it
  was. Single-section regenerate warns first.
- The brief editor locks citation chips against editing.
- Light mode is legible throughout.

**Not run. Do not read §6a as complete:**

- **The Definition of Done's own assignment clause** — "assigns their eleven
  sources across it". One section got three sources; the outline never reached
  full support, so nothing proved the coverage warning goes *silent* rather
  than merely counting down. Cheapest outstanding check R4 has, and it needs no
  new project.
- **Note filing** — the move-not-duplicate behaviour. The project had no notes,
  so "File notes" was disabled the whole time.
- **Section B, the generic path** — a project with source cards but no
  synthesis, where briefs must degrade to structural-only and say so. Needs a
  second project with its own PDFs.
- **A methodical dark-mode pass of the Outline tab.** Dark was the default for
  most of the run and nothing looked wrong, but it was never walked the way
  light mode was.

### The R4 finding worth reading before touching R5

Three of the four issues below are ordinary. One is not.

**Methodology guidance crosses from advising into deciding, and does it
nondeterministically** (#107). Same project, same inputs, two runs:

| Run 1 — wrong | Run 2 — right |
| --- | --- |
| "The study design will be correlational…" | "Choose a research design (e.g., cross-sectional, correlational)…" |
| "A convenience sampling method will be employed…" | "Select a sampling method…" |
| "Pearson correlation coefficients will be calculated…" | "Outline the statistical methods…" |

Run 1 hands the student their methodology decisions already made, under a panel
that says in so many words *not a decision made for you*.

What makes this the interesting one is that **nothing in the pipeline can see
it**. Both runs are well-formed JSON, fill every required field, pass
`validateProse`, carry no citation for the author-year backstop to catch, and
render without a warning. The difference is grammatical mood. R4's grounding
separation is structural and it holds — `purpose` and `avoid` are template
constants, `literaturePoints` is typed as validated claims — but inside an
`ADVICE` field the advising/deciding boundary has no structure at all, and is
carried by one line of prompt wording. A boundary carried by prompt wording is
not enforced. Written up as a trap in `testing.md` §6b.

**Fixed before R5, in `domain/advice-mood.ts`.** Two layers, and the
distinction between them is the part worth carrying: `GuidancePoint` replaces
the flat string with a question, what to weigh, and what the answer must
survive, which is a **contract** — a question cannot state a decision as
already made. The commitment-language check over the remaining prose is a
**heuristic**, and needs two signals to agree before it rejects: the sentence
commits to a choice and does not address the student. One retry on the stricter
preamble, then the guidance is dropped rather than stored. Both of #107's real
runs are fixtures, and both directions are mutation-checked.

This matters most for R5, which generates far more ADVICE-level prose than R4
does.

### R4 cost, measured

| Run | Reserved | Actual |
| --- | --- | --- |
| First full brief generation (11 sources, 4 sections) | 81 credits | **189 credits**, about 2.3x |
| Regenerate, 3 of 4 sections rewritten | 81 credits | 170 credits, about 2.1x |

*Corrected 8 October 2026.* This table said ~49 reserved and 3.9x. The stored
hold (`UsageEntry.estimatedCredits`) was 81 on both runs. 49 is the old flat
default at Groq's provider weight; Gemini, which answered, gives 81.

Two things to carry from this. The 2.3x is below the 3-6x predicted on #101
but in the same direction, and it reproduced on `RESEARCH_WRITING` — a
different feature, prompt and schema from the synthesis call — so the
under-estimate was in the reservation calculation, not in anything specific to
synthesis (#116 fixed it; the 8 October re-measurement is under *Budget before
you test anything* above). And regenerating 3 of 4
sections cost ~90% of a full run for 75% of the work: single-section
regeneration is genuinely cheaper, a multi-section one is not.

**The #105 pre-flight never fired on this pass, and that is correct.** 11
sources across 4 IMRaD sections fit. The overflow it guards was predicted at
**five** sections, so the five-chapter template is what exercises it. Testing
#105 by hand on IMRaD will look like it does nothing.

### Follow-ups from the R4 pass — all closed

| # | What | Closed |
| --- | --- | --- |
| [#107](https://github.com/KianAngeles/Thales/issues/107) | Methodology guidance decides for the student, nondeterministically. The one above. Read it before R5 | 23 Sept 2026, #112 |
| [#108](https://github.com/KianAngeles/Thales/issues/108) | Section source assignment had no effect on brief content — 3 assigned, 11 cited. **Decided as D11** (`roadmap.md` §11, decided 21 Sept, recorded 1 Oct 2026): a single section's brief grounds only on its assigned sources via `assembleSectionPack`; the whole-outline run keeps the project pack | 1 Oct 2026, #124 |
| [#109](https://github.com/KianAngeles/Thales/issues/109) | A custom section gets no word target — the add-section dialog never sends the field the action reads, so the number input renders empty | 28 Sept 2026, #117 (the target itself landed in #112) |
| [#110](https://github.com/KianAngeles/Thales/issues/110) | Three unconfirmed observations: near-invisible reorder arrows, settings tabs needing two clicks, and two copies of each section's controls in the accessibility tree. Reading the code does not explain the third | 1 Oct 2026, #118 — none of the three is an app defect |

### The three things in R2 that are easy to break

1. **Two `CHECK` constraints and a trigger on `ResearchSource`** that Prisma
   cannot see, so `prisma validate` passing says nothing about whether they
   are still there, and a collapsed migration history loses them silently.
   `ResearchSource_access_downgrade` is what makes deleting a `Document`
   possible at all: `documentId` is `SetNull`, the SET NULL is an UPDATE, and
   without the trigger the row failed the access CHECK and the delete failed
   outright. Verified by executing the migration's own SQL against pglite in
   `test/research-source-sql.test.ts` and
   `test/research-deletion-cascade-sql.test.ts`.
2. **Source cards never spend a Gemini request on the default path.** They
   run on Groq/OpenRouter over extracted text, and refuse rather than falling
   back to Gemini when neither is configured. That is architecture.md §3
   property 2 and it is not an optimisation to trade away — twelve papers
   read directly is two thirds of a day's Gemini budget, and flashcards stop
   working for everyone else.
3. **Who asked decides what a call may spend** (architecture.md §3, property
   4). Asked-for work may use Gemini and may retry; background work may do
   neither. Both are still metered — obligation 6 has no exception, and an
   unmetered call throws in development and is silent in production.

### Traps that cost time here

- **A passing unit test is not evidence a rule fires.** All three R3-19
  findings had green tests. The coverage rule was tested on a fixture whose
  cards did not share vocabulary, so the case that broke it — a real
  collection, where every card shares the project's subject — was the one
  shape never tested. Test a rule on the input it exists to handle.
- **A phase is not done when its server layer compiles.** R2 was marked
  complete with six Exact features that had actions, ownership checks and
  tests but no UI — most visibly a citation the badge called "unconfirmed"
  with nowhere to confirm it. Check the Exact features list, not just the
  Definition of Done sentence. `grep` each exported action for a consumer.
- **The suite is `environment: "node"` globally.** A render test needs
  `// @vitest-environment jsdom` as its first line. jsdom has no layout
  engine, so `Range.prototype.getBoundingClientRect` throws and must be
  stubbed; `selectionchange` does not fire for a programmatic selection; RTL
  auto-cleanup does not register because `globals` is off. All in
  `testing.md` §3.
- **React form actions do not run off `button.click()` in jsdom**, and
  `requestSubmit` is refused by constraint validation on a `required` file
  input. Use `fireEvent.submit(form)`.
- **Anything nested inside a `<label>` joins the field's accessible name**,
  so an error message or hint there makes a screen reader announce "Title
  Give the source a title." Put them outside with `aria-describedby`.
  `source-metadata-form.tsx` does this correctly; `manual-source-form.tsx`
  and `question-editor.tsx` still nest their error spans and should be
  fixed when next touched.
- **Ownership filters on `userId` directly, never through the parent
  relation.** `source: { userId }` reads naturally and asks the wrong
  question. Tests assert on the `where` clause, per `testing.md` §2.

### Product decisions: none open

**D4 — how hard Draft mode is gated — was approved 20 September 2026**, as
recommended and unamended (roadmap.md §11). It was the last open one, so **no
product decision now blocks any phase.** D1, D5 and D6 were approved
5 September 2026; D7 was amended during R2 to four `UsageFeature` values.

What D4 settles, because R5 has to build all of it and none is negotiable:

1. `UserPreference.researchDraftMode` defaults to `"assisted"` — spelled
   `"up_to_draft"` since the 9 October 2026 amendment (roadmap.md §11); same
   default, new name.
2. Coach is the default mode for **every section** — not per project, and not
   inherited from the last section drafted.
3. Draft is **opt-in per section**; choosing it once does not enable it again.
4. Provenance records the first time AI text is written and the strongest
   mode that wrote it. Coach writes no prose. The editor's selected mode
   lives for the current visit, and the legacy `assistMode` column is unused
   (`grounding-and-citations.md` §7).
5. There is **never a "draft my whole paper" action.**

Item 5 is the one that will come under pressure later, because a bulk action
looks like an obvious convenience. It is refused on purpose: a paper drafted
section by section is one the student opened section by section, and the R6
AI-use appendix can only be honest about work that happened that way.

### R5 implementation notes

**R5 — draft** (roadmap.md §8) is built. D4 was
approved 20 September 2026 as recommended; see *Product decisions* above for
the five terms R5 implements rather than re-decides.

**R5-1, the migration, is done and applied (9 October 2026).** Every later task
reads a type it created. It is hand-written like the eight before it, and
`test/research-draft-sql.test.ts` runs it in one transaction over rows that
predate it, mutation-checked seven ways (`testing.md` §7). The one thing in it
easy to break later: `RESEARCH_SECTION_DRAFTED` is *added* there and must not
be *used* in the same migration (`data-model.md` §5) — R5-13 records it.

**R5-2, `domain/assist-mode.ts`, is done.** It decides which `DraftAssistMode`
values a `researchDraftMode` preference permits: `coach_only` permits Coach,
`up_to_structure` Coach and Structure, and `up_to_draft` all three. The picker
(R5-9) and the server-side mode gate (R5-7) both read it, so what is offered
and what is accepted cannot disagree.

**The values were renamed in R5-2, on 9 October 2026** (the D4 amendment,
roadmap.md §11). They were `coach` / `off` / `assisted`, and `off` was misread
as the strictest rung when it is the middle one. Each stored value is now its
settings label spelled as an identifier. Migration
`rename_research_draft_mode_values` set the default to `up_to_draft` and mapped
every row. If you meet the old names anywhere other than history, that's a bug.

**R5-3, `researchDraftMode` in settings, is done.** Settings has a **Research**
section under Studying with the "AI writing help" row: label, description and
the three options strictest first. It was checked rendered on 9 October 2026,
showing the stored `up_to_draft`.
- **Reading:** `readPreferences` returns `up_to_draft` for a student with no
  row, and runs a stored value through `normalizeResearchDraftMode`.
- **Saving:** `updatePreferenceAction` stores an unrecognised value as
  `coach_only` and revalidates `/research`.
- **Tests:** `test/research-draft-mode-setting.test.ts` covers the real read
  and write paths, with a Prisma double that honours `select`.

**One trap is still live, for R5-7.** Two cases must never resolve to the same
value:
- **No preference row** → `up_to_draft`.
- **A row holding a value the code does not know** → `coach_only`.

`normalizeResearchDraftMode` is deliberately strict: `undefined` is
`coach_only` too, because a forgotten `select` must not grant Draft. So a mode
gate that queries the column itself and calls
`normalizeResearchDraftMode(pref?.researchDraftMode)` would quietly put every
student with no row on `coach_only`. **R5-7 reads the preference through
`readPreferences`, which branches on the missing row first.** It never queries
the column.

**R5-4, `server/drafting.ts`, is built (10 October 2026)**, together with
R5-7's gated actions and R5-12's provenance. Each rule is enforced by
construction:
- **One section, its own sources.** Inputs carry a `SectionPackResult`, which
  only `assembleSectionPack` returns, and exactly one section. There is no
  input shape for a whole paper.
- **Coach never becomes content.** `server/section-draft.ts`, the only writer
  of `aiContent`, accepts only prose that `drafting.ts` issued (a `WeakSet`
  membership, not a field anyone could copy). So a Coach turn or a look-alike is
  refused at runtime.
- **Two columns.** Prose prompts have no field for the student's text, and the
  writer never touches `studentContent`.
- **`aiFirstUsedAt`, and `aiStrongestMode` (the high-water mark, D12),** are
  owned by a database trigger (`data-model.md` §6).
- **The gate**, in `actions/draft.ts`, runs before `runMetered`. A section
  generates only in the mode it opted into, the preference is read through
  `readPreferences`, and `assist-mode.ts` decides.
- **Coach** goes through the #107 contract, the same check and retry as
  methodology guidance.

**R5-5 is done (15 October 2026).** A section stores citations as stable
`[@sourceId]` markers in both columns, never `[Sn]`, so copied AI text keeps
its sources (grounding-and-citations.md §8b).
- **Model prose:** `validateSectionProse` applies rule 5, closes over the pack,
  rewrites each selection to its id, and removes any `[@…]` the model wrote
  itself.
- **The student's own text:** `classifySectionCitations` classifies it and
  never changes it. An unresolved citation is flagged, not stripped.

Two obligations it hands on:
- **R5-8 and R5-9 render `[@id]` as chips**, with an unresolved one shown as
  unresolved: §8a trap 2 applies to these markers too. R5-8 does, through
  `domain/section-text.ts`.
- **R5-6, critique, is done** (15 October 2026). Its citation half is exactly
  those two checks.

**R5-6, critique, is done.** `server/critique.ts` and `actions/critique.ts`
read the student's text and report. They never write, and that's structural:
- **No path to a write.** The server module has no database access, the action
  imports no writer, and the report is frozen, has no content-shaped field, and
  is refused by the section writer.
- **What it reports:** unsupported claims, citation mismatches, missing topic
  sentences, hedging and tense drift from the model. Every quote must be the
  student's own words, and every note passes rule 5 and closure. Unresolved,
  unchecked or named-source citations come from R5-5's checks, with no model.
- **Who gets it:** every mode, including `coach_only`, with no mode gate. An
  empty section is refused before metering.
- **Holds (#126):** about 79 for 1,000 words of student text (likely ~49) and
  about 107 for 3,000 words (likely ~70). That's a ratio of ~0.62–0.65, like
  Coach.
- **Shared module:** the provider chain and retry loop drafting used are now
  `server/generation-chain.ts`, shared by drafting and critique.

**R5-8, the section editor, is done** (15 October 2026). The Draft tab opens
one section at a time (`?section=`), and only that section's text reaches the
browser:
- **Two columns, never mixed.** The student's text is editable under "Your
  writing". The AI's is read-only under "Written by AI", in a tinted, dashed
  panel, with its mode (Draft or Scaffold) and the first-use date.
- **Citations by what they resolve to.** A `[@id]` naming a project source is
  a chip; anything else, including a stray `[S2]`, shows its marker and
  "unresolved". `classifySectionCitations` moved to `domain/section-text.ts`
  so the browser can use it, and critique now imports it from there.
- **Saved as typed.** `actions/section-text.ts` takes plain values, not a form
  post, because a form post rewrites a textarea's line breaks. It writes only
  `studentContent`, only if the stored text is still what the editor started
  from, so a second tab can't overwrite newer work. No `maxLength`: an
  over-limit save is refused and the text stays in the editor.
- **Unsaved work is guarded.** Leaving the page or following a link asks
  first. The browser's back button is not covered.
- **Word count:** the student's words against the target. The AI's are
  counted beside the AI's text and never toward the target.
- **Not in R5-8:** the editor doesn't call critique (R5-10's panel), offer a
  mode picker or generation (R5-9), or insert citations (R5-11).

**R5-9, the assist-mode picker, is done** (15 October 2026). D4's gating,
visible on the Draft tab:
- **Offered by R5-2's rule, computed on the server.** `server/draft-assist.ts`
  reads the open section the way the gate does and calls `offeredModes`. A
  mode the preference excludes is absent, with a line naming the setting. A
  mode the section's sources rule out is shown disabled with
  `unavailableReason` — now also the sentence the server gate refuses with.
- **Coach by default, Draft by confirmation.** A plain open starts in Coach.
  A valid, available mode in a handoff link preselects that mode for the visit.
  Draft asks first, for this section by name, and says the section's AI-use
  record will read Draft once one is generated.
- **One section.** Every request carries the open section's id. The tab has
  exactly one generate control, and only the open section is priced.
- **The cost before the click is the meter's hold.** The picker and the action
  both price through `generationEstimate` over `draftInputFor`'s input; a test
  checks the two are equal for all three modes with the real prompt builders.
  The line computes each section's own hold from its own pack; for scale,
  #126 measured Coach 69, Structure 109 and Draft 202 on a realistic
  three-source section when R5-4 shipped.
- **Coach's answer** shows below the picker as questions, marked as unsaved
  and never part of the section. It renders citations with the same chips.
- **`ai-content-block.tsx`** is R5-8's AI column, extracted unchanged.
- **Cost of the page:** the project page assembles the open section's pack
  for the picker while the Draft tab is open.

**R5-13 built 12 November 2026.** Successful Structure and Draft generations
record `RESEARCH_SECTION_DRAFTED` after the owner-scoped prose write succeeds,
including regeneration. The shared progress writer and existing "any activity"
streak classification are reused; "review" is unchanged. Coach, critique, mode
switches, refused generations and failed writes record no draft event. A failed
progress insert is logged without failing saved prose. The dashboard is revalidated.
Action tests verify the success ordering, regeneration, exclusions and failure isolation.

**R5-10, R5-11 and R5-13 built 12 November 2026. R5-14 automated verification passed; manual R5 verification remains open.** See research/testing.md section 6 for evidence and the live checklist.
The critique panel reads saved student writing, links cited and excluded sources,
and marks comments outdated after edits. Tests cover the interaction and the
server's saved-version check; visual browser verification remains outstanding.
The citation picker searches this project's sources by author, year or title in
Write view, inserts stable citations at the cursor or after selected words, and
returns focus to writing. It does not save automatically or change the AI column.
Empty/missing-source states link to Sources; component tests cover insertion,
search, cancellation and the saved marker's rendered source link.

**Settled for R6: the appendix reads `aiStrongestMode`, never
`aiContentMode`** (D12, approved 10 October and recorded 12 October 2026).
`aiContentMode` is what produced the *current* AI text. A section drafted and
then regenerated as Structure was still drafted, and the student may have
copied that prose into their own column. `aiStrongestMode` is the
database-owned high-water mark: raised by a stronger generation, never lowered,
never cleared. It shipped with R5-4, before any real draft existed, because
history like this cannot be reconstructed later. Don't simplify the appendix
to read the current mode. Coach never raises the mark (confirmed 15 October),
so **every appendix must end with the scope sentence D12 gives verbatim**:
coaching that produced no text is not recorded. That includes an appendix
reporting no AI use at all.

**#126, measured for drafting**, on a realistic 3-source section with a
3,000-word target:

| Mode | Hold | Likely actual | Actual ÷ hold |
| --- | --- | --- | --- |
| Coach | 69 | ~47 | ~0.68 |
| Structure | 109 | ~51 | ~0.47 |
| Draft | 202 | ~183 | ~0.91 |

Per-mode output ceilings keep drafting from making #126 worse. A draft fills
its ceiling. Structure over-holds about as badly as briefs do.

Four things from R4 belong inside R5 rather than after it:

- **#107 — the advising/deciding boundary. Fixed, and built to be reused.**
  The check, the guidance shape and the prompt wording live together in
  `domain/advice-mood.ts`. R5 generates far more `ADVICE`-level prose than R4
  does, and the module is a module for that reason — import it rather than
  writing a second one, and any new ADVICE-level field should carry
  `GuidancePoint` or go through `decidingPhrases` before it is stored.
- **#108 — decided as D11.** A section-scoped brief or draft grounds only on
  that section's assigned sources. R5-4 reuses `assembleSectionPack` from
  `server/source-pack.ts`; do not build a second section pack.
- **#99 — boilerplate card fields. Landed 28 September 2026 (#123).** R4's
  briefs are generated from source cards and R5's prose is generated downstream
  of both, so boilerplate feeds straight through. Cards built before #123 are
  flagged rather than rewritten, so briefs grounded on flagged cards should be
  regenerated once their cards are.
- **#126 — holds over-reserved 1.9–2.4x in the October baseline.** Drafting
  now uses per-mode sizing through the shared estimator. See **Usage holds**
  in §4b for the remaining synthesis and brief work.

#109 and #110 are closed (28 September and 1 October 2026). Still un-run from
R4's pass itself — the full eleven-source distribution across the outline, note filing,
the generic no-synthesis path, and a methodical dark-mode walk of the Outline
tab (`testing.md` §6a). The distribution one is worth doing before R5 rather
than alongside it: R5 makes generation section-scoped, and since D11 assignment
decides what a section's brief draws on, so knowing the assignment surface holds up at
full scale is input to that decision rather than cleanup after it.

---

## 1b. In flight — verified 8 August 2026 (historical)

**Fallback for summaries, flashcards, and quizzes.** Verified live against a
real Supabase user/document and fixed two bugs found in the process (see
below). Item 4 (scanned-PDF refusal) was checked by code inspection only at
the time, not driven live — see the follow-up verification dated 10 August
2026 below, which closed that gap.

Why it exists: Gemini's free tier was ~20 requests a day then. Chat already falls back
to Groq then OpenRouter, but the generation features still went straight to
Gemini and threw when it was exhausted — which, in practice, was most of the
time. This closes that hole.

### Bugs found during verification (both fixed)

- `completeStructured()` in `providers.ts` did a bare `JSON.parse()` on the
  model's reply. OpenRouter's free `openai/gpt-oss-20b:free` does **not**
  reliably honor `response_format: json_schema` — it sometimes wraps the
  JSON in a markdown code fence, which crashed the chain's last-resort
  provider outright. Fixed by stripping the fence before parsing.
- The flashcard provenance badge read "These flashcards **was** written by
  Groq." Fixed the subject-verb agreement.

### What was verified

1. Generate a summary, a flashcard set, and a quiz while Gemini is exhausted
   — force it per-feature, not via `GEMINI_CHAT_MODEL` (that only affects
   chat). Use `GEMINI_SUMMARY_MODEL` / `GEMINI_FLASHCARD_MODEL` /
   `GEMINI_QUIZ_MODEL` set to a bogus model name in `.env`, then restart —
   remember to remove them afterwards.
2. Each succeeded via Groq (and, once forced past Groq too, via OpenRouter
   after the fence-parsing fix).
3. The document page shows provenance under each panel:
   - summary / flashcards → a quiet grey line naming the provider ✓
   - quiz → an amber **"Unverified answer key"** warning ✓
4. Scanned/image-only PDF refusal — live-tested 10 August 2026, see below.
5. With Gemini working, no badge appears anywhere — confirmed on a clean
   restart with no forced failures.

### Scanned-PDF refusal — live-tested 10 August 2026

Closed the one gap left above. Built a synthetic zero-text-layer PDF (a
content stream with only vector graphics, no text-showing operators —
confirmed via `unpdf`/pdf.js directly that it yields 0 text items, the same
as a real scanned page) and drove it through a real Supabase user, forcing
Gemini out with bogus `GEMINI_SUMMARY_MODEL` / `GEMINI_FLASHCARD_MODEL` /
`GEMINI_QUIZ_MODEL` / `GEMINI_CHAT_MODEL` values so the refusal branch was
actually reachable instead of Gemini just answering.

- Real upload through the actual pipeline: `extractionStatus` landed on
  `INSUFFICIENT` with `extractionCharCount: 0`, exactly as the threshold
  logic in `pdf-extraction.ts` predicts.
- Summary, flashcards, quiz, and chat all surfaced the identical
  `buildScannedPdfMessage()` text in the UI rather than crashing, hanging,
  or answering ungrounded.
- Checked the database after all four attempts: `summary`, `flashcardSet`,
  and `quizSet` were still `null`, and zero `ChatSession` rows existed —
  nothing partial or hallucinated got persisted.

Test user, test document, and its storage object were deleted afterward;
`.env` overrides were reverted. One incidental casualty: `rm -rf .next`
while a second, already-running `next dev` (not started by this session)
still held the folder broke that server. Next.js 16 only allows one dev
server per project directory, so the fix was to stop the broken one and run
the test on a single instance rather than two in parallel — worth knowing
before reaching for `rm -rf .next` while another dev server might be up.

### Files involved

| File                                                     | Role                                                     |
| -------------------------------------------------------- | -------------------------------------------------------- |
| `app/_lib/ai/document-generation.ts`                      | New. The chain for summary / flashcards / quiz.           |
| `app/_lib/ai/grounding.ts`                                | New. Shared "what may a text-only model claim to read".   |
| `app/_components/documents/generation-provenance.tsx`     | New. The badges.                                          |
| `app/_actions/{summaries,flashcards,quizzes}.ts`          | Rewired to the chain.                                     |
| `app/_lib/ai/providers.ts`                                | Providers now carry a second, structured-output model.    |
| `prisma/migrations/20260807_generation_provenance/`       | Enum rename + three new columns.                          |

### Design notes worth not re-deriving

- Groq's `llama-3.3-70b-versatile` does **not** support `response_format:
  json_schema`. Groq's `openai/gpt-oss-120b` does. OpenRouter's
  `openai/gpt-oss-20b:free` is supposed to, but doesn't reliably honor it in
  practice — verified 8 August 2026, it returned the JSON wrapped in a
  markdown fence with different field names than requested. `completeStructured`
  now strips the fence before parsing, but a schema mismatch after that would
  still surface as "did not return enough usable X" and fall through the chain
  — which is the correct degrade, just noting it isn't actually enforced here.
  That is still why each provider carries both a `model` (prose) and a
  `structuredModel` (flashcards, quizzes) — do not "simplify" these back into
  one.
- A chat is named from its first message, without asking an AI.

---

## 2. Loose ends

### Duplicate documents in the live database — resolved 8 August 2026

`node scripts/dedupe-documents.mjs --apply` has been run. It found the same
3 copies of `API.pdf` the earlier dry run reported, repointed the 1 chat
message that referenced a duplicate onto the keeper, deleted the 2 extra
rows and their storage objects, and backfilled `contentHash` on the 5
documents that never had one. `scripts/dedupe-documents.mjs` (no `--apply`)
is still safe to re-run any time as a dry-run health check.

### Migration history — reconciled 8 August 2026

All 16 migrations in `prisma/migrations/` have been marked as applied via
`prisma migrate resolve --applied <name>` (baselined against the current
database, schema unchanged — `prisma migrate diff` against the schema comes
back empty). `prisma migrate status` now reports "Database schema is up to
date!". Going forward, new schema changes should go through
`prisma migrate dev` normally instead of the `db push` + hand-written
migration workaround.

### Dead code — cleared 17 August 2026

`getDocumentCountForCurrentUser`, `getRecentDocumentsForCurrentUser` and
`getSummaryCountForCurrentUser` in `app/_lib/documents.ts` are gone; all three
had zero callers. (`documentListSelect` stayed — it is still spread into the
list and detail selects.)

Still there: `Document.ingestionStatus` — written as `PENDING`, never read or
updated anywhere that matters.

### Bug sweep — 17 August 2026

- **The dashboard counted documents the library hides.** `/documents` filters
  to `origin: LIBRARY` so a PDF dropped into a chat stays out of the library,
  but three dashboard queries had no such filter — the "Documents" tile, the
  "Completed loops" tile, and "Recent documents". With 2 library documents and
  2 chat attachments the dashboard claimed 4 and could list a document the
  library would never show. All three now filter. Verified live with exactly
  that mix: the tile reads 2 and no attachment appears in either surface.
- **Quiz answers were validated against a hardcoded ceiling of 3.**
  `submitQuizAttemptAction` rejected any choice index above 3 while
  `QuizQuestion.choices` is an unbounded `String[]`. Today's generator always
  emits four, so this was latent — but a five-choice question would have had
  its last answer rejected as though the question were unanswered, showing
  "Answer every question before submitting". Now bounded by
  `question.choices.length`.
- **Known, not fixed: `Cannot read properties of null (reading 'removeChild')`
  when submitting a quiz in *flashcard* mode.** Reproduced on the unmodified
  component (stash the refactor and it still happens), absent in standard
  mode, and harmless to correctness — the attempt saves and the score renders.
  Also in that path the post-submit URL loses its `&attempt=` parameter. Both
  look like the same underlying issue and want their own investigation.

---

## 3. Next features, in the order I would take them

**Quiz results loop — done 8 August 2026.** Per-question review with
correct/needs-review badges and explanations already existed. Added: a missed-
question count next to the score, and a "make flashcards from what I got
wrong" button that generates cards from just the missed questions (via the
existing `generateFlashcardsWithFallback` chain, fed a synthetic context — no
AI-layer or schema changes) and appends them onto the document's flashcard
set rather than replacing it. Verified live, including that regenerating
twice appends instead of overwriting.

**PDF viewer on the document page — done 9 August 2026.** Inline `<iframe>`
on the document detail page pointed at the existing
`app/api/uploads/documents/[documentId]/file` route — no new dependency,
browsers render PDFs natively. Bumped that route's signed URL from 60s to
600s (large-PDF range requests need more than 60s), and added a
`Sec-Fetch-Dest` check so a signed-URL failure returns a small error when
embedded instead of redirecting to the full document page (which would
otherwise nest the page inside its own iframe). Verified with a real
uploaded PDF using `--channel=chrome` — Playwright's bundled headless
Chromium doesn't load the PDF viewer plugin by default and renders blank
even on a correct response, so don't trust a blank headless screenshot here
as a signal of a real bug.

**Collections / subjects — done 9 August 2026.** One document belongs to zero
or one `Collection` (optional, one level, no nesting — not tags). Filtering
lives inline on `/documents` as a chip row above the existing status filters,
with create/rename/delete right there too (no separate `/collections` route).
Deleting a collection un-groups its documents (`onDelete: SetNull`) rather
than deleting them. Cross-document study itself (the actual "quiz me on all
four lectures") was still not built at this point — this was just the
organizational layer for it, and deliberately doesn't touch the study-partner
document picker or the AI navigation-context. Built 17 August 2026, for
quizzes only — see below.

Hit real migration drift while building this: `prisma migrate dev` replays
the *entire* migration history against a fresh shadow database, and the
pre-`migrate dev`-era migrations (hand-written alongside `db push`) didn't
replay cleanly from empty even after the earlier baseline. Fixed by
collapsing `prisma/migrations/` down to a single clean baseline (`prisma
migrate diff --from-empty --to-schema prisma/schema.prisma --script`) and
re-marking it applied — `prisma migrate dev` now works normally going
forward, verified by actually using it for the `add_collections` migration.

**Spaced repetition — done 9 August 2026.** Classic SM-2 (`app/_lib/spaced-repetition.ts`,
a pure function, unit-verified against the textbook 1/6/EF-scaled interval
progression and the ease-factor drop on failure). Scheduling state
(`dueAt`/`intervalDays`/`easeFactor`/`repetitions`/`lastReviewedAt`) lives
denormalized on `Flashcard` — no separate review-history table. A new
`/flashcards/review` route pulls due cards across every document into one
mixed queue (client-managed after the initial load, so rating a card never
waits on a page reload); the existing per-set browser at
`/flashcards?set=...` is untouched and still has no rating/persistence,
by design — rating only happens in the due-queue.

Known, deliberate limitation: `generateFlashcardsAction` still
deletes-and-recreates every `Flashcard` row on regenerate (unchanged), so
regenerating a set wipes that set's scheduling history — new cards start
fresh (immediately due, zero repetitions). Verified live that this is
exactly what happens, not an oversight.

Smaller, whenever:

- **Bulk select/delete on documents — done 9 August 2026.** A "Select"
  toggle on `/documents` turns cards into checkboxes scoped to whatever the
  current search/filter/collection shows; `deleteDocumentsAction` in
  `app/_actions/documents.ts` (called directly from the client, no
  `<form>`/redirect — same pattern as `submitFlashcardReviewAction`) handles
  the batch, including per-document storage cleanup for PDFs. Verified live
  that search/filter state survives the delete (no navigation happens) and
  that a deleted PDF's storage object is actually gone, not just its DB row.
- **Browsable logged-out shell — done 21 August 2026.** `/` now lands on the
  dashboard instead of the marketing page, which moved to `/about` (since replaced by the home page at `/`; `/about` redirects there). Anonymous
  visitors get the real app shell with empty data across dashboard, documents,
  flashcards, quizzes, weak-spots and study-partner, and a "Sign in to
  continue" modal when they try to do anything.

  **The modal is UX, never the security boundary.** All 27 server actions still
  refuse anonymous callers via `requireOnboardedAppUser()` → `redirect()`, and
  the chat routes still return 401/403. None of their return shapes were
  touched. Verified: driving every anonymous entry point produced **zero POST
  requests** — nothing even reached the server.

  *Why this was tractable*: with no data almost every mutation control never
  renders (no document cards → no generate/delete buttons, no quiz sets → no
  quiz controls). Only seven entry points are reachable anonymously, so the
  client gate is small.

  *Three traps this design exists around, all verified live:*

  1. **`TimeZoneSync` would have broken the whole feature.** It fires
     `syncTimeZoneAction` from a `useEffect` on every load; anonymously
     `storedTimeZone` is null and `detected` is always a real IANA string, so
     its guard never trips. A `redirect()` inside a server action is not a
     promise rejection — Next serialises it and the client router navigates, so
     the existing `.catch(() => {})` swallows nothing. A visitor would land on
     `/dashboard` and be bounced to `/login` by an effect they never triggered.
     Fixed at both ends: the layout only renders it when signed in, and the
     action early-returns instead of redirecting. It is the one action invoked
     without user intent, which is why redirecting is wrong *there* and right
     everywhere else.
  2. **`isProtectedAppPath` was doing two unrelated jobs** — "bounce anonymous?"
     and "is this a valid post-login `next=` target?". Narrowing the single
     array would have silently discarded every deep link at the login page. Now
     two arrays in `redirects.ts`: `appPathPrefixes` (wider, for `next=`) and
     `authRequiredPrefixes` (narrower, `/settings` only), with
     `isAuthRequiredPath` / `resolveAppNextPath` renamed so the changed
     semantics cannot be mis-edited. Adding `/study-partner` to the wider list
     **fixes a pre-existing bug** where `next=/study-partner` was dropped —
     verified by round-tripping three deep links through sign-in.
  3. **Signed-in-but-not-onboarded is not anonymous.** A naive optional-user
     helper returns null for three states, including *every Google signup*
     (onboarding starts false), so those users would have been shown a browsable
     shell telling them to sign in while signed in. `resolveAppShellViewer()`
     is three-state and redirects the in-between cases. Verified by flipping
     `onboardingCompleted` to false: `/dashboard` → `/onboarding`, not the shell.

  *Still gated*: `/settings` (renders account data) and `/documents/[id]`
  (needs a real owned document). The latter redirects from the page itself
  rather than a proxy regex, so the deep link survives into `next=`.
  `/quizzes?set=` and `/study-partner?session=` used to `notFound()` for
  anonymous visitors — a shared link hard-404'd — and now redirect to sign-in.

  New: `app/_components/ui/dialog.tsx` (focus trap, initial focus, focus
  restore — none of which the hand-rolled dialogs had) with a `keepMounted`
  opt-in, because `add-document-dialog` must stay mounted or drag-and-drop
  registration breaks; and `app/_components/auth/sign-in-prompt.tsx`
  (`useSignInPrompt().requireAuth`). The modal **navigates** to `/login?next=…`
  rather than signing in inline — an inline sign-in that stayed put would leave
  the reader looking at the same empty page, since the data is server-fetched.

  `StudyPartnerAuthError` is thrown from `study-partner-stream.ts` on 401/403
  instead of a generic Error distinguishable only by string match. This matters
  even with the client gate: a session that expires with the tab open renders
  as signed-in, passes the gate, and only fails at the request. Both chat
  surfaces roll back their optimistic user+assistant pair and open the modal.

  Note `next build` still reports every app route as `ƒ Dynamic` — that is the
  invariant holding. `getOptionalOnboardedAppUser` reads cookies first; short-
  circuiting before that read would let the anonymous render be prerendered and
  served to signed-in users.

- **Weak spots — done 17 August 2026.** `/quizzes/weak-spots` lists the
  questions you missed on the *most recent* attempt of each quiz, grouped by
  source, with a practice drill. Reachable from a dashboard banner and a
  persistent line on `/quizzes` (the banner disappears at zero, so it cannot
  be the only door). Entirely mechanical — no AI call, no new AI cost.

  *Why "missed on the latest attempt" rather than "missed twice or more".*
  Regenerating a quiz deletes its attempts, so most sets have very little
  history and a ≥2 rule would show almost nothing. Latest-attempt membership
  is also self-clearing: fix a question and it leaves the list, which is what
  makes the page feel like it responds to work. The repeat count rides along
  as a state badge instead — `repeat` (missed more than once), `slipped`
  (right before, wrong now), `new` (asked once, missed).

  *The bug worth knowing about, because the idiom invites it.* The miss
  predicate everywhere in this codebase is `answerMap[q.id] !== correctChoice`,
  and a **missing** key is `undefined`, which compares unequal. So the natural
  aggregation loop marks every question of a **never-attempted quiz** as a
  weak spot. `quiz-taking-surface.tsx` only avoids this via an outer
  `activeAttempt ? … : []` guard, not via the helper. `weak-spots.ts` skips
  zero-attempt sets explicitly, and `app/_lib/quiz-answers.ts` now exposes
  `wasAsked` / `wasMissed` so absence is never scored as a miss in an
  aggregate. Verified live with a deliberately never-attempted quiz present:
  it does not appear.

  `getAttemptAnswerMap` had been duplicated in `_actions/quizzes.ts` and in
  `quiz-taking-surface.tsx`; both now import the shared module. It had to be a
  **new Prisma-free file** rather than `_lib/quizzes.ts` — the consumer is a
  client component, and that module imports Prisma. Third time this session
  that trap has come up; see also `quiz-set-source.ts` and
  `collection-study-limits.ts`.

  *Query shape*: two flat queries (sets, then attempts) rather than one nested
  `select` with a `take` on the relation — Prisma does not reliably push a
  per-parent window into SQL, so a nested take bounds what reaches JS without
  bounding what the database reads. Attempt ordering carries an `id` tiebreak
  because `createdAt` defaults to `now()` and "the latest attempt" decides
  membership outright; without it the page and the dashboard count could
  disagree.

  *The drill is deliberately not persisted as a `QuizAttempt`.* Its questions
  can span several quizzes, and a 3-question run scored against a 20-question
  set would post a bogus 100% onto that quiz's score trend and its activity
  feed. It is scoped to one source group at a time so there is exactly one
  quiz to retake afterwards, and the summary screen says plainly that practice
  is not scored and links to that quiz. Not yet done: crediting a drill toward
  the study streak, which needs a new `ProgressEventType` enum value.

  *Also fixed, independent of the feature*: `QuizAttempt.quizSetId` is a
  foreign key that never had an index, so every attempt read and every
  regenerate-time cascade was a sequential scan. Its own migration.

  Verified live against seeded attempts with hand-computed expectations: a
  5-question quiz across 3 attempts produced exactly the predicted 3 weak
  spots with the predicted states and ordering plus 1 "cleared", a
  zero-attempt quiz and an all-correct quiz were both correctly absent, and
  scoring a perfect attempt emptied the page and removed the banner. Found a
  **pre-existing** `Cannot read properties of null (reading 'removeChild')`
  page error on submitting a *flashcard-mode* quiz — reproduced on the
  unmodified pre-refactor component, absent in standard mode, and it does not
  affect scoring (the attempt saves and displays correctly). Not chased here.

- **Bulk move to a collection — done 17 August 2026.** The Select mode on
  `/documents` could only delete; filing an existing document into a
  collection meant opening it and using the dropdown on its detail page, one
  at a time. The bulk bar now also carries a "Move to..." select plus a Move
  button, listing every collection and a "Remove from collection" option so
  it handles both directions. `moveDocumentsToCollectionAction` in
  `app/_actions/documents.ts` mirrors `deleteDocumentsAction` — direct-call,
  owner-scoped `updateMany`, `revalidatePath` and no redirect, which is what
  keeps the search box, status filter and collection chip alive through the
  move.

  Three decisions worth not re-litigating: the select needs its own Move
  button rather than acting on change, because a native `<select>` fires
  `change` for every option a keyboard user arrows past and would move the
  selection repeatedly; select mode deliberately stays *on* afterwards (only
  the selection clears), since sorting a backlog is several batches in a row,
  unlike delete which exits; and the result is stated in a small inline line
  because moving documents into a collection you are not currently filtered
  to changes nothing on screen at all.

  The one real trap: `resolveOwnedCollectionId` returns `null` both for
  "collection not found" and for the legitimate "remove from collection"
  destination. Conflating them would let a collection deleted in another tab
  silently un-group the whole selection, so the action fails loudly instead.
  Verified live with exactly that race — a document sitting in Biology, its
  chosen destination deleted between picking it and pressing Move: the error
  surfaced and the document stayed in Biology. (An earlier version of that
  test used an already-uncategorised document, where a silent un-group is
  indistinguishable from correct behaviour — worth avoiding.)

- **Quiz attempt history & score trends — done 9 August 2026.** The
  "history" half already existed (`QuizTakingSurface`'s "Recent attempts"
  chip grid). Added: the attempt fetch cap went from 5 to 20
  (`quizSetDetailSelect` in `app/_lib/quizzes.ts`), and a new
  `QuizScoreTrend` component (Best/Average/Attempts stats, a signed delta
  vs. the previous attempt, and a single-series sparkline) sits above that
  grid, computed entirely client-side from data already being fetched — no
  new query. Reuses this app's existing token system for color (no new
  palette, so no validator run needed). Hit and fixed a real hydration
  mismatch along the way: an SVG `<title>` with mixed literal-and-expression
  JSX children (`{value}% — {date}`) didn't match between server and
  client; fixed by precomputing a single string and passing it as one
  child. Verified live with 8 real submitted attempts (a genuine
  varying-score trend, not synthetic) — Best/Average/delta all matched
  hand-calculated values, including a correctly-rounded `62.5 → 63%`
  average.
- **"Ask about this selection" from the summary — done 10 August 2026.**
  Scoped to the summary panel only, not the PDF: the PDF viewer (9 August)
  is a native browser `<iframe>` on purpose, with no JS-readable text layer,
  so there's no selection to hook into there without reintroducing the
  pdf.js dependency that decision deliberately avoided.

  Selecting text inside a saved summary shows a floating "Ask about this"
  button (`app/_components/chat-widget/ask-about-selection.tsx`, tracking
  `selectionchange` scoped to the summary's container via a ref, with
  `onMouseDown` `preventDefault` on the button so clicking it doesn't first
  collapse the selection). Clicking it opens the floating chat widget with
  the quote prefilled and the cursor already at the end, ready to type a
  question — routed through a new ref-based context
  (`app/_components/chat-widget/ask-widget-context.tsx`, same shape as
  `documents-upload-context.tsx`) since the widget and the summary panel are
  siblings in the layout, not parent/child.

  Found and fixed a real race condition in `ChatWidget` while verifying
  live: opening the widget kicks off an async fetch to hydrate any existing
  thread; if a message is sent before that fetch resolves, the fetch's
  stale (pre-send) response was landing *after* and unconditionally
  overwriting the just-sent exchange back to empty — the reply had genuinely
  happened server-side (confirmed via a real session id and saved messages),
  it was just wiped from the UI. The normal flow (open, read, think, type)
  gives the fetch time to finish, so this was latent; prefilling a ready-to-send
  quote makes "open then immediately hit Enter" the common case, so it
  needed fixing as part of shipping this. Fixed with a `sentSinceOpenRef`
  guard: the hydration fetch no-ops if a send already started. Also picked
  up a related miss while in there — the widget's `done` stream event
  already carried `documentTitle` but the handler wasn't reading it, so the
  header fell back to generic text after the guard skipped the fetch's
  `setDocumentTitle` too; now reads it directly off the event.

  Verified live end-to-end with a real Supabase user and a real Gemini
  reply: select a phrase in a saved summary → floating button appears →
  click → widget opens prefilled, cursor at end → type a follow-up and
  press Enter → real grounded reply arrives and stays stable (checked at
  2s intervals over 16s, not just once). Separately verified the normal
  path still works: reload the page, reopen the widget from the mascot
  button (no race in play), confirm the persisted conversation hydrates
  correctly from the server.

  Second bug found after the initial "done," reported by the user testing
  it manually: the button wasn't appearing for a real click-drag selection.
  My first live test had used `selection.addRange()` directly rather than
  an actual mouse drag, which papered over it. Root cause: cards on this
  page use `.surface-card` (`app/globals.css`), which sets
  `backdrop-filter: blur(18px)` — and per the CSS spec, a
  `backdrop-filter`/`filter`/`transform` ancestor creates a new containing
  block for `position: fixed` descendants. The button's `position: fixed`
  was being resolved against the Card's box instead of the viewport, so it
  rendered nowhere near the selection (confirmed: computed CSS placed it at
  ~(808, 264), actual render was at (1577, 85) — a different corner of the
  screen entirely). Fixed by portalling the button into `document.body`
  via `createPortal`, which escapes the Card's containing block the same
  way any tooltip/popover library does. Reverified with a real
  `page.mouse.down/move/up` drag (not the Selection API shortcut) after the
  fix: button renders directly above the selected text, correct size,
  correct position, and the request needed `scrollIntoViewIfNeeded()`
  before computing drag coordinates or Chromium's own auto-scroll-while-
  selecting behavior throws the coordinates off — a test-harness gotcha
  worth remembering, not an app bug.

- **Saved summaries were rendering as raw Markdown text — fixed 10 August
  2026.** The summary panel on the document detail page rendered
  `document.summary.content` as a plain `whitespace-pre-wrap` string, so a
  summary containing `**Overview**` or `* bullet` literally showed the
  asterisks instead of bold text and list markers. The Chat page already
  had the correct renderer — `StudyPartnerMarkdown` in
  `study-partner-message-thread.tsx` (`react-markdown` + `remark-gfm`, with
  a `components` map giving headings/bold/lists/code/tables their styling)
  — so the fix was reusing that exported component on the document page
  rather than building a second formatting system. One line changed: the
  `whitespace-pre-wrap` div now renders `<StudyPartnerMarkdown
  content={document.summary.content} />` instead of the raw string.

  Confirmed the actual gap by checking a real generated summary's raw DB
  content: the `summaryStructure` prompt in `document-generation.ts` asks
  for "plain text... each on its own line as a heading" and doesn't always
  get `**`/`#` back from the model — that's expected and fine, not a bug to
  chase, since the whole point here was frontend fidelity to whatever
  Markdown the model *does* send, not prompting it to send more. Verified
  bold rendering specifically by seeding a summary row with the same
  `**Overview**` / `* **Term:** detail` shape a real run had produced
  elsewhere: renders as real `<strong>` tags and `<li>` bullets, no literal
  `**` visible anywhere in the page text. Also re-checked that "ask about
  this selection" (above) still works now that the summary is nested
  markdown DOM instead of one text node — selecting text that spans a
  `<strong>` and plain text inside a bullet still produces a clean quote.

- **Floating widget's textarea didn't grow with long messages — fixed 10
  August 2026.** `ChatWidget`'s composer was `rows={1}` with no resize
  logic at all — `max-h-28` was already in the className as a cap, but
  nothing ever grew the box toward it, so typing a long message (or the
  multi-line "ask about this selection" prefill above) just scrolled
  invisibly inside one visible line. `StudyPartnerComposer`
  (`study-partner-composer.tsx`) already had the right pattern for the full
  `/study-partner` page — reused the same `height:0px` then
  `scrollHeight`-capped approach, just with a smaller cap
  (`WIDGET_TEXTAREA_MAX_HEIGHT = 112`, matching the `max-h-28` already
  declared) since the whole floating widget is only ~520px tall and that
  composer's 200px cap would eat most of the message thread.

  Three call sites needed it, not just `onInput`: (1) typing, the obvious
  case; (2) the open-effect that focuses the textarea and moves the cursor
  to the end — a *programmatic* `setInput(...)` (the selection-quote
  prefill) never fires an `input` event, so without resizing here too a
  multi-line quote would open still collapsed to one row until the user's
  first keystroke; (3) `send()`, which clears `input` via React state but
  never touched the imperatively-set `style.height`, so a grown box would
  otherwise stay grown (empty) after sending — reset by hand there.
  Verified live: typing a long message grows 40px → 112px then switches to
  internal scrolling past the cap; sending shrinks it back to ~40px; and a
  4-line selection-quote prefill opens already at ~100px tall with zero
  keystrokes.

- **Quiz max raised to 10, plus a flashcard-style quiz mode — done 10
  August 2026.** Two changes, requested together.

  *Max questions 6 → 10.* There is no frontend question-count selector —
  quiz size has always been fully AI-decided within a min/max range baked
  into the prompt and JSON schema, not user-chosen. Confirmed via grep
  there were exactly four enforcement points, all quiz-specific (the
  flashcard limits are separate and untouched): `quizSchema.maxItems` and
  the prompt line in `document-generation.ts`, and the JSON-schema
  `maxItems` plus prompt line in `gemini.ts`'s direct Gemini path. All four
  moved to 10. No DB constraint existed to change (`QuizQuestion.choices`
  is an unbounded `String[]`). *Replaced in December 2026: students now choose
  10, 20 or 30, see "Study set size and price".*

  *Flashcard quiz mode.* Reused the existing architecture end to end rather
  than building a parallel system: `submitQuizAttemptAction` (grading, the
  `QuizAttempt` row, the results view, attempt history, score trends) is
  completely unchanged and shared by both modes. The only new surface is
  *how the answers get collected* before that same action runs.

  New: `QuizModeChooser` (Standard/Flashcard toggle, tablist style matching
  `add-document-dialog.tsx`'s existing pattern; picking Flashcard reveals a
  required Yes/No "show correct answer after answering?" choice that gates
  the Start button) and `FlashcardQuizRunner` (one question at a time —
  pick a choice, Check answer, see a reveal styled per the Yes/No choice,
  Next question; last question's "Finish quiz" builds a `FormData` by hand
  and calls the *same* `formAction` dispatch from
  `useActionState(submitQuizAttemptAction, {})` that the standard form's
  `<form action={formAction}>` already uses — calling that dispatch
  directly with a constructed FormData is a supported pattern, not a
  workaround, so this really is the same submission path with a different
  front end). `quiz-taking-surface.tsx`'s existing standard `<form>` block
  and the results view are byte-for-byte unchanged, just now gated behind
  local `started` state (`{ mode, showCorrectAnswer } | null`) that decides
  which of the three views to render. That state is deliberately plain
  `useState`, not persisted anywhere — `QuizTakingSurface` already gets
  fully remounted on every retake (`quizzes-workspace.tsx` keys it on
  `${activeSet.id}:${requestedAttemptId ?? "fresh"}`), so the mode choice
  naturally resets each attempt with no manual cleanup needed.

  Verified live end-to-end, all via Playwright — standard mode at 1, 5, 6,
  and 10 questions (all four scored a real perfect-score attempt
  correctly); flashcard mode at 10 questions in both Yes and No, alternating
  correct/incorrect answers question-by-question to exercise both branches,
  confirming "Question N of 10" tracks correctly, the reveal styling
  (correct-choice highlight + explanation) is present only when Yes was
  chosen and completely absent when No was chosen while the correct/
  incorrect verdict badge still shows either way, and the final score (5/10
  in both runs, matching the alternating pattern) matches exactly and lands
  on the identical results view standard mode uses. Also generated a real
  quiz from real content through live Gemini and got back 8 questions —
  structurally impossible under the old `maxItems: 6`, confirming the raised
  ceiling is live in the actual model call, not just in the seeded-data
  tests.

- **"Ask about this selection" extended to the chat pages — done 10 August
  2026.** Same request as the earlier summary-panel feature, this time for
  `/study-partner`'s assistant replies. Reused the component rather than
  duplicating it: `AskAboutSelection` took an optional `onAsk` override
  (defaults to the existing `useAskWidget()` behavior, so the document
  page's call site needed zero changes) instead of hardcoding the floating
  widget — the widget doesn't even render on `/study-partner`
  (`hiddenOnPaths` in `chat-widget.tsx`), so routing a selection there
  would have been a silent no-op.

  `study-partner-message-thread.tsx`'s immersive assistant-message
  rendering now wraps `StudyPartnerMarkdown` in `AskAboutSelection` when an
  `onAskAboutSelection` prop is passed (only the immersive variant is ever
  actually rendered — the `variant="default"` branch has no call site
  anywhere in the app, so it was left alone). `study-partner-workspace.tsx`
  wires the callback to its own pre-existing `fillComposerPrompt` helper —
  the same DOM-based prefill already used by the "Summarize a topic" and
  "Build a study plan" suggestion buttons — with a small
  `buildReplySelectionPrompt` echoing the summary panel's quoting shape
  ("About this part of the reply:" instead of "...the document:"). The
  composer textarea is uncontrolled with its own `onInput`-driven
  auto-resize already, so the multi-line prefill grows it with no extra
  work needed there.

  Found a real, pre-existing bug in `fillComposerPrompt` while verifying
  live: `.setSelectionRange(text.length, text.length)` was landing the
  cursor at position 0, not the end, for ALL callers — not something this
  feature introduced, but something it made newly visible since a proper
  before/after check was never run on the two original suggestion buttons.
  Root cause looks like the focus transition itself resetting the caret
  after that synchronous call runs. Fixed by reasserting the selection
  range once more inside a `requestAnimationFrame`. Verified live: a real
  Gemini reply, real mouse-drag selection across it, click, composer
  prefilled with the exact expected quote and the cursor now correctly at
  the end — and reran the two pre-existing suggestion buttons afterward to
  confirm the caret fix helped them too with no regression. Also reran the
  original document-summary live test unchanged to confirm the
  `AskAboutSelection` refactor didn't disturb that path.

  Not done at the time: the floating widget's own message thread (it
  renders its messages inline in `chat-widget.tsx`, not through
  `StudyPartnerMessageThread`) didn't have this yet — see below, now done.

- **"Ask about this selection" extended to the floating widget's own
  thread — done 11 August 2026.** Closed the gap noted above. The widget's
  assistant messages are rendered inline in `chat-widget.tsx`, not through
  `StudyPartnerMessageThread`, so this needed its own wiring rather than
  reusing a prop that already existed elsewhere — but the same
  `AskAboutSelection` component from the other two call sites, unchanged.

  The tricky part was `input` here being React state (`useState`), not the
  uncontrolled-DOM-plus-manual-dispatch pattern `fillComposerPrompt` uses on
  `/study-partner`. `setInput(...)` alone doesn't update the textarea's
  height or caret, and the existing focus/caret/resize effect only reruns
  on `[open, expanded]` — neither of which changes when a selection happens
  in an already-open widget. Added a `selectionPromptTick` counter, bumped
  by the new `askAboutReply` handler alongside `setInput`, and added it as
  a third dependency on that same effect rather than duplicating its body
  in a second effect.

  Verified live with a real auth user, a real Gemini reply, and an actual
  Playwright mouse-drag selection (not the Selection API shortcut) over
  part of the reply: the button appeared within ~130px of the selection
  midpoint, clicking it prefilled the composer with `About this part of
  the reply: "..."`, grew the textarea to 100px, and landed the caret at
  the exact end of the prefilled text (`selectionStart === selectionEnd
  === value.length`) — all confirmed via `textarea.evaluate(...)`, not
  just visually. Test user deleted afterward.

- **PDF text became selectable, so "ask about this selection" now works on
  the PDF itself — done 11 August 2026.** Reverses a deliberate call made
  on 9 August: the PDF viewer was a native browser `<iframe>` specifically
  to avoid a `pdf.js` dependency, but a native-plugin-rendered PDF has no
  JS-readable text layer, so selection could never reach it. The user
  explicitly asked to revisit that trade now that "ask about this
  selection" existed elsewhere — this trades the earlier simplicity for
  the feature.

  Replaced the iframe with `react-pdf` (`app/_components/documents/
  pdf-selectable-viewer.tsx`), which renders each page as a canvas plus a
  real, absolutely-positioned text-layer overlay of selectable `<span>`s —
  wrapped in the same `AskAboutSelection` component the summary panel and
  chat surfaces already use, so clicking "Ask about this" over PDF text
  behaves identically to everywhere else. The pdfjs worker is copied into
  `public/pdf.worker.min.mjs` at whatever version `react-pdf` currently
  pins (rather than resolved via a bundler asset import — Turbopack's
  handling of `new URL(..., import.meta.url)` for a nested dependency's
  worker file was unproven here, and a static path needed no proving).

  Two real bugs surfaced and got fixed, not just theorized about:

  1. **SSR crash.** `pdfjs-dist` touches `DOMMatrix` (browser-only) at
     module top level, which breaks Next's SSR pass for the viewer even
     though it's `"use client"` — that alone doesn't skip SSR, only a
     `next/dynamic(..., { ssr: false })` does, and `dynamic()` itself has
     to be called from a Client Component, not the Server Component
     document page that renders it. Fixed with a one-purpose wrapper,
     `pdf-selectable-viewer-lazy.tsx`, that the page imports instead.
  2. **A genuine infinite resize loop**, caught by live-instrumenting the
     DOM rather than assumed away. The viewer originally measured its own
     width with a `ResizeObserver` on the same scrollable container that
     also holds the rendered page. Root cause, confirmed by walking the
     ancestor chain live in the browser: the canvas's own rendered width
     could force a flex ancestor (`<main className="flex-1">` in the app
     shell) to grow past its allotted share to fit the canvas's
     min-content size, which widened the observed container, which grew
     `pageWidth` again, which rendered an even wider canvas — unbounded.
     `scrollbar-gutter: stable` and `min-w-0`/`overflow-x-hidden` on the
     container reduced but did not eliminate it. The actual fix: stopped
     observing a box that the rendered content could itself influence.
     Width is now measured from the container on mount and on the
     `window` `resize` event only — real viewport changes, which the
     page's own content can never trigger, so it structurally cannot feed
     back on itself.

  Verified live end to end, all via Playwright against a real Supabase
  user and a real uploaded PDF (a hand-built one-page PDF with genuine
  `Tj` text-showing operators, not vector-only): the text layer populates
  with real spans matching the source text (confirmed by reading
  `.textContent`, not just presence), a real mouse-drag selection spanning
  multiple lines produces the correct multi-line quote, the "Ask about
  this" button appears correctly positioned, and clicking it opens the
  widget with that exact quote prefilled. Separately confirmed the fix
  didn't just hide the loop: instrumented the same page for 12+ seconds
  post-fix (canvas width, container width, and the observer's own fired
  values) and it stayed perfectly flat, where the pre-fix version was
  still visibly growing at the same mark. Also confirmed real window
  resizes still resize the page responsively (1400px → 900px viewport,
  canvas shrinks accordingly) and settle without re-looping afterward, and
  that a full `next build` production build completes cleanly (the SSR
  crash above would have surfaced there even if dev's Fast Refresh masked
  it).

  Hit the exact `rm -rf .next` trap already documented below in section
  1's scanned-PDF entry while doing this: ran it against a stale `.next`
  while an earlier dev server from the same session was still holding the
  folder, which broke that server outright (500s, missing build-manifest,
  a Turbopack persistence error). Fix was the same as before — stop the
  broken instance, don't run two dev servers against one project
  directory at once.

- **Cross-document study: collection quizzes — done 17 August 2026.** Closes
  the gap the Collections entry above left open. One quiz generated from every
  document in a collection, reachable from the collection's row on
  `/documents` and living at `/quizzes` beside per-document quizzes.
  **Quizzes only** — summaries and flashcards are deliberately not done (see
  the end of this entry).

  *Schema.* `QuizSet.documentId` became nullable and gained a nullable
  `collectionId` (both `@unique`, so one quiz per document and one per
  collection), plus `sourceDocumentIds String[]` recording what was actually
  fed to the model. Postgres btree unique indexes are `NULLS DISTINCT` by
  default, so many rows can leave either column null — the repo already
  relied on this for `Document.@@unique([userId, contentHash])`.

  Exactly one of the two is enforced by a **raw-SQL CHECK constraint**
  (`QuizSet_single_source_check`, `num_nonnulls(...) = 1`) because Prisma
  cannot express CHECKs. It is safe — Prisma never drops what it cannot see —
  but it *would* be silently lost if `prisma/migrations/` were ever collapsed
  into a fresh baseline again (as on 9 August). There's a comment on the
  fields in `schema.prisma` saying so.

  *Ownership was denormalized.* Every quiz/flashcard/summary query
  authorized through the document (`where: { document: { userId } }`), which
  a collection-backed row cannot satisfy. Rather than repeat an `OR` across
  ~13 sites — where one miss is a cross-user data leak — `userId` was added
  to `Summary`, `FlashcardSet` **and** `QuizSet` and every predicate became
  `where: { userId }`. Only `QuizSet` got the nullable-`documentId` half;
  the other two keep a required document until collection summaries/decks are
  actually built. This also made `orderBy: updatedAt` indexable, which it
  wasn't through the join. Always source `userId` from the owner-scoped
  lookup, never from a form field.

  `prisma migrate dev` **cannot** generate this migration: it emits
  `ADD COLUMN "userId" TEXT NOT NULL` on populated tables, which fails.
  `prisma/migrations/20260817000000_collection_quiz_sets/migration.sql` is
  hand-written (add-nullable → backfill from the document → `SET NOT NULL`),
  and applied with `migrate deploy`. Note Prisma 7 renamed the diff flags:
  it's `--from-config-datasource --to-schema` now, not
  `--from-schema-datasource`.

  *Generation reuses the chain untouched.* `buildCollectionGroundingContext`
  (`app/_lib/ai/collection-grounding.ts`) folds every document into one
  synthetic `AiDocumentContext` — the same trick
  `generateRemediationFlashcardsAction` already used. Three things in there
  are load-bearing and shouldn't be "simplified":

  1. **The extraction backfill.** `buildDocumentGroundingContext` lazily
     extracts a PENDING PDF *and writes it back*, and
     `resolveFallbackGrounding` only reads `extractedText` once it is READY.
     Building the collection context from a plain query would mean every PDF
     never previously chatted about contributes **nothing, silently**. The
     extraction half is now `resolveDocumentExtraction`, shared by both paths.
  2. **The budget is 72,000 chars, not 80,000.** `resolveFallbackGrounding`
     wraps the assembled text in its own headers and *then* truncates at 80k,
     so budgeting to the cap loses the tail. Allocation is water-filling —
     documents wanting less than an equal share get all of it and the
     remainder is redistributed — because a flat split wastes budget on
     uneven documents. Verified in isolation: 4 documents of
     200k/20k/5k/3k chars produce 72.5k total with all four still present,
     the small ones complete and only the huge one truncated. The Gemini path
     (`geminiSourceText`) never truncates `notes` at all, so this is the only
     thing bounding that request.
  3. **`hasPdfSource` is computed, not hardcoded.** `generateGeminiQuiz` takes
     a *single* file, so a collection is read as extracted text even on
     Gemini — which is exactly what `degradedGrounding` exists to say.

  `GenerationProvenance` needed a new branch for this: it returned `null` for
  Gemini regardless of grounding, so a collection quiz — degraded by
  construction whenever any source is a PDF — would have shown nothing. It
  now renders "written from extracted text rather than the source files
  themselves" for Gemini-and-degraded. `/quizzes` never rendered provenance
  at all before; it does now.

  *Known gap, deliberate.* "Make flashcards from missed questions" is hidden
  and server-guarded for collection quizzes: it appends to the source
  document's own deck, and `FlashcardSet` is still strictly one-per-document.

  *Two client-bundle leaks the production build caught* (and dev did not):
  `documents-library.tsx` and `quizzes-workspace.tsx` are client components,
  so importing anything from `_lib/quizzes.ts` or `_lib/ai/collection-grounding.ts`
  dragged the `pg` driver and the PDF extractor into the browser bundle
  (`Module not found: Can't resolve 'tls'`). Fixed by splitting the two pure
  pieces out into `app/_lib/quiz-set-source.ts` and
  `app/_lib/collection-study-limits.ts`. Worth remembering: a value import
  from a Prisma-touching module into a `"use client"` file always does this,
  and `npx next build` is what surfaces it.

  *Verified live* with a real Supabase user, a real "Biology 101" collection
  of 3 manual documents plus 1 PDF-backed one, and real Gemini generations:
  questions genuinely span the collection (one asked "How are photosynthesis
  and cellular respiration related?" — two different lectures — and
  explanations cite "Document 1 states… Document 3 adds…"); scoring, attempt
  history and `QuizScoreTrend` all work unchanged on a collection quiz;
  regenerating cleared attempts and bumped the run count; the provenance
  badge appeared once a PDF was in the mix and correctly stayed hidden when
  the collection was all hand-written notes; the remediation button was
  absent; a 1-document collection kept the button disabled; deleting the
  collection prompted with "also deletes its collection quiz and 1 saved
  attempt", and after confirming the quiz and its questions/attempts were
  gone while all four documents survived un-grouped.

  *Three follow-up checks, all passed 17 August 2026* — the gaps left open by
  the first pass:

  - **Cross-user isolation**, the one that mattered given the ownership
    refactor. Two real users; user B loaded A's collection-quiz id,
    document-quiz id, document id and deck id directly, plus every list
    surface — no leak anywhere, and `/quizzes?set=<A's id>` renders the
    not-found page (note it does so with HTTP 200 in dev, a Next.js quirk,
    not a leak). Then the *real* server action was exercised with a forged
    id: B selected their own collection, the hidden `collectionId` input was
    swapped to A's, and the genuine form was submitted — rejected with
    "Collection not found."
  - **Study Partner chat**, which shares the refactored grounding code. A
    real PDF uploaded, then its extraction manually reset to `PENDING` with
    `extractedText` cleared, so the backfill branch was actually reachable.
    Asking the widget a question produced a correctly grounded answer *and*
    flipped the row back to `READY` with 207 chars — so
    `resolveDocumentExtraction` writes back through the real chat path, not
    just the collection one.
  - **The fallback chain on a collection quiz.** With
    `GEMINI_QUIZ_MODEL=gemini-bogus-force-fallback` in `.env` (removed
    afterwards), generation fell through to Groq's `openai/gpt-oss-120b` and
    the badge read "Unverified answer key. Groq wrote this quiz because
    Gemini was unavailable" — correctly *without* the extracted-text clause,
    since that collection held no PDFs.

  Testing gotcha worth keeping: asserting against `body.innerText()` on a
  document page is meaningless for chat, because the PDF viewer's text layer
  already renders the document's content — a first attempt "passed" on text
  that had nothing to do with the reply, while no chat request had been sent
  at all. Scope chat assertions to the widget panel, and confirm the
  `POST /api/study-partner/messages` request actually fired.

---

## 4. How the AI layer fits together

```
                 ┌─ Gemini ────────── reads the raw PDF (multimodal)
  request ───────┼─ Groq ──────────┐
                 └─ OpenRouter ────┴─ read the stored Markdown extraction
```

- Every PDF is converted to structured Markdown at upload
  (`app/_lib/pdf-extraction.ts`) — tables become Markdown tables, headings are
  detected by font size *and* font identity. That extraction is what the
  text-only providers read, so a fallback answer is genuinely grounded.
- If a PDF is scanned and yields no text, and Gemini is unavailable, the chain
  **refuses** rather than answering as if grounded. This rule is deliberate and
  applies to chat and generation alike. Gemini goes first for such a PDF even
  when the student prefers another AI (`src/lib/ai/turn-attempts.ts`).
- Anything a non-Gemini provider produced is labelled in the UI. A reply that
  had a PDF in context but could only read extracted text gets a stronger
  warning than a plain fallback.

Key modules:

| File                                 | Role                                            |
| ------------------------------------ | ----------------------------------------------- |
| `app/_lib/ai/providers.ts`           | Groq + OpenRouter client, streaming and JSON.   |
| `app/_lib/ai/grounding.ts`           | Shared grounding + refusal rules.               |
| `app/_lib/ai/study-partner-chain.ts` | Chat replies.                                   |
| `app/_lib/ai/document-generation.ts` | Summary, flashcards, quiz.                      |
| `app/_lib/ai/navigation-context.ts`  | App map + library, for the floating helper.     |
| `app/_lib/study-partner-stream.ts`   | The NDJSON wire format, in one place.           |


## 4b. AI usage metering

A daily per-user allowance with a 0–100% bar, enforced server side. Added 24
August 2026.

### The shape of it

```
  entry point ──► beginMeteredTurn / runMetered
                    │
                    ├─ 1. open today's UsagePeriod   (skip duplicate insert, then re-read)
                    ├─ 2. sweep orphaned holds
                    ├─ 3. RESERVE  ── one conditional UPDATE ── no row ⇒ 429
                    │
                    ├─ 4. run the turn inside AsyncLocalStorage ──┐
                    │        gemini.ts / ai/providers.ts ─────────┤ accumulator
                    │                                             │
                    └─ 5. SETTLE, always in a finally ◄───────────┘
                             reserved -= estimate
                             spent += charge
```

Two numbers, and they are not the same thing:

- **Estimated** — computed before the call from prompt size and shape. Sizes
  the hold that stops two simultaneous requests both slipping past the last of
  the allowance. The Draft tab shows this hold as its credit quote.
- **Actual** — metered usage across attempts. The usage entry retains it even
  when a Draft run charges less. The allowance bar uses the charged total.

Provider token counts are used when available. When they are missing, the
usage entry marks the fallback counts. Complexity scoring in
`src/features/usage/domain/credits.ts` sizes the hold.

### Usage holds

- [#127](https://github.com/KianAngeles/Thales/issues/127) is closed. Two
  requests could race while opening the day's `UsagePeriod`.
  `src/features/usage/server/period.ts` now uses `createMany` with
  `skipDuplicates` and re-reads the saved period
  ([#150](https://github.com/KianAngeles/Thales/pull/150)).
- [#126](https://github.com/KianAngeles/Thales/issues/126) is partly addressed.
  [#168](https://github.com/KianAngeles/Thales/pull/168) uses one server
  estimator for the displayed quote and hold in Coach, Structure, and Draft.
  Draft charges the lesser of actual usage across attempts and the quote,
  while keeping uncapped usage in the ledger. Coach is the default on a
  plain open. The application no longer reads or writes the legacy
  `assistMode` column.
- Synthesis got an initial calibration in
  [#151](https://github.com/KianAngeles/Thales/pull/151). Broader validation
  and calibration of synthesis holds, and right-sizing holds for brief runs,
  remain open under #126.

### Study set size and price

- Students choose 10, 20 or 30 cards or questions. The button shows the most
  the set can cost. `study-set-size.ts` holds the counts and the word limit:
  1 item per 10 readable words, never under 4, and no limit when the text
  can't be counted (a scanned PDF).
- `studySetPrices` and `estimateStudySet` in
  `src/features/usage/domain/estimates.ts` price both the page and the hold.
  The server prices the source again on submit and runs nothing if the price
  went up. A set is charged at most the price shown, and 0 if it fails. So is a
  quiz made in chat, whose price is on the offer's button.
- A chat message is charged at most the price it holds, in Study Partner, the
  small window and project chat. The hold is the estimate for that exact
  message, with the real pages of a PDF read for it. The line under the box is
  a guide: a first message that counts a PDF's pages can hold more than it said.
- A Study Partner or small-window turn is charged only when its reply is saved, or
  when the student deleted the chat meanwhile. Closing the page changes nothing:
  the reply is still written, saved and charged. A message that needs more than a
  whole day's credits because of its document is refused before the hold
  (`overWholeDay` in the meter), and the line under the box says so.
- `OUTPUT_TOKENS_PER_ITEM` (50 per card, 120 per question) was measured on
  2026-12-23 on a long source. Measure again when a model changes.
- Capped sets store the charged credits on their `UsageEntry`. The real cost
  is in the `[usage] quote cap applied` log line. So do chat messages, "ask
  again" and paper details. Only section Draft stores the uncapped usage.
- Groq sometimes rejects its own JSON (`json_validate_failed`). For cards and
  questions, `src/lib/ai/providers/index.ts` reads the rejected text and
  `document-generation.ts` keeps the good items. That text is never logged.

### Things that will bite you

- **Every write to `UsagePeriod` must stay one self-contained statement.**
  `DATABASE_URL` is the transaction pooler (6543). Session advisory locks and
  interactive `prisma.$transaction` callbacks are unsafe there. The conditional
  `UPDATE` is what makes the gate correct, not lucky.
- **A turn is not a provider call.** One chat message can be three calls — a
  failed Gemini attempt, a Groq draft and its reformat pass. All of
  them land on one `UsageEntry`. The fallback path genuinely costs ~45% more
  for the same question; see the note in the plan about absorbing that.
- **`recordProviderUsage` throws in development when no context is active.**
  That is the point. A model call outside `runMetered` is a hole in the
  allowance and is otherwise completely silent — the feature works, the bar
  just never moves. If you add an AI feature and it throws, wrap the entry
  point; do not soften the guard.
- **Credits stop the app; Gemini requests only stop Gemini.** The bar shows
  credits alone. When the day's Gemini requests run out, every chain skips
  Gemini (`src/lib/ai/turn-attempts.ts`) and only a PDF that Gemini has to open
  itself is refused. Settings says how many requests are used.
- **Cleanup retries once.** Release and settlement are idempotent. If both
  attempts fail, the hold is eligible for expiry after five minutes and a
  later metered request sweeps it.

### Calibration

`UsageEntry` keeps `estimatedCredits` next to `actualCredits` precisely so the
weights can be fitted from real traffic. A capped turn stores its charge there,
so for those use the entry's tokens or the log line. First thing worth looking at:
`OUTPUT_FILL` (0.6) is the largest error source for short chats — a real reply
of 31 output tokens against a 2048 ceiling currently reserves ~7x what it
costs. The hold is released when the turn settles. Until then it can make the
gate refuse another request earlier than necessary.

Also watch the share of rows with `tokensMeasured: false`. That is the accuracy
metric for the whole system; if it climbs, a provider has stopped returning
usage and the bar is drifting toward guesswork.

**PDF pages.** A PDF is priced at 520 tokens a page (`TOKENS_PER_PDF_PAGE`),
from `Document.pageCount`. The server saves the count when it first reads the
file; without one, `estimatePdfPages` guesses from the file size. PDFs read
before 28 December 2026 aren't read again, so they get theirs from this:

```
npm run save:page-counts             # reads only, prints numbers only
npm run save:page-counts -- --write  # fills in empty counts
```

Look at the first before running the second. Stopping it is safe: run it again
for the rest. It needs the dev packages, since vitest's Vite loads the app's own
price rules.

Key modules:

| File                                    | Role                                                  |
| --------------------------------------- | ----------------------------------------------------- |
| `app/_lib/usage/limits.ts`              | Constants and bands. Client-safe, no Prisma import.   |
| `app/_lib/usage/credits.ts`             | Pure credit / estimate / complexity math.             |
| `app/_lib/usage/estimates.ts`           | Turns app inputs into a hold.                         |
| `app/_lib/usage/period.ts`              | Period lifecycle, the atomic SQL, the snapshot read.  |
| `app/_lib/usage/meter.ts`               | `runMetered`, `beginMeteredTurn`, `recordProviderUsage`. |
| `app/api/usage/route.ts`                | `GET` snapshot. Authenticates itself — proxy skips `/api`. |
| `app/_components/usage/`                | The provider, the popover block, the settings panel.  |
| `app/_components/ui/usage-meter.tsx`    | `ProgressBar` + `UsageMeter`.                         |

---

## 5. Testing setup

Playwright scripts live in the session scratchpad and are **not** in the repo, so
they will not follow you. The pattern, if you want to rebuild it:

1. Create a Supabase auth user.
2. Log in once through the UI — the app's `User` row is created on first visit,
   so seeding SQL before this fails.
3. Seed documents with raw SQL.
4. Drive the browser with Playwright.
5. Delete storage objects **before** deleting the auth user (cleanup looks the
   user up by email).

Two traps that cost time: the widget's per-document threads persist for 24
hours, so a test that assumes a fresh conversation must clear
`ChatSession where surface = 'WIDGET'` first; and asserting against the whole
chat panel can pass on text from an earlier exchange rather than the reply you
just triggered.
