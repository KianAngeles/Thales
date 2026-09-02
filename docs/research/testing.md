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

### Not tested

Provider responses, network behaviour, streaming transport, and anything
requiring a live Supabase or a real model. Scholar adapters (R7) are tested
against **recorded fixture JSON** committed to the repo, never against the live
APIs.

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
