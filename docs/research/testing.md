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
