# Research Workspace — Grounding, Citations, and Provenance

The integrity spine. Every rule here is a requirement, not a guideline, and
each one names where it is enforced. `PRODUCT.md` principle 2 — *never let an
AI response imply more grounding or confidence than it actually has* — is the
reason this document exists; research is the surface where violating it produces
a fabricated citation in a submitted thesis.

- Fields these rules constrain: [`data-model.md`](./data-model.md)
- When each rule lands: [`roadmap.md`](./roadmap.md)
- R7's discovery-specific rules: [`scholar-search.md`](./scholar-search.md)

---

## 1. The one rule that matters

> **A model may never emit a citation. It may only select one.**

Generation prompts are given a numbered list of the project's sources and must
refer to them by index (`[S3]`). The model never writes an author, a year, or a
title into a citation position. A post-generation validator resolves every index
to a `ResearchSource` row; an index that does not resolve is stripped and the
claim carrying it is demoted or dropped.

This is a *code* control. Prompt instructions like "only cite provided sources"
are necessary and insufficient — a model asked for references produces plausible
ones, and the failure is invisible to a student who is by definition not yet an
expert in the literature.

Enforcement: `features/research/server/citation-validation.ts`, called by every
module that persists model output — synthesis (R3), outline (R4), draft and
critique (R5), reference list (R6).

---

## 2. Access tiers decide what a source may be used for

`ResearchSource.access` is the gate. It exists from R2 so that R7 does not have
to retrofit it (see `data-model.md` §5).

| Tier | What is held | May be cited | May be screened | May enter grounded synthesis |
| --- | --- | --- | --- | --- |
| `METADATA_ONLY` | Title, authors, year, DOI, venue | Yes | No | **No** |
| `ABSTRACT_ONLY` | The above plus an abstract | Yes | Yes — themes and relevance triage only, always labelled | **No** |
| `FULL_TEXT` | Extractable text from a stored PDF | Yes | Yes | **Yes** |

Rules:

1. **Only `FULL_TEXT` sources are fed to a synthesis prompt.** Themes,
   contradictions, gap analysis, and any claim about what a paper *found* are
   built from full text alone.
2. **`ABSTRACT_ONLY` sources appear in the literature matrix and the reference
   list**, in a visually distinct row that says "abstract only — not analysed".
   They are legitimate to have read and to cite; they are not legitimate to
   summarise findings from.
3. **A source whose `Document.extractionStatus` is `INSUFFICIENT`** (a scanned
   or image-only PDF, which local library scans very often are) is
   `ABSTRACT_ONLY` at best, never `FULL_TEXT`. The refusal reuses
   `buildScannedPdfMessage` from `lib/ai/grounding/fallback.ts` and is surfaced
   **at add time**, not deferred until the student clicks Synthesize.
4. **Tier is derived, never student-set.** It is computed from what is actually
   stored, in `features/research/server/access-tier.ts`. A student cannot
   promote a source by asserting they read it.

---

## 3. Three grounding levels, labelled exactly as chat modes already are

The existing app distinguishes `GENERAL` from `DOCUMENT` chat so that a reply
never implies grounding it lacks. Research adds a third axis and reuses the same
labelling discipline and the same badge components.

| Level | Context given | May state | Must not |
| --- | --- | --- | --- |
| `PROJECT` | Cached source cards for all `READ` + `FULL_TEXT` sources | Findings, comparisons, contradictions, gaps — each anchored to `[Sn]` | Assert anything about a source not in the pack |
| `SOURCE` | One source's full text | Anything that source supports, with a page anchor | Compare across papers |
| `ADVICE` | Nothing. Project metadata only (field, level, paper type) | Process and methodology guidance — how an RRL is structured, what a sampling frame is | **Any empirical claim about the student's field**, any statement about what the literature says |

`ADVICE` is where the question coach (R1) and most methodology help (R4) run.
It is the mode most likely to drift into confident field-specific claims, and
the UI must label it as process guidance rather than findings.

### The student's grounding preference, and where it stops applying

`UserPreference.grounding` (`strict` / `balanced` / `open`) continues to apply
on top, through `groundingRule()` in `lib/ai/grounding/level.ts`, for anything
the student reads and moves on from.

**It is overridden to `strict` for any generation whose output is cached and
later reused as grounding for other work.** Not for a named list of surfaces —
for that property, so that anything acquiring it inherits the rule without this
section being amended again.

The reasoning is about blast radius rather than about accuracy in the moment.
An "open" preference is a reasonable choice for a study chat: the reply is read
once, the student can see what it is drawing on, and a stray sentence costs one
misunderstanding they are positioned to catch. A cached artifact is read by the
next generation instead of by a person. Nobody sees it stray, and what it says
arrives later as established fact in something built on top of it.

