# Research Workspace — Testing

The shared testing approach for the Research feature. `roadmap.md` names the
specific cases each phase owes; this document says how they are written, so no
phase has to re-explain the harness.

---

## 1. What exists

Vitest, Node environment, flat files in `test/*.test.ts`, configured by
`vitest.config.mts` with `clearMocks` and `restoreMocks` on. Prisma, Supabase,
and Next cache boundaries are mocked; nothing contacts a deployed Supabase
project or mutates developer data.

```bash
npm test          # once
npm run test:watch
npm run typecheck && npm run lint && npm run build
```

CI runs locked install, Prisma validation, tests, typecheck, lint, a production
build, and a production-only dependency audit.

> Two project docs are stale on this point and should be corrected separately:
> `docs/architecture/overview.md` says "there is no test runner" and
> `docs/architecture/security.md` lists "no tests" as a known gap. Both predate
> the Vitest suite. Out of scope for the Research work — noted so nobody plans
> around them.

---

## 2. The established pattern

Follow `test/ownership.test.ts` and `test/usage-meter.test.ts` exactly. Mocks are
hoisted, the module under test is imported *after* the mocks, and assertions are
made against the arguments a query was called with rather than against a
database.

```ts
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ findFirst: vi.fn() }));

vi.mock("@/src/lib/db/client", () => ({
  prisma: { researchProject: { findFirst: mocks.findFirst } },
}));

import { getOwnedProject } from "@/src/features/research/server/projects";

describe("research project ownership", () => {
  beforeEach(() => mocks.findFirst.mockReset());

  it("scopes the lookup to both project and user", async () => {
    mocks.findFirst.mockResolvedValue({ id: "p1" });
    await getOwnedProject("user-1", "p1");
    expect(mocks.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: "p1", userId: "user-1" } }),
    );
  });
});
```

**Asserting on the `where` clause is the point.** The security model is "filter
on `userId` in the query, never in application code after the fetch"
(`docs/architecture/security.md`). A test that seeds two users and checks the
result would pass against a query that fetched everything and filtered in JS;
this one does not.

---

## 3. What gets tested, by kind

### Always — pure `domain/` logic

These need no mocks and are where most of the value is. Every one of them is a
module deliberately kept free of Prisma so it can be tested this way.

| Module | What the tests pin down |
| --- | --- |
| `citation-format.ts` | APA7/MLA9/IEEE/Chicago output for: one author, two, 3–20, 21+, no author, no year, no DOI, a book, a preprint, a website. Snapshot-free — assert the string |
| `citation-validation.ts` | Every rule in `grounding-and-citations.md` §8, one test each |
| `templates.ts` | Each template produces the expected slots in the expected order, with no duplicate `order` |
| `access-tier.ts` | The full truth table of stored state → tier, including `INSUFFICIENT` extraction and a nulled `documentId` |
| `source-card.ts` / `project-fields.ts` | A malformed, truncated, or wrong-typed Json blob yields typed defaults and never throws — the `readProgressEventMetadata` contract |
| `limits.ts` consumers | Threshold behaviour at n−1, n, n+1 |
| `staleness.ts` | Artifact `sourceIds` vs current qualifying sources: added, removed, reordered, unchanged |
| `phases.ts` | Next-step resolution for every phase |

### Always — ownership

One test per `server/` read or write that takes an id from a request. Assert the
`where` clause carries `userId`. Include the nested cases, which are the ones
that get missed: a note is reached through a section which is reached through a
project, and the query must still filter on `userId` directly rather than
trusting the parent chain.

### Always — refusals

Every refusal in `grounding-and-citations.md` §5 gets a test proving the AI call
is **not made**: assert the provider mock has zero calls, not merely that an
error was returned. A refusal that still spends a Gemini request is a bug the
error message hides.

### Always — metering

For each new `UsageFeature`, one test proving `runMetered` (or
`beginMeteredTurn`) wraps the provider call, and one proving a `UsageLimitError`
surfaces as the feature's normal `{ message }` form state rather than a crash.

### Where it earns it — UI

`@testing-library/react` is available and jsdom is installed. Use it for the
few components with real logic — the assist-mode picker's gating on
`researchDraftMode`, the staleness banner's thresholds, the source card's
degraded/unverified badge combinations. Do not write render tests for layout.

**`vitest.config.mts` sets `environment: "node"` for the whole suite, so a
render test needs the per-file docblock** as its first line:

```ts
// @vitest-environment jsdom
```

Per file rather than globally: almost every test here touches no DOM, and
standing one up for all of them would cost seconds on every run to serve a
handful of files. `test/ask-about-selection.test.tsx` is the worked example.

Two jsdom gaps to expect, neither of which weakens the test:

- **No layout engine.** `Range.prototype.getBoundingClientRect` is not
  implemented and *throws* rather than returning zeros. Stub it in a
  `beforeAll` when the component measures anything; the coordinates are the
  one thing a render test could not assert anyway.
