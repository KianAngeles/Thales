# R7 — Scholar Search and Source Discovery

The Sources tab implements this design. R7 landed on 23 November 2026
([#157](https://github.com/KianAngeles/Thales/pull/157)). §11 records the
dependencies from R0–R6.

The governing rule of this entire document:

> **Finding a paper's metadata does not mean Thales can read the paper.**

- Access tiers and what each may be used for: [`grounding-and-citations.md`](./grounding-and-citations.md) §2
- The columns R2 ships for R7's benefit: [`data-model.md`](./data-model.md) §5
- Phase tasks: [`roadmap.md`](./roadmap.md) §R7

---

## 1. Goal

Let a student search real scholarly databases from inside a project, see honestly
what Thales can and cannot do with each result, and import the ones they want as
`ResearchSource` rows with verified metadata.

The point is not convenience. It is that **a real DOI from a real registry
removes the fabrication risk entirely** for every source imported this way.
`metadataVerified` becomes true because a registry said so, not because a model
read a title page.

### Anti-goals

- Not a full-text search engine. Thales searches metadata; it does not index
  papers.
- Not a PDF acquisition tool. Thales links to open-access PDFs where a provider
  publishes one and never circumvents a paywall, scrapes a publisher, or
  proxies a request to a shadow library.
- Not a recommender. No "papers you might like".
- Not a replacement for the student's library access.

---

## 2. The three access tiers, restated as the design centre

Every discovered result lands in one of three states. The tier is derived by
`features/research/server/access-tier.ts` from what was actually obtained, never
from what the provider claims.

| Tier | Obtained | Reference list | Screening | Grounded synthesis |
| --- | --- | --- | --- | --- |
| **`METADATA_ONLY`** | Title, authors, year, venue, DOI | ✅ cited normally | ❌ | ❌ |
| **`ABSTRACT_ONLY`** | The above + abstract text | ✅ | ✅ labelled *abstract only* | ❌ |
| **`FULL_TEXT`** | An open-access PDF was fetched, stored, and extracted successfully | ✅ | ✅ | ✅ |

**A discovered source is `METADATA_ONLY` by default and is promoted only by
evidence.** Promotion to `FULL_TEXT` requires all four of: an open-access PDF
URL from the provider, a successful fetch, successful storage, and
`Document.extractionStatus === READY`. Any failure leaves the source at the tier
it already had, with a specific reason shown.

A metadata or abstract result can be added and opened directly at its PDF
upload form. A DOI found on an uploaded PDF can also suggest attaching it to an
existing discovered source, pending the student’s choice.

### Why the distinction is not negotiable

A literature matrix row that says *"Findings: reduced anxiety in 68% of
participants"* for a paper Thales has only ever seen the title of is a
fabrication, and it is the most convincing kind because everything around it —
the DOI, the journal, the year — is real. Tier is the field that prevents it,
which is why it is derived and not settable.

---

## 3. Providers

Four, queried in a fixed order with fallback. **All calls are server-side.**
Production enforces a request-nonce CSP from `proxy.ts` whose only permitted
cross-origin browser connection is the Supabase origin — a browser `fetch` to
`api.crossref.org` is blocked with no visible error. Discovery therefore runs
through `app/api/research/search/route.ts` and the adapters in
`features/research/server/scholar/`.

| Provider | Strengths | Abstracts | OA PDF links | Notes |
| --- | --- | --- | --- | --- |
| **OpenAlex** | Broadest coverage, good filters, cursor pagination, generous limits | Yes, as an **inverted index** that must be reconstructed | Yes (`best_oa_location`) | Primary. Cursor pagination after page one needs an API key |
| **Crossref** | Authoritative DOI registry; the metadata source of record | Rarely, and as JATS XML when present | No | Primary for **DOI lookup** and metadata verification |
| **Semantic Scholar** | Best abstracts, citation counts, `openAccessPdf` | Yes, plain text | Yes | Tightest rate limits of the four; treat as a bonus, never a dependency |
| **arXiv** | Preprints in CS/physics/maths | Usually | Published PDFs can be opened on arXiv. Automatic storage requires documented reuse rights. | Atom XML. One connection at a time and at least three seconds between starts. |

**Every rate limit, quota, and terms-of-use detail above must be re-verified
against each provider's current documentation at implementation time**, and the
contact address must be a real, monitored one. Adapters must handle
`429` and `503` by backing off and falling through, never by retrying tightly.

For OpenAlex, configure `SCHOLAR_CONTACT_EMAIL` with a monitored Thales address
for the User-Agent. `OPENALEX_API_KEY` is optional for first-page search and DOI
lookup and required to follow cursors beyond page one. OpenAlex replaced its
`mailto` polite pool with [API keys](https://help.openalex.org/api/authentication/).
The adapter searches titles, abstracts and keywords using the
[scoped search parameter](https://help.openalex.org/api/searching/), or by
meaning; see [How a query is searched](#how-a-query-is-searched).
Crossref uses `SCHOLAR_CONTACT_EMAIL` for its polite pool. An optional
`SEMANTIC_SCHOLAR_API_KEY` enables higher-confidence access to Semantic Scholar
enrichment. Apply the ScholarCacheEntry migration before enabling discovery.
The arXiv adapter uses that table to coordinate a deployment-wide request lease.

### How a query is searched

OpenAlex's keyword search only returns papers containing every word typed, so
a whole question finds little. The query decides the search:

- **3 words or fewer**, or text with quotes or capital AND, OR, NOT: the keyword
  search, with the text as typed.
- **Longer text:** [search by meaning](https://help.openalex.org/api/semantic-search/),
  with the text as typed. One request brings at most 50 papers, and later pages
  are cut from the cached answer.
- **If the search by meaning is refused, fails, finds nothing or takes over
  5 seconds:** up to 3 keyword searches with filler words dropped, stopping at
  5 papers. The panel and the chat card then show "Searched for: …". OpenAlex
  refuses free users when it is busy, so this happens often. A refusal does not
  hold back keyword searches or DOI lookups.
- **A pasted title** also runs the keyword search as typed, and a paper with
  exactly that title goes first. If the search by meaning brings nothing back and
  that keyword search found 5 or more papers, they are the answer.
- **arXiv** gets up to 5 keywords for longer text.

"Show more" never mixes the two kinds of search. If the cached answer has
expired and the search by meaning is refused, it shows an error to retry. The
rules are in `domain/search-keywords.ts` and `server/scholar/openalex-text.ts`.

### Fallback behaviour

Modelled on `lib/ai/provider-order.ts`, and deliberately *not* identical to it:

- **Automatic search** queries OpenAlex first. If OpenAlex cannot be reached,
  it tries Crossref if the filters are compatible. An empty OpenAlex answer stays
  empty, because Crossref would fill it with papers off the topic. Crossref cannot apply
  **Open access only** or the **Review** work type, so those filters skip
  Crossref fallback. Automatic search runs arXiv in parallel for relevant
  project fields or when **Preprint** is selected. An explicit arXiv search
  supports **Any type** and **Preprint**. Semantic Scholar enriches existing
  results with abstracts, OA links, and citation counts where available.
- **Failure is labelled, never silent.** If OpenAlex is down and results came
  from Crossref, the UI says which provider answered — the same discipline the
  provider badge on a chat reply already follows.
- **Total failure** returns an empty state that says the search services are
  unreachable and offers manual entry and PDF upload, which always work.
- No provider is required for the feature to be usable. Discovery is additive.

The panel currently allows unsupported combinations, such as an explicit
Crossref search with **Open access only**, and shows no matches without a
filter-specific explanation.

### Verification

[#157](https://github.com/KianAngeles/Thales/pull/157) records live OpenAlex and
Crossref requests against an isolated integration database. The signed-in
localhost check imported a Crossref DOI at metadata-only tier and repeated
the lookup to verify the **In this project** badge. Semantic Scholar was
stubbed in that walkthrough. Recorded fixtures and automated tests cover
arXiv, Semantic Scholar enrichment, pagination, and automatic PDF validation.
Live deployment verification is still to be done. See
[`testing.md`](./testing.md#r7-15-scholar-search-verification) for the scope.

---

## 4. Result normalization

Every provider is mapped into one shape before it touches the rest of the app.
`features/research/server/scholar/normalize.ts`, pure and unit-testable from
recorded fixtures.

```ts
export type ScholarResult = {
  /** Stable within a result set; "openalex:W2741809807". */
  key: string;
  provider: "openalex" | "crossref" | "semanticscholar" | "arxiv";
  externalId: string;
  doi: string | null;          // normalized: lowercased, bare, no https://doi.org/
  title: string;
  authors: Array<{ family: string; given: string | null }>;
  year: number | null;
  publication: string | null;  // journal or venue
  type: string | null;         // journal-article, preprint, book-chapter…
  abstract: string | null;
  citedByCount: number | null;
  isOpenAccess: boolean;
  pdfUrl: string | null;       // only when the provider publishes one
  landingUrl: string | null;
};
```

Normalization responsibilities, each a named function with tests:

- **DOI normalization** — strip `https://doi.org/`, lowercase, trim. The DOI is
  the join key for deduplication and must be canonical everywhere.
- **OpenAlex abstract reconstruction** — `abstract_inverted_index` is a
  `{ word: [positions] }` map and must be rebuilt into text. A malformed or
  missing index yields `null`, never a partial sentence.
- **Author parsing** — providers disagree on whether names are split. Never
  guess a split from a single string; store `{ family: <whole string>, given:
  null }` when it is not given separately, and let the student correct it.
- **Year** — Crossref publication dates are nested arrays with optional parts.
  Take the year or nothing.
- **Type mapping** — a small table onto the app's own vocabulary; unknown types
  pass through as-is rather than becoming "article".

Providers change their response shapes. Every adapter parses through zod and
**drops a malformed result rather than failing the search**, logging the drop
via `createLogger("research.scholar")`.

---

## 5. Search UI

A panel inside the Sources tab, not a separate page — discovery is an alternative
to "Add source", not a destination.

- Query box, plus filters: **year range**, **open access only**, **type**
  (article / review / preprint / chapter), **provider**.
- Results as cards: title, authors, year, venue, citation count, and — the
  element that carries the whole design — an **access badge**: *Full text
  available* / *Abstract only* / *Metadata only*, with a one-line explanation of
  what that means for synthesis.
- Each card offers: **Add to project** (imports at whatever tier is achievable),
  **Add and fetch PDF** (only shown when `pdfUrl` exists), **Open at publisher**,
  and — on already-imported results — **In this project**, disabled.
- Already-imported and duplicate results are marked in the list rather than
  hidden, so a student does not add the same paper twice by not recognising it.
- **Pagination is cursor-based** where the provider supports it (OpenAlex
  keywords), offset-based otherwise (Crossref `offset`, arXiv `start`, and
  OpenAlex by meaning, up to 50 papers). Never load more
  than 25 at a time; never auto-load subsequent pages.
- Empty states: no results; provider unreachable; query too short; project at
  its source cap.

---

## 6. DOI import

A distinct, simpler path that must exist because it is how a student with a
reading list actually works: paste a DOI, get a verified source.

1. Normalize the input — accepts a bare DOI, a `doi.org` URL, or an arXiv id.
2. Look up a DOI in Crossref (`/works/{doi}`), falling back to OpenAlex. Look up
   an arXiv ID in arXiv.
3. On a hit, create the `ResearchSource` with `metadataVerified = true` and
   `access = METADATA_ONLY` (or `ABSTRACT_ONLY` when an abstract came back).
4. On a miss, say so plainly and offer manual entry pre-filled with whatever was
   parsed. Never invent the record.

Batch paste (one DOI per line, capped at 20) is a reasonable extension and
should be metered by the same rate limit.

---

## 7. Duplicate detection

Run on every import, against the project's existing sources. Three tiers,
cheapest first:

1. **Exact DOI match** on the normalized DOI — decisive, blocks the import with
   an "already in this project" state.
2. **Exact `(externalSource, externalId)` match** — catches re-imports of the
   same provider record when no DOI exists.
3. **Fuzzy title + year** — normalized title (lowercased, punctuation and
   stopwords stripped) with a similarity threshold, and year within ±1 to allow
   for preprint/published drift. This one **warns rather than blocks**: it is a
   heuristic, and two genuinely different papers can share a title.

A fourth case matters and is easy to miss: **an uploaded PDF and a discovered
record that are the same paper.** After R7, uploading a PDF should attempt a
metadata extraction, and if a DOI is found, check it against discovered sources.
The `@@index([projectId, doi])` added in R2 exists for this.

Merging a duplicate — keeping the uploaded PDF's `documentId` and the discovered
record's verified metadata on one row — is the correct outcome and should be
offered explicitly rather than performed automatically.

---

## 8. Caching

Two reasons: provider rate limits are the binding constraint, and a student
refines the same query several times in a row.

```prisma
/// Cached scholarly-provider responses. Not user data — a search for
/// "self-efficacy" returns the same thing for everyone — so rows are shared
/// and carry no userId. Nothing personal is stored: the query string is
/// hashed, never kept in plain text alongside a user.
model ScholarCacheEntry {
  id String @id @default(cuid())
  /// "search" | "work"
  kind     String
  provider String
  /// sha256 of the normalized query + filters, or the normalized DOI.
  cacheKey String
  payload  Json
  expiresAt DateTime
  createdAt DateTime @default(now())

  @@unique([kind, provider, cacheKey])
  @@index([expiresAt])
}
```

- **TTLs:** search results 24 h; single-work lookups 30 days (a DOI record
  changes rarely).
- **No scheduler exists**, so expired rows are swept opportunistically from the
  search route, exactly as `sweepExpiredRateLimits` and
  `sweepExpiredReservations` already do.
- The cache **fails open**: a cache read error proceeds to the provider.
- Never cache a failed or partial response. A search by meaning is the one
  exception: it caches its readable rows even if one is malformed, so that later
  pages keep their place.

---

## 9. Rate limiting and abuse

Discovery is the first feature in the app that spends *someone else's* quota, so
it needs a limit even though it spends no AI credits — precisely the gap
`server/guards/rate-limit.ts` was written for.

Add to `rateLimits`:

```ts
researchSearch: { scope: "research-search", limit: 30, windowMs: 5 * 60_000 },
researchImport: { scope: "research-import", limit: 60, windowMs: 60 * 60_000 },
researchPdfFetch: { scope: "research-pdf", limit: 20, windowMs: 60 * 60_000 },
```

Keyed on user id. Fails open, like the existing rules. On top of that:

- A per-provider **server-side concurrency cap** so one popular moment does not
  make Thales a badly-behaved API client. A small in-process semaphore is
  acceptable here — unlike a rate limit, an approximation is harmless.
- Minimum query length of 3 characters, enforced before any provider call.
- Every outbound request sends a descriptive `User-Agent` with a contact address,
  which is what the polite pools require.

---

## 10. Fetching PDFs

Fetch is available only for provider-published open-access PDF URLs. For
arXiv-hosted links, Thales additionally requires a documented CC0, CC BY, or
CC BY-SA license before automatic storage. Students can open the paper on arXiv
and upload a copy they have permission to use. See the
[arXiv API terms](https://info.arxiv.org/help/api/tou.html).

1. Validate the URL: `https` only, host not private/loopback, and a redirect
   chain that is followed at most 3 times with the same checks each hop —
   discovery is a **server-side request from a URL a third party supplied**, so
   this is an SSRF boundary and must be treated as one.
2. `HEAD` first; require `application/pdf` and a size under the existing upload
   cap.
3. Fetch with a hard timeout, store through `lib/storage/documents.ts` under the
   same user-id-prefixed path scheme as an upload, and create a `Document` with
   `origin = RESEARCH_SOURCE`.
4. Run the existing extraction. Only on `extractionStatus === READY` does the
   source become `FULL_TEXT`.
5. Any failure is reported specifically — *"the publisher's link returned a login
   page"* — and the source stays where it was, with the manual-upload action
   offered.

Fetched PDFs count against the student's own storage and are deletable like any
document.

---

## 11. What R0–R6 must do so R7 is not a rewrite

This is the whole reason this document is written now. Each item is cheap today.

| # | Requirement | Lands in | Why it cannot wait |
| --- | --- | --- | --- |
| 1 | `ResearchSourceAccess` exists and is enforced from the first synthesis | R2 / R3 | Retrofitting a tier onto sources that already fed a synthesis means auditing every artifact ever produced |
| 2 | `access` is **derived**, in one module | R2 | If tier starts as a settable field, R7 inherits a security hole |
| 3 | `externalSource`, `externalId`, `externalFetchedAt`, `abstract` columns exist and are nullable | R2 | A migration against live source rows is avoidable work |
| 4 | `ResearchSource.documentId` is nullable and `SetNull` | R2 | A discovered source has no document at all; a required relation would make R7 a schema rewrite |
| 5 | `metadataVerified` exists and the reference list renders unverified metadata differently | R2 / R6 | The verified/unverified distinction is R7's main product benefit; the UI must already express it |
| 6 | Normalized DOI stored, with `@@index([projectId, doi])` | R2 | Deduplication has no join key otherwise |
| 7 | Manual source entry exists and is complete | R2 | It is the fallback for every paywalled paper, forever |
| 8 | Synthesis scoping already filters by tier and states which sources were excluded | R3 | R7 multiplies the number of excluded sources tenfold |
| 9 | The reference list is generated from stored fields only, never from a model | R6 | A discovered source's whole value is that its metadata is authoritative |
| 10 | `MAX_SOURCES_PER_PROJECT` is enforced in `domain/limits.ts` | R2 | Search makes adding 40 sources a two-minute activity |
| 11 | All external calls are server-side by construction | R0 (route shape) | The production CSP blocks browser calls to these hosts with no visible error |

---

## 12. Open questions for R7 (do not need answering now)

- Should a `METADATA_ONLY` source count toward the "you need 3 sources to
  synthesize" threshold? *Recommendation: no — the threshold counts what can
  actually be analysed.*
- Should Thales store a snapshot of provider metadata for reproducibility, or
  always re-fetch? *Recommendation: snapshot, with `externalFetchedAt` shown, so
  a reference list does not change under a finished paper.*
- Is a saved-search or reading-list concept worth having, or is the project's
  source list enough? *Recommendation: enough.*
- Institutional link resolvers (OpenURL / EZproxy) would turn many
  `METADATA_ONLY` rows into `FULL_TEXT` for students with library access. Real
  value, real complexity, and firmly post-R7.