**The source card is the case in point.** One card feeds every synthesis in the
project for as long as the project lasts. A card written under an "open"
preference could describe a paper using things the paper does not say, and that
sentence would then be reduced, themed, and cited into the literature review —
the exact contamination this override exists to prevent, arriving through the
one route where the student never sees the original claim.

By the same property, `PROJECT`-level synthesis is overridden (its artifacts
are grounding for the outline and the draft), and so are R4's section briefs
when they arrive. Neither needs naming here to be covered.

**Drafted prose is out of scope.** A drafted section is the student's paper,
not grounding for a later generation — nothing downstream reads it as a source
of fact — so it keeps the student's preference and is governed by the citation
validator in §8 instead, which is the check that actually fits it.

**On the mechanism.** The override is not implemented by passing `strict` to
`groundingRule()`. That function's wording is about how far a *chat reply* may
stray from an attached document, which does not describe a structured
extraction task; the research generations state their own rules inline instead
— `SOURCE_RULES` in `server/source-cards.ts`, `ADVICE_RULES` in
`server/question-coach.ts`. The requirement is the behaviour, not the call.

---

## 4. Claim anchoring

Synthesis output is structured, not prose. Every claim is an object:

```ts
type SynthesisClaim = {
  /** The sentence a student will read. */
  text: string;
  /** Source indices the model asserted support this. Validated, never trusted. */
  sourceIds: string[];
  /** "p. 4", "Results". Optional — absence downgrades, see below. */
  anchors?: Array<{ sourceId: string; locator: string }>;
  /** Set by the validator, not the model. */
  kind: "finding" | "interpretation";
};
```

- A claim with **at least one resolving `sourceId`** is a `finding` and renders
  with source chips the student can click through to the source card.
- A claim with **no resolving `sourceId`** is either dropped or demoted to
  `interpretation` and rendered in a visually distinct, clearly labelled block.
  It never renders looking like a finding.
- A claim whose `sourceIds` resolve but which cites a source **not in the pack
  that was sent** is dropped outright and logged. That is the model
  hallucinating a source that happens to exist elsewhere in the project, which
  is the subtlest failure mode and the one that most looks correct.

Prose-shaped output (the drafted RRL paragraph in R5) carries `[Sn]` markers
inline, validated by the same module and then rewritten to the stable
`[@sourceId]` form a section stores (§8b). It is rendered in the project's
citation style only at export (R6), from those stable markers.

---

## 5. Refusal thresholds

Refusing is a first-class outcome, matching `resolveFallbackGrounding`'s
existing `unavailable` branch.

| Condition | Behaviour |
| --- | --- |
| Fewer than **3** `FULL_TEXT` + `READ` sources | Synthesis is refused with a specific message naming how many are needed and how many qualify. Not attempted thinly. |
| A source card is missing for a source in scope | That source is excluded from the pack and named in a "not included" list under the result. Never silently skipped. |
| No AI provider configured | Reuses the existing `isAnyChatProviderConfigured()` message |
| Every source in scope is `INSUFFICIENT` | Refusal explains scanned PDFs specifically, via `buildScannedPdfMessage` |
| The student asks the project chat for a citation the project does not contain | The assistant says so and offers to add a source. It does not produce the citation. |

The threshold of 3 is a product judgement, cheap to change, and lives as a
named constant in `domain/limits.ts` rather than inline.

---

## 6. Fallback provider labelling

The existing chain (Gemini → Groq → OpenRouter) applies unchanged, and every
existing label applies. Two Research-specific additions:

1. **`ResearchSource.cardDegradedGrounding`** is set when a source card was
   built from extracted text rather than a direct PDF read. This matters more
   than it does for a chat reply, because a card is *cached and reused for the
   life of the project* — every synthesis downstream inherits its quality. The
   source card UI carries the same provider badge treatment as a saved summary.
2. **`ResearchArtifact.degradedGrounding`** is set when the reduce step ran on
   a non-Gemini provider, or when any card in the pack was itself degraded.
   Degradation is transitive, and the UI says so: *"built from 11 sources, 3 of
   which were read as extracted text."*

`cardEditedAt` retires the warning for a hand-corrected card, mirroring the
contract `QuizQuestion.editedAt` already has with the unverified-answer-key
warning.

---

## 7. Writing provenance (R5)

`ResearchSection` stores `studentContent` and `aiContent` in separate columns
and never merges them in the database. This is what makes the disclosure in R6
a fact rather than an assertion.

| Mode | Model may produce | Written to |
| --- | --- | --- |
| `COACH` | Questions, prompts, gaps to address. **No prose the student could paste into the paper.** | Nothing — coach output is chat, not section content |
| `STRUCTURE` | Topic sentences, paragraph plan, transition scaffolding | `aiContent`, marked as scaffold |
| `DRAFT` | Full prose | `aiContent`, marked as draft |