- **`selectionchange` does not fire** for a programmatic selection. Build the
  selection for real with `document.createRange()`, then dispatch the event by
  hand — the selection is genuine, only the notification is delivered.

Auto-cleanup does not register either, because `globals` is off. Call
`cleanup()` in an `afterEach` yourself.

The two-pill selection bar shipped untested because none of this was written
down and the global `node` environment made a render test look impossible.

### Not tested

Provider responses, network behaviour, streaming transport, and anything
requiring a live Supabase or a real model. Scholar adapters (R7) are tested
against **recorded fixture JSON** committed to the repo, never against the live
APIs.

---

## 3a. Known trap — a green test is not evidence the rule fires

The R3-19 manual pass (18 September 2026) found three defects. **All three had
passing unit tests.** That is the finding worth keeping, more than any of the
three individually: the suite was not thin, it was aimed slightly beside the
target in each case. Two are written up in
[`grounding-and-citations.md`](./grounding-and-citations.md) §8a. The third is
here because it is a testing failure rather than an integrity one.

`supportingRows()` in `domain/coverage.ts` decides whether a sub-question has
any sources behind it, by matching the question's terms against the cards. It
counted a sub-question as supported when **any** card matched **any** word
longer than four characters. On a real collection that rule can never fire: a
review of screen time and attention has every card saying "screen" and every
card saying "outcomes", so every sub-question was fully supported by all twelve
sources. The scaffolding verbs made it worse — a sub-question phrased "does X
relate to Y" could hang its entire coverage on the word "relate", which is its
grammar, not its topic.

The tests were green because the fixture cards had **deliberately varied
vocabulary**, one card per topic, no shared subject. That is a reasonable
fixture and an impossible collection. The one input shape the rule exists to
handle — a set of papers about the same thing, which is what a literature
review *is* — was the shape never tested.

Two rules come out of this:

1. **Test a rule on the input it exists to handle, including the degenerate
   one.** For anything scoring one text against a collection, that means a
   collection whose members are all alike. Distinct-looking fixtures make a
   discriminating rule look like it discriminates.
2. **For a heuristic, assert the negative.** Most of these tests asserted that
   a warning appears when it should. Not one asserted that it *stays silent*
   when it should, or — the case that actually broke — that it *appears* on a
   realistically homogeneous collection. A rule that always returns "supported"
   passes every positive-only test suite ever written for it.

The same reasoning applies to the direction a heuristic fails in, which is a
product decision the test has to encode: a student who reads a coverage warning
drops a sub-question, so an unfounded warning costs more than a missed one.
`supportingRows()` now returns "supported" — says nothing — when no term can
discriminate, and there is a test pinning that.

---

## 4. Fixtures

Add `test/fixtures/research/` when R2 lands:

- `source-card.json` — a well-formed card, used everywhere
- `source-card-malformed.json` — truncated mid-object
- `synthesis-response.json` — a well-formed structured synthesis
- `synthesis-hallucinated-citation.json` — contains `[S9]` where the pack has 4
  sources, and a bare `(Reyes, 2021)` — the fixture that proves the validator
  works
- R7: `openalex-search.json`, `crossref-work.json`, `arxiv-query.xml`,
  `semanticscholar-search.json`, plus one malformed variant of each

The hallucinated-citation fixture is the single most important test asset in the
feature. Write it in R3 and never delete it.

---

## 5. Definition of "tested" for a phase

A phase is not done until:

1. Every pure `domain/` module it adds has tests.
2. Every `server/` entry point taking a client-supplied id has an ownership test.
3. Every refusal path it introduces has a no-AI-call test.
4. Every new `UsageFeature` has a metering test.
5. `npm test && npm run typecheck && npm run lint && npm run build` passes.
6. The two boundary greps from `docs/architecture/overview.md` return nothing:

```bash
for f in $(grep -rl '"use client"' src/ app/); do \
  grep -Ho 'from "@/src/\(features/[a-z-]*/server\|server/\|lib/db\|lib/config/env\)' "$f"; done

grep -rn 'from "\.\.\?/' app/ src/
```

---

## 6. Manual verification checklist

Some things the suite deliberately does not cover. Run these once per release
milestone (R3 and R6), on a real account with real providers:

- A scanned, image-only PDF is refused at add time with the scanned-PDF message,
  and never reaches synthesis.
- Synthesis with 3 sources succeeds; with 2 it refuses and spends nothing —
  check the usage bar before and after.
- Adding a 12th source does not silently drop the 1st from the next synthesis;
  the "sources included" list names all 12.
- Deleting a document behind a source leaves the citation in the reference list.
- The account JSON export contains every research table.
- Account deletion succeeds with a project present — the failure mode
  `Document.user` once caused.
- Light and dark mode on every new surface.

### R6-12 localhost verification — 22 November 2026

The M2 walkthrough passed on localhost using a signed-in disposable account.
The fixture used a synthetic paper with an APA 7 journal entry, a second
unconfirmed reference, an empty Results section, an unaddressed sub-question,
and a Methods draft that measures perceived preparedness without a baseline
or comparison group. The existing database trigger processed a Draft write
followed by a Structure write for Methods.

- Review identified the empty section and the sub-question coverage gap.
  Its Methods link opened the saved Methods draft, whose current AI text
  was marked as Structure.
- One Gemini request produced seven findings and 11 grouped, section-linked
  defense questions. The findings identified the missing baseline and
  comparison group. Both artifacts saved with the same revision and only
  the one qualifying source card. The usage ledger settled one
  `RESEARCH_WRITING` entry for 57 credits.
- The signed-in Markdown download contained the APA 7 reference and matching
  author–date citations. It flagged the second reference's missing metadata.
  The optional appendix reported historical Draft assistance, the first-use
  date, and the required coaching scope sentence. The BibTeX download
  contained the stored article fields. Both files were inspected on disk.

The automated suite covers all four citation styles, the no-appendix export,
empty project export, history with no recorded AI writing, invalid review
citations, and the export route's authentication, ownership, and rate limit.
No schema change or DOCX converter is required for this phase.

### M2 release-candidate acceptance — 30 November 2026

The signed-in check used the **Screen Time and Adolescent Attention** project
on local development (localhost).

- **Review** reported empty Discussion and Appendix sections, flagged Methods
  for an alignment check, and identified unaddressed sub-questions, unassigned
  sources, and sources missing from the draft.
- The Markdown download contained the research question, the student's
  writing and its citation, and the APA 7 reference list. It marked
  unconfirmed entries and used stored metadata. The paper contained only
  student writing, with AI assistance disclosed separately in the appendix.
- After Methods was regenerated as a Structure scaffold, its AI-use appendix
  entry still read “AI drafted prose.” The appendix ended with the required
  coaching scope sentence.
- The check found HTML-escaped ampersands and duplicate Appendix headings.
  The corrected download was re-checked for plain ampersands and distinct
  Appendix headings.

The check covered one project and Markdown only. DOCX is outside the gate
under [`roadmap.md`](./roadmap.md) §9. The single Structure run charged 34
credits against a quote of up to 62. M3 deployment verification remains
pending.

### R7-15 Scholar Search verification