Rules:

- `COACH` is the default for every new section. A section only leaves it by an
  explicit per-section choice.
- `aiFirstUsedAt` is set the first time `aiContent` is non-empty and is **never
  cleared**. Revising AI prose does not undo the fact that a model wrote the
  first draft, and an export that claimed otherwise would be the exact dishonesty
  this feature exists to avoid.
- `UserPreference.researchDraftMode` gates which modes the editor offers at all
  (`coach_only` / `up_to_structure` / `up_to_draft`, each naming what it
  permits), so a student — or, later, an institution — can turn full drafting
  off entirely. A section with no assigned source loses Structure and Draft.
  A student with no preference row gets `up_to_draft`, the default; a row
  holding an unrecognised value is read as `coach_only`, the safest rung
  (roadmap.md §11, settled and renamed 9 October 2026 — the values were
  `coach` / `off` / `assisted`; `domain/assist-mode.ts`).
- The **critique pass** reads `studentContent` and returns comments. It never
  writes to either column. Critique is available in every mode including
  `COACH`, and is the feature most worth making excellent. Since R5-6, "never
  writes" is structural rather than a convention:
  - `server/critique.ts` has no database access.
  - `actions/critique.ts` imports no writer.
  - The `CritiqueReport` it returns is frozen, has no field shaped like section
    content, and is refused by the one writer of section text.
  - A finding's quote must be the student's own words.
  - It writes no text into the paper, so it cannot raise the D12 high-water
    mark, for Coach's reason.
- The **section editor** (R5-8) is where the two columns become visible. The
  student's text is editable under "Your writing"; the AI's is read-only under
  "Written by AI", in its own panel, and is never counted toward the word
  target. A citation renders as a chip only when it names one of the project's
  sources; anything else is shown as unresolved, as written. The student's text
  is saved exactly as typed: nothing trims it, normalizes it or repairs a
  citation in it.

### The AI-use appendix (R6)

Generated from stored columns, with no model call:

> Sections 2.1 and 3.4 were drafted with AI assistance and subsequently
> revised. Sections 1.1–1.4 were written unassisted. Structural scaffolding was
> used in section 4.2. Literature synthesis across 11 sources was
> AI-assisted; all cited sources were supplied by the author. This appendix covers only text the AI wrote into the paper; coaching — questions and prompts that produced no text — is not recorded.

**The last sentence is part of every appendix, verbatim** (D12, roadmap.md
§11), including one that reports no AI assistance at all, because that is when
it matters most. Coach leaves no record (it writes nothing into the paper, and
capturing it would mean application code writing provenance), so without the
sentence a reader would take "written unassisted" to mean the AI was never
consulted.

This turns the integrity constraint into something a student actively wants,
and it is only truthful because of the two-column storage above.

**The appendix reads `aiStrongestMode`, never `aiContentMode`** (D12,
roadmap.md §11). `aiContentMode` is what produced the *current* AI text, and a
section drafted and then regenerated as Structure was still drafted — reading
the current mode would report scaffolding where a model wrote prose.
`aiStrongestMode` is the high-water mark the database keeps for exactly this:
never lowered, never cleared, never written by application code.

---

## 8. What the citation validator does, precisely

`features/research/server/citation-validation.ts` — pure enough to unit test
without a database, taking the source pack as an argument rather than querying
for it.

```ts
export type SourcePack = {
  /** Index in the prompt → source id. Built when the pack is assembled. */
  byIndex: Map<number, string>;
  /** Ids legitimately in scope for this generation. */
  allowed: Set<string>;
};

export type ValidationResult<T> = {
  value: T;
  /** Markers removed because they resolved to nothing. */
  droppedMarkers: string[];
  /** Claims demoted from finding to interpretation. */
  demotedClaims: number;
  /** Ids the model referenced that exist but were not in the pack. */
  outOfScopeIds: string[];
};
```

Responsibilities:

1. Parse `[Sn]` markers out of prose and structured claim objects.
2. Resolve each against `byIndex`; unresolved markers are removed from the text.
3. Reject any resolved id not in `allowed`.
4. Demote claims left with zero valid sources.
5. Reject any output containing an author-year pattern that is **not** an
   `[Sn]` marker — a regex catching `(Smith, 2019)` and `Smith (2019)` shapes.
   This is the backstop for a model that ignores the format instruction; on a
   hit, the whole generation is rejected and retried once with a stricter
   prompt, then failed with an honest message rather than shipped.
6. Return counts. Non-zero `droppedMarkers` or `outOfScopeIds` is logged via
   `createLogger("research.citations")` — a rising rate is the signal that a
   prompt or a provider has regressed.

Rule 5 is deliberately aggressive. False positives (a student's source is
genuinely named in a legitimate sentence) are handled by requiring the model to
name sources as `[Sn]` and letting the UI render the human-readable form, so
correct output never contains a bare author-year in the first place.

---

## 8a. Known traps — two ways this has already failed

Both were found by the R3-19 manual pass on 18 September 2026, both shipped,
and **both had passing unit tests while being wrong**. They are recorded here
rather than only in a commit message because neither is a typo — each is a
shape of mistake this document is specifically supposed to prevent, and each
will recur the next time a field is added.

### Trap 1 — a field that skips the validator is a field with no rule 5

`validateResponse()` in `server/synthesis.ts` passed claim bullets,
contradiction explanations, the gap justification and the mismatch line
through `validateProse`. It passed `theme.name` and `contradiction.summary`
through `.trim()`.

Those two are not minor fields — they are the headline a student reads before
anything else. On that path **rule 5 was never consulted at all**. A model that
returned a theme called `"Reyes (2021) and the attention debate"`, or a
contradiction summarised as `"Smith (2019) contradicts the others"`, had it
stored and rendered verbatim. The retry-with-stricter-prompt machinery above
never ran, because nothing looked.

What makes this worth writing down is that the invariant was *documented*. The
docstring on `validateResponse()` already said it threw "the moment an
author-year appears anywhere, including inside a contradiction's explanation".
The comment was right, the code did not do it, and the gap survived review and
a full unit suite — the tests asserted on the fields that were validated.

**The rule, stated so it cannot be skipped: every generated string reaching a
student passes through `validateProse` or `validateClaims`. Not most. Not the
ones that look like prose.** A new field on a synthesis response is not done
when it parses; it is done when it is validated. `.trim()` on model output is
the smell — if you are reaching for it, you are writing an unvalidated field.

### Trap 2 — a marker kept for the UI must actually be rendered by the UI

Rule 2 removes markers that resolve to nothing, and deliberately **keeps** the
ones that resolve, precisely so the UI can render them as clickable source
chips. That is a contract with two halves, and only one half was implemented:
`claim-chip.tsx` resolved markers inside claim bullets, and every other field
was rendered as plain text. A contradiction's explanation showed the student a
literal `[S3]` — a reference with no way to follow it, which is the exact
inverse of what §4 promises.

The validator was behaving correctly. The bug was that "keeps a resolvable
marker" was treated as an internal detail rather than an obligation on every
consumer. **If a field can contain `[Sn]`, it renders through `ProseWithChips`
— there is no plain-text path for generated text.** `test/research-synthesis-
markers.test.tsx` asserts on the whole rendered subtree rather than per field,
so a field added later is covered before anyone remembers it exists.

**The same obligation holds for a section's text and its `[@sourceId]`
markers (§8b).** The section editor and the AI-content block (R5-8, R5-9)
render them as chips, and show an unresolved one as unresolved. There is no
plain-text path for those either.

## 8b. Citations in a section's text (R5-5)

Settled 15 October 2026. A section's text lives on, is edited, and moves
between columns: a student may copy AI prose into their own text. So a
citation stored there names its source outright, as `[@sourceId]`, and never
by position in one generation's pack. `[S2]` means "the second source sent this
time". Copied out of that context, it resolves to nothing, or after a
regeneration to a different paper.

- **`[Sn]` is the model's selection syntax only.** Model prose bound for a
  section goes through `validateSectionProse`: §8 rule 5, closure over the
  pack, then each surviving `[Sn]` is rewritten to the `[@id]` it resolved to.
  No `[Sn]` is ever stored in a section. `aiPackSourceIds` stays, as the
  record of what the generation was given.
- **The model may only select (§1).** A `[@…]` in model output was not
  selected, so it is removed like an unresolvable `[Sn]`.
- **The student's own text is never changed.** `classifySectionCitations`
  sorts its citations into those that resolve to one of this project's sources
  and those that do not (hand-typed, deleted since, another project's, or a
  stray `[Sn]`). The editor and critique flag an unresolved one. Nothing strips
  it or refuses the save.
- **Rule 5 governs model output only.** A bare "Smith (2019)" in the student's
  own writing is theirs. Critique reports it (`findBareCitations`), and nothing
  rejects it.

Briefs and synthesis artifacts keep `[Sn]` with their stored pack order, as
before: they are regenerated rather than edited and copied, and
`ProseWithChips` renders them that way.

---

## 9. What is explicitly not attempted

- **No plagiarism detection.** Out of scope, unreliable, and a false negative is
  worse than no check.
- **No AI-text detection.** Same reasons, and the provenance columns make it
  unnecessary for our own output.
- **No claim of factual accuracy.** The guarantee is *this claim came from this
  source you uploaded*, not *this claim is true*. The UI language must be
  precise about that difference.
- **No verification that a student actually read a source.** `READ` is a triage
  state they set, and it is used for scoping, not as evidence.