[#157](https://github.com/KianAngeles/Thales/pull/157), merged on 23 November
2026, records live OpenAlex and Crossref requests against an isolated
integration database. A signed-in localhost check imported a Crossref DOI as
a metadata-only source and repeated the lookup to confirm **In this project**.
Semantic Scholar enrichment was stubbed for that walkthrough.

The provider suite uses recorded work metadata and Atom fixtures. It exercises
filter mapping, OpenAlex cursors, Crossref offsets and DOI lookup, the arXiv
lease against the actual cache migration, optional Semantic Scholar enrichment,
and fallback when a provider is unavailable. The route and UI tests cover
authentication, project ownership, rate limits, the DOI manual-entry fallback,
and import of server-signed metadata.

The import tests verify exact DOI and provider-ID deduplication, title warnings,
and attachment to the existing source after an upload match is accepted. PDF
tests cover public-address checking and pinning, checked redirects, MIME and
size checks, and preserving the citation when an automatic fetch fails.
A source gains full-text access only after it has an owned, readable document.

arXiv, Semantic Scholar enrichment, pagination, and automatic PDF validation
are covered by fixtures or automated checks. A live pass for those paths and
deployment provider verification are still to be done. The deployment check
requires the cache migration and a monitored `SCHOLAR_CONTACT_EMAIL`.
OpenAlex cursors beyond page one also require `OPENALEX_API_KEY`.

Search by meaning, its keyword fallback and their paging are covered by a
recorded two-paper fixture and mocked tests. A live check on 22 December 2026
used 12 OpenAlex requests. Search by meaning answered a question with papers on
the topic, and its year filter worked. OpenAlex refused it 6 times and one search
ran past the app's 5-second limit. A pasted title came first through the keyword
fallback. On 23 December the book chapter, preprint and **Open access only**
filters and a second page of both kinds of search worked in the running app.
Search by meaning also accepted `publication_year:2021-2027`. Still to check live:
a year range with only an end year (`1000-2010`), which OpenAlex was too busy to
answer 3 times out of 3.

Crossref cannot apply **Open access only** or **Review**, so automatic search
skips it as a fallback for those filters. An explicit Crossref search still
allows those combinations in the form and returns no matches. arXiv accepts
**Any type** and **Preprint**, and Semantic Scholar is enrichment only. See
[`scholar-search.md`](./scholar-search.md#fallback-behaviour).

### Checklist written before R5's manual pass

These items needed manual coverage when the checklist was written. The R5
follow-ups below record what was exercised.

- **Dark mode on the real Draft tab.** R5-8 and R5-9 were checked in light and
  dark only from isolated component screenshots: the real components, fixture
  data and the built stylesheet, rendered by headless Chrome outside the app.
  Not the running app — the app shell, the workspace tabs, a real section with
  a real pack, the theme switched in Settings. This is the gap R4-15 left for
  the Outline tab (§6a, *Not covered*), and R5 repeats it unless the pass
  walks the Draft tab in dark as methodically as in light.
- **The cost line against a live charge.** The hold the picker shows is tested
  to equal the hold the action takes. Nothing has compared either with what a
  live run is actually charged (#126).

---

### R5-14 verification — completed 22 November 2026

The full suite, typecheck, lint, production build and Prisma schema validation
passed on 12 November. The tests use mocked providers and ownership boundaries,
and ephemeral PGlite for the SQL triggers. The live localhost checks below
completed on 22 November.

| R5 requirement | Automated evidence |
| --- | --- |
| Mode permission matrix and server gate | `research-assist-mode`, `research-draft-action`, `research-draft-mode-preference`, `research-draft-mode-setting` tests |
| Section ownership and scoped sources | `research-section-draft`, `research-section-text-action`, `research-draft-assist`, `research-source-pack` tests |
| Separate writing columns, preserved student text, citation insertion | `research-section-editor`, `research-section-text`, `research-citation-picker`, `research-section-citations` tests |
| Provenance stamps and assistance high-water mark | `research-draft-provenance-sql` executes the migration trigger in PGlite; `research-section-draft` checks permitted write fields |
| Citation closure and read-only critique | `research-drafting`, `research-section-citations`, `research-critique`, `research-critique-action`, `research-critique-panel` tests |
| Activity, refusals and failed bookkeeping | `research-draft-action`, `research-progress-event` tests |
| Client/server boundary | `research-client-boundary` rejects server imports, including type-only imports, in Research client components |

The audit found two client components importing `SectionAssist` as a type from
`server/draft-assist`. That was not a runtime leak, but contradicted the layering
rule. The DTO now lives in `domain/assist-mode`; all its consumers read it there.
The app-wide boundary audit found no runtime server imports in client modules.
The relative-import check still finds `app/layout.tsx` importing `./globals.css`,
the existing stylesheet import, rather than an application-module dependency.

**Initial manual checks not run:** the browser tool returned "The browser access host is
unavailable." No live account, provider generation, deployment database or usage
charge was exercised in this pass. Before declaring R5 complete:

- [x] On a real project, Coach returns questions without writing either column
  (native Chrome follow-up, 12 November 2026; on-screen evidence described below).
- [x] Opt into Draft for one section; generate against only its assigned sources,
  verify the AI label, separate storage and provenance survive reload
  (live generation on 12 November and localhost reload on 22 November).
- [x] Insert and save a citation; verify its chip and source destination
  (native Chrome follow-up, 12 November 2026; destination opened via its observed URL).
- [x] Critique a real paragraph with a deliberately unsupported claim; verify
  useful feedback and unchanged student/AI text and visible provenance
  (live runs on 12 and 22 November).
- [x] Walk the real Draft tab, picker and critique at desktop and phone-width
  browser layouts in both themes, including keyboard interaction and long
  content (desktop Chrome reflow on 22 November).
- [x] Compare each mode's displayed hold to a live charge. The measurements
  are baseline observations for issue #126.
- [x] Verify saved draft activity lights "any activity" and does not count under
  "review only" on a real account (localhost, 22 November).
- [x] Exercise account export, owner isolation, and study-data deletion on
  disposable test data (localhost, 22 November).

**Partial live follow-up (12 November 2026).** After restarting the local dev
server outside the network-restricted sandbox (Supabase requests had failed with
`EACCES`), native Chrome accessibility observations confirmed authenticated Study
Partner, the Research library and the real Draft tab of the existing screen-time
verification project. On its empty Methods section, Save and Critique were
disabled, Structure/Draft were disabled with the missing-source explanation,
Coach was available with a 49-credit estimate, and student/AI areas were separate.
No text was edited, no generation was requested and no allowance was spent.

This is not the R5 Definition of Done pass. A screenshot showed a dark Draft
surface but the window was partly offscreen, so it does not establish responsive
or theme correctness. The native maximize action unexpectedly minimized the
window; rebinding could not recover it (`window is minimized`). The live
generation, citation, critique, provenance and charge checks above remain open.

**Live Coach follow-up (12 November 2026).** The user approved live AI tests
within 1,000 app credits and manually clicked Ask the coach after native input
proved unreliable. The Methods section returned four structured questions with
considerations and justification prompts, rather than paper prose. The student's
word count remained zero, Save remained disabled, and the AI column still read
"No AI text has been generated for this section." This confirms the visible
Coach/no-writing contract; no direct database provenance check was made.

The displayed hold was 49 credits; remaining credits changed from 1,000 to 964,
so the displayed credit delta was 36 (hold approximately 1.36 times that delta).
The account meter showed 6%, which must not be treated as 60 credits: it also
tracks the Gemini request cap. This is one Coach observation, not calibration
evidence for Structure, Draft or Critique, and does not close issue #126.

**Live Critique follow-up (12 November 2026).** The user saved the deliberately
unsupported sentence "Daily social media use always causes lower attention in
every teenager" in Methods and manually ran Critique. Native Chrome showed one
`Unsupported claim` finding for paragraph 1, quoting the exact sentence and
asking for a citation, particularly given "always" and "every". The provider was
labelled Gemini (`gemini-2.5-flash`). The panel disclosed that this section had no
source cards and that feedback did not verify factual accuracy.

The text area still contained the same sentence, the state read Saved, Save was
disabled and the AI column remained empty. Remaining credits changed from 964
to 957, a displayed delta of 7. This verifies useful live feedback and the
visible non-rewriting behavior; database provenance was not inspected, so that
part of the checklist remains open. The deliberately unsupported test text is
still saved in the verification project's Methods section.

**Live Citation follow-up (12 November 2026).** The user inserted Ramirez and
Patel 2016 and saved it in Methods. A full browser reload cleared the transient
Coach/critique reports; Read view retained the sentence and citation chip with
"All changes saved" and Save disabled. The chip pointed to this project's
`sources/cmu14ke7j0003jkv86fxcnw03`; opening that observed destination showed the
Ramirez/Patel 2016 synthetic test document. The source itself explicitly identifies
its contents as a software-testing fixture, not a real publication. No AI call
was made for insertion, save or navigation; remaining credits stayed at 957.
The earlier critique was also correctly marked outdated after citation insertion,
including after Save, before the full reload cleared it.

**Live Draft follow-up (12 November 2026).** After the user assigned Ramirez and
Patel 2016 to Methods, opted the section into Draft and generated, an owner-scoped
read of that exact section confirmed 10,971 characters in `aiContent`,
`assistMode` and `aiContentMode` both DRAFT, and the original student sentence
plus its stable citation preserved separately in `studentContent`. The source
pack held only `cmu14ke7j0003jkv86fxcnw03`; every stable citation in the generated
text named that source, with no out-of-pack citation. This verifies citation
closure, not that each claim is actually supported by the paper.

`aiFirstUsedAt` was stamped `2026-11-12T09:16:16.328Z`, and `aiStrongestMode`
was DRAFT. A `RESEARCH_SECTION_DRAFTED` progress event existed for the user.
Usage was SETTLED with measured tokens, Gemini `gemini-2.5-flash`, a 186-credit
hold and 95 actual credits (approximately 1.96 times). The prior Coach and
Critique entries confirmed 49/36 and 43/7 estimated/actual credits respectively.
The three live runs consumed 138 credits in total, within the approved limit.
These measurements do not close #126. Switching to weaker assistance and
checking the provenance high-water mark, visible labels after reload, actual
streak behavior, and the rest of the visual/account checklist remain open.

**Localhost follow-up (22 November 2026).** The existing verification project's
Methods section loaded with the saved student sentence and citation, a separate
1,489-word AI block labelled Draft, and the 12 November first-use date. A live
Critique run used one assigned source card and returned a citation mismatch for
the test sentence. The displayed allowance went from 1,000 to 986 credits.
The visible student text, AI text, word count and provenance date matched
before and after the run. No database comparison was made for this run.

Switching the section to Coach and fully reloading preserved the AI Draft label,
the draft and its first-use date. Draft was then restored without generating
new prose or using additional credits. The desktop dark view was checked with
the long draft, assistance picker and live critique report.

In the previously empty fourth section (Appendix), Structure used one assigned
synthetic source. It saved a separate AI scaffold and stamped first use on
22 November. Student writing stayed empty and the scaffold survived a reload.
The displayed hold was 104 credits. Available credits dropped from 986 to 962,
a 24-credit charge. The dashboard showed one action on 22 November under
Any activity. The same day was unmarked under Review only, and was marked
again after restoring Any activity.

The real Methods Draft and its live critique result rendered in Light at
desktop width. The citation picker opened with Enter, filtered to one project
source for `Ramirez`, and closed with Escape while Save stayed disabled. On
the narrow layout, Escape closed the workspace menu and returned visible
focus to its button. The Light report and the Dark empty-writing Critique
state were tested at roughly 384 CSS pixels using Chrome zoom. The fixed study
helper covered the final line at maximum scroll. Adding bottom padding to the
section editor let that line scroll clear, verified on the Dark empty-writing
state at the same width. Light Critique used a further 14 credits (962 to 948).
Dark theme and normal browser zoom were restored.

The follow-up phone-width pass used the real Methods draft at about 384 CSS
pixels in Chrome. In both themes, the citation picker focused its search,
filtered `Ramirez` to one result, let Tab focus the result, and closed with
Escape. The wrapped title could be scrolled clear of the helper. The saved
student text and citation were unchanged. The populated Dark critique report
flagged one unsupported claim using the assigned source card, and its final
line could scroll fully above the helper after the padding fix. This verification
run used 14 credits (948 to 934). The original Dark theme, normal zoom and
dashboard were restored. A targeted rerun of the account and research export,
ownership, and deletion suites passed all 105 tests.

**Disposable-account export (22 November 2026).** On localhost, a separate
account started with an empty Research library. The fixture added one project,
one manual source, one note, four template sections, and saved student text in
Introduction. The account JSON export contained all of those records under the
disposable owner. The exported Introduction held the exact student draft and
an empty AI field. The project from the prior verification account was absent.

After confirmation, **Delete study data** reported that one research project
was gone. The Research library was empty. A fresh JSON export for the same
account contained zero research projects, sources, notes, artifacts and sections,
and the preferences matched the original export. The sign-in account remained
available.

## 6a. The R4 manual pass — Outline (21 September 2026)

Driven in the browser over two days against a real account, project
`cmu14e6tn0000jkv8d99tlkqv`, on the free tier — the brief runs themselves were
answered by `gemini-2.5-flash`, not Groq. §6 above is the M1
checklist; this is the R4 equivalent, recorded here rather than in the roadmap
because what a pass *did not* cover is a testing fact and belongs next to the
harness that will have to cover it later.

**Most of R4's Definition of Done is now verified in the product rather than
only in the suite** — with one clause of it, and three whole areas, still
un-run. Read *Not covered* below before treating the Outline tab as done.

The clause is worth naming here rather than only in the list. The Definition of
Done reads "assigns their **eleven** sources across it, and can see at a glance
which sections have no support". What the pass actually drove was three sources
onto one section. That is enough to verify the assignment write, its
persistence, and the coverage derivation reacting correctly to it — but it is
not the distribution step, and an outline was never taken to full support. The
eleven-source figure recorded further down is the **brief-generation pack**,
which is a different thing; [#108](https://github.com/KianAngeles/Thales/issues/108)
is the proof that it is a different thing, since assignment demonstrably did
not reach brief content at the time of this pass. (Since D11, recorded
1 October 2026, a single-section brief grounds only on its assigned sources;
the whole-outline run still uses the project pack.) The two numbers sit close together and must not be
read as one result.

### Verified live

| Area | Result |
| --- | --- |
| Skeleton | "Create the outline" produced 4 IMRaD sections with word targets, 12,000 words across 4. **Cost nothing**, as `roadmap.md` §7 requires |
| Coverage flags | Named every unassigned section and listed every unassigned source, and updated correctly after **one** assignment of three sources onto one section — 4 unsupported sections → "3 of 4 sections", 12 unassigned sources → 9. Free. The derivation is verified; the full distribution is not (see *Not covered*) |
| Assignment persistence | Survived a reload; the badge moved from NO SOURCES to "3 sources". One section, three sources |
| Brief generation at scale | 11 qualifying sources and 4 sections **fit** — no refusal. This is the pack the call sends, not an assignment result; nine of those eleven were unassigned at the time |
| Mixed grounding | Introduction and Discussion show "What your sources contribute" with resolved chips; Methods shows Methodology Guidance badged PROCESS GUIDANCE with no chips; Results has no literature block at all; guidance appears **only** on the Methods slot; no raw `[Sn]` anywhere |
| Reorder | Survived a full reload — the Definition of Done clause in `roadmap.md` §7 |
| Middle delete | Deleted position 2, reloaded, numbering stayed 1, 2, 3 — the order gap closes in the same batch |
| Slot collision | Add "Appendix" → delete another section → add "Appendix" again → regenerate all. Both Appendix sections received **distinct** briefs. This is the case `deriveSlot`'s random suffix exists for, and it holds |
| Edits survive regeneration | Edited the Discussion brief, reloaded (shows EDITED BY YOU), regenerated all. The confirm dialog said "1 brief you edited by hand is kept by default" with overwrite as an **unchecked** opt-in; afterwards "1 brief you had edited was left as it was", the edit intact. Single-section regenerate warns "This replaces your edit." |
| Citation chips are locked | The brief editor refuses to let them be edited: "The sources on each point are the ones the validator resolved, so they cannot be edited here" |
| Light mode | Chips, badges, coverage warning and buttons all legible |

**The pre-flight refusal from [#105](https://github.com/KianAngeles/Thales/pull/105)
did not fire, and that is the correct result.** 11 sources across 4 IMRaD
sections fit. The predicted overflow was for **five** sections, so the
five-chapter template is where the pre-flight will actually matter. Anyone
testing it by hand should use five-chapter, not IMRaD, or they will conclude it
does nothing.

### Measured cost

| Run | Reserved | Actual |
| --- | --- | --- |
| First full brief generation (11 sources, 4 sections) | 81 credits | **189 credits** — about 2.3x |
| Regenerate, 3 of 4 sections rewritten | 81 credits | 170 credits — about 2.1x |

*Corrected 8 October 2026.* This table said ~49 reserved and 3.9x. The stored
hold (`UsageEntry.estimatedCredits`) was 81 on both runs. 49 is the old flat
default at Groq's provider weight; the runs were answered by `gemini-2.5-flash`,
which gives 81.

2.3x is below the 3-6x predicted on
[#101](https://github.com/KianAngeles/Thales/issues/101) but in the same
direction, and is logged there as evidence. The point worth carrying: the
under-estimate reproduced on a second feature, `RESEARCH_WRITING`, with a
different prompt and a different schema — so it was the reservation calculation
rather than anything about the synthesis call. #116 fixed it, and #101 closed
on 8 October 2026; the hold now runs 1.9–2.4x *over* the charge (#126).

### Found — filed, not fixed

| # | What |
| --- | --- |
| [#107](https://github.com/KianAngeles/Thales/issues/107) | **Methodology guidance crosses from advising into deciding, nondeterministically.** Same project, same inputs: one run wrote "The study design will be correlational…", the next wrote "Choose a research design (e.g., cross-sectional, correlational)…". The second is right; the first contradicts the panel's own label, "not a decision made for you". See §6b — this is the finding the pass exists for |
| [#108](https://github.com/KianAngeles/Thales/issues/108) | Section source assignment has no effect on brief content — Introduction had 3 sources assigned and its brief cited 11. Correct against `PROJECT`-level grounding as specced, and a product question for R5, where generation becomes section-scoped. Not a defect in R4 |
| [#109](https://github.com/KianAngeles/Thales/issues/109) | A custom section gets no word target; the number input renders empty. The add-section dialog never sends the field the action reads |
| [#110](https://github.com/KianAngeles/Thales/issues/110) | Three **unconfirmed** observations: the reorder arrows looked nearly invisible in screenshots, the settings tabs sometimes needed two clicks, and the accessibility tree reported two copies of each section's controls. **Checked on 27 September 2026 — none is an app defect.** The arrows measure 15.6:1 (light) and 16.0:1 (dark) against the quiet card, and 3.7:1 / 5.6:1 even disabled. The other two are the automation tool, not the page — see *Known trap* below |

### Known trap — an automated browser tab can be a background tab

Claude in Chrome drives tabs that Chrome may treat as hidden
(`document.visibilityState === "hidden"`). A hidden tab runs no
`requestAnimationFrame`, and React 19.2 reveals a completed streaming boundary on
an animation frame. So on any streamed page — the research workspace and
settings both — the server-rendered copy stays parked in a
`<div hidden id="S:n">` next to the live, hydrated one, until something paints a
frame.

That one mechanism produced two of #110's observations:

- **"Two copies of every control."** The snapshot tool reads `hidden`
  subtrees. On the outline project there were two `Research phases` tablists and
  64 `Move …` buttons; after one screenshot painted a frame, one tablist and 32.
- **"Tabs need two clicks."** Real clicks sent to the hidden tab were not
  delivered at all. Once a screenshot had brought the tab forward, one click
  switched the settings section every time.

Before filing a duplicated-DOM or lost-input finding from an automated pass,
check `document.visibilityState` and whether a `div[hidden][id^="S:"]` is still
present. Take a screenshot first, then measure.

### Not covered — do not read this as a full pass

- **The distribution step in the Definition of Done.** "Assigns their eleven
  sources across it" was never driven: one section received three sources, and
  the outline never reached a state with every section supported. What this
  leaves untested is the shape assignment has at scale rather than the
  mechanism — an outline where every section has sources, the unassigned list
  empties, and the coverage warning disappears entirely rather than counting
  down. The last of those is the one a heuristic is most likely to get wrong,
  on §3a's reasoning: nothing here proved the warning goes *silent*, only that
  it decrements.
- **Note filing, the move-not-duplicate behaviour.** The project has no notes, so
  "File notes" was disabled throughout. A note moves between sections rather
  than copying, and nothing here tested that.
- **Section B, the generic path** — a project with source cards but no
  synthesis, where briefs must degrade to structural-only and say so. Needs a
  second project with its own uploaded PDFs; the one used here had a synthesis
  from the start.
- **A dark-mode visual pass of the Outline tab.** Dark was the default for most
  of the run and nothing looked wrong, but it was never walked methodically the
  way light mode was.

---

## 6b. Known trap — an integrity boundary no test can see

§3a is about a rule that was tested beside its target. This is the harder case:
a rule with **nothing to test against**.

The methodology guidance in [#107](https://github.com/KianAngeles/Thales/issues/107)
came back as advice on one run and as decisions already made on the next, from
the same project and the same inputs. Both outputs are well-formed JSON. Both
fill every required field. Both pass `validateProse`. Both carry no citation, so
the bare author-year backstop has nothing to catch. Both render without a
warning.

The difference between them is **grammatical mood**, and nothing in the pipeline
looks at mood.

The separation R4 actually enforces is between grounding *levels* — `purpose`
and `avoid` are template constants no model writes, and `literaturePoints` is
typed as validated claims, so an unanchored sentence is demoted rather than
stored as a finding. That separation is structural and it holds. But inside an
`ADVICE` field the boundary is between **advising and deciding**, and that one
is not structural at all: "Choose a sampling method" and "A convenience sampling
method will be employed" are the same type, the same length, and the same shape.

Two rules come out of this:

1. **A boundary enforced only by prompt wording is not enforced.** Run 2 obeyed
   the current prompt and Run 1 did not, with no input difference to explain
   why. Where a boundary matters — and this one is the difference between a
   study tool and one that writes a student's methodology chapter for them — it
   has to be carried by the *shape of the output* or by a check that runs over
   it, the way citation closure is. **Both now exist**, in
   `domain/advice-mood.ts`: `GuidancePoint` splits the old flat string into a
   question, what to weigh, and what the answer must survive, and the check
   runs beside `validateProse` on the way in and again in the safe reader on
   the way out. The prompt wording lives in the same module as the check, so
   the two cannot drift.
2. **When a defect is invisible to the schema, capture the evidence as
   fixtures.** Run 1 and Run 2's real output are the only ground truth anyone
   has for this boundary, and they are now both fixtures in
   `test/research-advice-mood.test.ts` — the check is asserted to fire on Run 1
   and, per §3a's second rule, to stay silent on Run 2. A mood check that flags
   correct advice is worse than no check, because the failure direction here is
   the one `supportingRows()` also had to get right: dropping a line of advice
   costs the student less than handing them a decision under a badge saying it
   is not one.

   Both directions are mutation-checked. Removing the rescue clause fails the
   four "keeps advice" tests; making the check inert fails the eight rejection
   tests. A rule that passes only because its fixtures were conveniently
   distinct is the §3a trap, and that is what the mutation check is for.

3. **Say which layer is enforcement and which is detection.** The question
   format on `decision` is a contract: a question cannot state a decision as
   already made, so the violation has no shape to take. The commitment-language
   check over the prose fields is a heuristic, and is labelled as one in the
   module. Two independent signals have to agree before it rejects anything —
   the sentence commits to a choice **and** does not address the student —
   because either alone is far too broad. Recording this distinction matters
   more than the code: a heuristic presented as an enforcement is how the next
   §6b gets written.

4. **A heuristic's rescue clause is a hole in it, and gets the same scrutiny
   as the check.** All three findings on
   [#112](https://github.com/KianAngeles/Thales/pull/112) were in the
   permissive halves, not the detecting one, which is where a check written to
   fail safe naturally puts its defects:

   - The second-person rescue fired on *any* "you" or "your", so "Your study
     will use convenience sampling" — Run 1 with a possessive in front — was
     stored. A pronoun says the student is mentioned, not that they are
     addressed; where their study is the *subject* of the commitment, the
     sentence is about them rather than to them.
   - The check had no exemption for questions, so "Which sampling method will
     be defensible given the population?" bought a retry and was then dropped
     for asking. Layer 1's own reasoning — a question asserts nothing — had
     not been carried into layer 2.
   - `readGuidancePoint` served the generator and the safe reader from one
     default, so the legacy tolerance for a missing question (correct for a
     migrated row, which has none and never will) also let a *fresh* response
     skip layer 1 entirely. The callers ask different questions of the same
     value and now say so: `requireDecision` on the way in.

   The general form: when a check is deliberately built to fail in one
   direction, review the clauses that make it fail that way, not the ones that
   make it fire.

The general form, and the reason this sits in the testing document rather than
in `grounding-and-citations.md`: **the suite can prove an output is well-formed
and cannot prove it is honest.** Every integrity property that survives
serialization intact needs either a type that cannot express the violation, or a
manual pass that goes looking for it. R4 now has the second. It does not yet
have the first.

---

## 7. Hand-written SQL is verified by executing it

**Standing requirement for any phase that adds SQL Prisma cannot express** —
CHECK constraints, triggers, partial indexes, anything hand-appended to a
migration. R2 added two constraints and a trigger; R3 onward will add more.

No `shadowDatabaseUrl` is configured (roadmap.md §12, risk 13), so the migration
history cannot be replayed and nothing verifies that it still reproduces the
schema. `prisma validate` does not look at these objects at all — it will pass
happily against a schema whose constraints were dropped years ago. The fallback
that risk records is this: stand the SQL up in an ephemeral Postgres and run it.

`@electric-sql/pglite` is already a dev dependency. The pattern is
`test/research-source-sql.test.ts`:

- **Read the statements out of the migration file**, do not paste them into the
  test. A copy keeps passing after the file it was copied from changes, which is
  the one failure mode a test like this cannot afford.
- Stand up stub tables for whatever the migration's foreign keys point at, and
  skip the `ALTER TYPE` statements that touch enums earlier migrations created.
- Assert the accepted cases *and* the rejected ones, then **mutation-check**:
  delete the constraint or trigger from the migration, confirm the tests go red,
  put it back. A test for hand-written SQL that never saw the SQL missing has
  not been tested itself.

### Rejection cases must name the object that rejected them

A naive harness passes vacuously. Postgres folds unquoted identifiers to lower
case, so `INSERT INTO "ResearchSource"(documentId) ...` fails with

```
column "documentid" of relation "ResearchSource" does not exist
```

— and a test asserting only "this throws" goes green while the constraint it
meant to exercise was never reached. This is not hypothetical: the first draft
of the R2 review reported five passing rejection cases that had all failed on
the column name, and the one genuine defect it was written to find was hidden
behind an empty table.

So: **quote every identifier**, and assert the error message contains the
constraint name (`ResearchSource_access_check`), never merely that something
threw.
