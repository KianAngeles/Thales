# Research Workspace — Data Model

Canonical definition of every Prisma enum, model, field, index, and constraint
the Research Workspace adds. The roadmap says *when* each arrives; this says
*what it is*. Nothing here is repeated in `roadmap.md` — phases link back to the
section they need.

- Product spec: [`research-workspace.md`](./research-workspace.md)
- Phasing: [`roadmap.md`](./roadmap.md)
- Layering rules: [`architecture.md`](./architecture.md)
- Integrity rules that constrain these fields: [`grounding-and-citations.md`](./grounding-and-citations.md)

---

## 1. Rules inherited from the existing schema

These are not new decisions. They are conventions already load-bearing in
`prisma/schema.prisma` that every Research model must follow.

| Rule | Where it comes from | Consequence for Research |
| --- | --- | --- |
| **Denormalize `userId` onto every owned row** | The note on `Summary.userId` — ownership reached through a parent cannot be filtered in one query, and leaves `orderBy: updatedAt` unindexable | `ResearchSource`, `ResearchNote`, `ResearchSection`, `ResearchArtifact` all carry `userId` alongside `projectId`, always derived server-side from the owner-scoped project lookup |
| **Every user relation is `onDelete: Cascade`** | `Document.user` was the one that was not, and it blocked `prisma.user.delete()` outright — the Data & privacy delete could not run | No Research relation may omit `onDelete` |
| **Snapshot what a generation was built from, as ids not relations** | `QuizSet.sourceDocumentIds` — a deleted document must leave its id behind rather than silently rewrite history | `ResearchArtifact.sourceIds String[]` |
| **Prisma cannot express `CHECK`; hand-written constraints must be re-appended after any baseline collapse** | `QuizSet_single_source_check`, per the comment on `QuizSet.documentId` | `ResearchSource` needs the same treatment — see §6 |
| **Single-statement writes only** | `DATABASE_URL` is Supabase's transaction pooler; no session outlives a statement, so interactive `prisma.$transaction(async tx => …)` and advisory locks are unsafe | Template-driven multi-row creation (R4 sections) uses `createMany`, never an interactive transaction — see §7 |
| **No scheduler** | `sweepExpiredReservations`, `sweepExpiredWidgetSessions`, `sweepExpiredRateLimits` all ride on traffic | Synthesis staleness is **computed on read**, never written by a job |

---

## 2. Enums

**`UsageFeature` gains four Research values, not three.** D7 chose three;
R2 amended it to four with `RESEARCH_SOURCE_METADATA`, because metadata
extraction runs behind every upload while a source card is an explicit,
rarer action — folding them together would report cards at several times
their real cost, which is the property D7 was decided for. The amendment
and its reasoning are in [`roadmap.md`](./roadmap.md) §11, under the
decisions table.

```prisma
enum ResearchPaperType {
  THESIS
  CAPSTONE
  TERM_PAPER
  RESEARCH_PROPOSAL
}

enum ResearchLevel {
  SENIOR_HIGH
  UNDERGRADUATE
  GRADUATE
}

/// Where the student is in the work. Advisory, not a lock: every phase is
/// navigable at any time. Drives the workspace's "next step" affordance and
/// the dashboard card, nothing else.
enum ResearchPhase {
  QUESTION
  SOURCES
  SYNTHESIS
  OUTLINE
  DRAFT
  REVIEW
}

/// Reading triage. EXCLUDED is deliberately a state rather than a delete:
/// an advisor asking "why isn't X in your review" needs an answer.
enum ResearchSourceState {
  TO_READ
  READING
  READ
  EXCLUDED
}

/// How much of a source Thales can actually read. This is the single most
/// important field in the model — it decides whether a source may participate
/// in grounded synthesis. See grounding-and-citations.md §2.
enum ResearchSourceAccess {
  /// Title, authors, year, DOI. Nothing readable. R7 discovery default.
  METADATA_ONLY
  /// Metadata plus an abstract. Citable, and usable for screening only.
  ABSTRACT_ONLY
  /// Extractable full text is held. The only tier admitted to full synthesis.
  FULL_TEXT
}

/// Where the source came from. Not cosmetic: it decides which metadata fields
/// are trusted and which are student-asserted.
enum ResearchSourceOrigin {
  /// The student uploaded a PDF. Full text, unverified metadata.
  UPLOAD
  /// The student typed it in (a book, an interview, a website).
  MANUAL
  /// R7. Came from Crossref/OpenAlex/Semantic Scholar/arXiv.
  DISCOVERED
}

enum ResearchNoteKind {
  QUOTE
  PARAPHRASE
  IDEA
  GAP
  QUESTION
}

enum ResearchArtifactKind {
  LITERATURE_MATRIX
  THEME_MAP
  CONTRADICTIONS
  GAP_ANALYSIS
  OUTLINE
  DEFENSE_QUESTIONS
  READINESS_REPORT
}

/// How much the model was allowed to write for a section. Stored on the
/// section because the export has to be able to say so honestly.
enum DraftAssistMode {
  COACH
  STRUCTURE
  DRAFT
}

enum CitationStyle {
  APA7
  MLA9
  IEEE
  CHICAGO
}

/// The shape of a paper. Data, not a hardcoded prompt — see §7.
enum ResearchTemplate {
  IMRAD
  FIVE_CHAPTER
  PROPOSAL
}
```

### Additions to existing enums

```prisma
enum ChatSessionMode {
  GENERAL
  DOCUMENT
  RESEARCH        // + new
}

enum UsageFeature {
  CHAT
  SUMMARY
  FLASHCARDS
  QUIZ
  COLLECTION_QUIZ
  REMEDIATION_FLASHCARDS
  RESEARCH_SOURCE_CARD    // + new — one map call over one source
  RESEARCH_SYNTHESIS      // + new — one reduce call over cached cards
  RESEARCH_WRITING        // + new — question coach, outline, draft, critique
}

enum ProgressEventType {
  SUMMARY_SAVED
  FLASHCARDS_SAVED
  QUIZ_SAVED
  QUIZ_COMPLETED
  FLASHCARDS_REVIEWED
  RESEARCH_SOURCE_READ      // + new
  RESEARCH_SYNTHESIS_SAVED  // + new
  RESEARCH_SECTION_DRAFTED  // + new
}

enum DocumentOrigin {
  LIBRARY
  CHAT_ATTACHMENT
  RESEARCH_SOURCE    // + new — see Decision D1 in roadmap.md §11
}
```

Three `UsageFeature` values rather than one `RESEARCH`, because the existing
schema already splits `QUIZ` from `COLLECTION_QUIZ` and `REMEDIATION_FLASHCARDS`
for exactly this reason: the usage breakdown on `/settings` is only useful if it
names the thing that was expensive. Source cards and synthesis have wildly
different cost profiles and a student needs to see which one drained the day.

---

## 3. Models

### `ResearchProject`

The root. Everything else cascades from it.

**This block shows the finished state, not any single migration.** A relation
field is added by the migration that creates its counterpart model, so R0
creates this model with `user` as its only relation — declaring `sources` in R0
would fail `prisma validate` against a `ResearchSource` that does not exist yet.
Each relation below is tagged with the phase it arrives in; §5 is the
authoritative per-phase list. The R1 output columns are the opposite case: the
columns ship in R0 and stay null until R1 writes them — except the two
`coach*` columns, which R1 added itself once it turned out the coach output
had nowhere to live.

```prisma
model ResearchProject {
  id    String @id @default(cuid())
  title String

  /// Free text: "Computer Science", "Nursing". Shapes prompt register only.
  field       String?
  paperType   ResearchPaperType @default(THESIS)
  level       ResearchLevel     @default(UNDERGRADUATE)
  template    ResearchTemplate  @default(IMRAD)
  citationStyle CitationStyle   @default(APA7)

  /// Advisory position, not a gate.
  phase       ResearchPhase     @default(QUESTION)
  archivedAt  DateTime?

  // --- R1 output -------------------------------------------------------
  topic            String?
  researchQuestion String?
  /// string[] — kept as Json rather than String[] because the coach also
  /// stores a rationale per sub-question and the pair travels together.
  subQuestions     Json?
  scope            Json?
  variables        Json?
  hypotheses       Json?
  /// Set when the student edited the question by hand. Cleared by a
  /// regeneration, exactly as Summary.editedAt is.
  questionEditedAt DateTime?

  // --- R1 working state ------------------------------------------------
  /// The last coach run: critique, candidates, feasibility flags, warnings,
  /// and the topic they answer. Cleared when a question is saved from it,
  /// and by an explicit discard.
  coachOutput      Json?
  coachGeneratedAt DateTime?

  createdAt DateTime @default(now())
  updatedAt DateTime @updatedAt

  userId String
  user   User   @relation(fields: [userId], references: [id], onDelete: Cascade)

  // Each relation arrives with the migration that creates the other side.
  sources      ResearchSource[]   // R2
  notes        ResearchNote[]     // R2
  sections     ResearchSection[]  // R4
  artifacts    ResearchArtifact[] // R3
  chatSessions ChatSession[]      // R3

  @@index([userId, updatedAt])
  @@index([userId, archivedAt, updatedAt])
}
```

**On the Json columns.** `subQuestions`, `scope`, `variables`, `hypotheses` and
`coachOutput` are Json because their shape is decided by the paper type and
will change while R1 is tuned; a migration per shape change is not worth it for
data nothing queries on. Each has a zod parser in `domain/schemas.ts` and a
reader in `domain/project-fields.ts` that returns a typed default for malformed
rows — same defensive posture as `readProgressEventMetadata`. `coachOutput` is
read by `readCoachRun` in `domain/question.ts` instead, next to the parser for
the model response it shares a shape with; it returns null rather than a
default, because there is no such thing as a partial coach run to fall back to.

**Why the coach output is stored at all.** It is working state, not an output
of the phase — the saved question is that. It persists because a run spends one
of the eighteen daily requests on the Gemini free tier (§12, risk 1 in
[`roadmap.md`](./roadmap.md)), so a reload that lost the candidates would cost
the student a real generation to get them back. Three rules stop a stored
proposal being mistaken for a current one: it renders with `coachGeneratedAt`
beside it, it is cleared when a question is saved from it, and it carries the
topic it answered so the panel can say when the project has moved on. Clearing
a Json column is `Prisma.DbNull` rather than `null`, which the client rejects
as ambiguous between the SQL NULL and the JSON value `null`.

### `ResearchSource`

```prisma
model ResearchSource {
  id String @id @default(cuid())

  // --- Bibliographic metadata -----------------------------------------
  /// Ordered author list, each { family, given }.
  authors     Json?
  year        Int?
  title       String
  publication String?
  doi         String?
  url         String?
  publisher   String?
  volume      String?
  issue       String?
  pages       String?
  /// True once the student has confirmed the metadata, or once it arrived
  /// from a DOI registry (R7). Until then the reference list renders it as
  /// unconfirmed. Auto-extracted metadata is never silently trusted.
  metadataVerified Boolean @default(false)

  origin ResearchSourceOrigin @default(UPLOAD)
  access ResearchSourceAccess @default(METADATA_ONLY)
  state  ResearchSourceState  @default(TO_READ)

  /// 0–3, student-set. Null until they rate it.
  relevance       Int?
  exclusionReason String?

  /// Abstract text when the tier is ABSTRACT_ONLY or better. Stored on the
  /// source rather than the Document because a DISCOVERED source has no
  /// Document behind it at all.
  abstract String?

  // --- The cached structured read (see architecture.md §3) --------------
  /// The map step's output: objective, method, findings[], limitations,
  /// relevanceToQuestion. Null until generated. Regenerating overwrites.
  sourceCard          Json?
  cardModel           String?
  cardProvider        AiProvider?
  cardDegradedGrounding Boolean @default(false)
  cardGeneratedAt     DateTime?
  /// Hand-corrected by the student, which retires the degraded warning for
  /// this card — the same contract QuizQuestion.editedAt has.
  cardEditedAt        DateTime?

  // --- R7 provenance (nullable until then) -----------------------------
  externalSource   String?   // "crossref" | "openalex" | "semanticscholar" | "arxiv"
  externalId       String?   // that provider's identifier
  externalFetchedAt DateTime?

  /// Held by the AI details fill while it charges for this source; expires
  /// after 10 minutes. Null when no run holds it.
  aiDetailsClaimedAt DateTime?

  position  Int
  createdAt DateTime @default(now())
  updatedAt DateTime @updatedAt

  projectId String
  project   ResearchProject @relation(fields: [projectId], references: [id], onDelete: Cascade)
  userId    String
  user      User            @relation(fields: [userId], references: [id], onDelete: Cascade)

  /// The uploaded PDF behind this source, when there is one. SetNull, not
  /// Cascade: deleting the document must leave the citation standing — the
  /// paper was still read and still belongs in the reference list. The row
  /// drops to METADATA_ONLY when this clears.
  documentId String?
  document   Document? @relation(fields: [documentId], references: [id], onDelete: SetNull)

  notes    ResearchNote[]
  sections ResearchSection[] @relation("SectionSources")

  @@unique([projectId, position])
  @@index([projectId, state])
  @@index([userId, updatedAt])
  @@index([projectId, access])
  /// Duplicate detection on import (R7) and on upload.
  @@index([projectId, doi])
}
```

**Why `documentId` is `SetNull` and not `Cascade`.** This is the one place the
Research model deliberately diverges from the surrounding code. Everywhere else
a deleted document should take its derived output with it, because a summary of
a deleted document is meaningless. A *citation* of a deleted document is not
meaningless — the student still read the paper, it still supports claims already
written, and it still belongs in the reference list. Cascading here would delete
citations out of a finished draft.

### `ResearchNote`

```prisma
model ResearchNote {
  id      String           @id @default(cuid())
  kind    ResearchNoteKind @default(IDEA)
  content String
  /// "p. 12", "§3.2". Free text — page numbering is not reliably parseable
  /// and a wrong structured page is worse than an honest string.
  pageRef String?
  /// Free-text theme label the student or the theme map assigned.
  themeTag String?

  position  Int
  createdAt DateTime @default(now())
  updatedAt DateTime @updatedAt

  projectId String
  project   ResearchProject @relation(fields: [projectId], references: [id], onDelete: Cascade)
  userId    String
  user      User            @relation(fields: [userId], references: [id], onDelete: Cascade)

  /// A QUOTE without a source is not a quote. Enforced in the action layer,
  /// not the database — see §6.
  sourceId  String?
  source    ResearchSource? @relation(fields: [sourceId], references: [id], onDelete: Cascade)
  sectionId String?
  section   ResearchSection? @relation(fields: [sectionId], references: [id], onDelete: SetNull)

  @@index([projectId, createdAt])
  @@index([sourceId, createdAt])
  @@index([sectionId, position])
}
```

### `ResearchSection`

```prisma
model ResearchSection {
  id    String @id @default(cuid())
  /// The template slot this fills ("introduction", "rrl", "methodology").
  /// A String rather than an enum because templates are data and a student
  /// may add a section the template never named.
  slot  String
  title String
  order Int

  /// What this section must accomplish. Generated at R4, editable.
  brief      Json?
  wordTarget Int?

  /// The two halves are stored separately and never merged in the database.
  /// This is what makes the provenance claim in the export true rather than
  /// asserted. See grounding-and-citations.md §5.
  studentContent String @default("")
  aiContent      String @default("")
  assistMode     DraftAssistMode @default(COACH)
  /// Set the first time aiContent is non-empty, and never cleared or moved —
  /// the fact that a model wrote a first draft is not undone by revising it.
  /// Owned by the database since R5-4: the `ResearchSection_ai_provenance`
  /// trigger (§6) stamps it and ignores whatever a write sends for it.
  aiFirstUsedAt  DateTime?
  /// What produced the *current* aiContent — STRUCTURE (a scaffold) or DRAFT
  /// (prose); grounding-and-citations.md §7's "marked as". Added in R5-4.
  aiContentMode   DraftAssistMode?
  /// The strongest mode that has ever produced this section's AI text — a
  /// high-water mark, owned by the same trigger (§6). What the R6 appendix
  /// reads (D12). Added in R5-4.
  aiStrongestMode DraftAssistMode?
  /// The sources the generation behind aiContent was given, in pack order:
  /// the record of what the model saw. The text cites by stable [@sourceId]
  /// since R5-5 (grounding-and-citations.md §8b), so it is not needed to read
  /// the text. (R5-4's applied migration comment still describes it as the
  /// [Sn] decode table. Applied migrations are not edited.) Added in R5-4.
  aiPackSourceIds String[] @default([])

  createdAt DateTime @default(now())
  updatedAt DateTime @updatedAt

  projectId String
  project   ResearchProject @relation(fields: [projectId], references: [id], onDelete: Cascade)
  userId    String
  user      User            @relation(fields: [userId], references: [id], onDelete: Cascade)

  notes   ResearchNote[]
  sources ResearchSource[] @relation("SectionSources")

  @@unique([projectId, order])
  @@index([projectId, order])
  @@index([userId, updatedAt])
}
```

### `ResearchArtifact`

Mirrors `Summary` deliberately, including `generationCount` / `editedAt`
semantics, so the regenerate-versus-edit behaviour a student already knows from
summaries carries over unchanged.

```prisma
model ResearchArtifact {
  id      String               @id @default(cuid())
  kind    ResearchArtifactKind
  content Json

  model             String
  provider          AiProvider?
  degradedGrounding Boolean     @default(false)
  generationCount   Int         @default(1)
  editedAt          DateTime?

  /// Which sources this was actually built from. Ids, not a relation, for
  /// the reason QuizSet.sourceDocumentIds gives: a source removed later must
  /// leave its id behind rather than rewrite what this artifact was made of.
  /// Comparing this against the project's current FULL_TEXT+READ sources is
  /// exactly how staleness is computed on read — no job, no stored flag.
  sourceIds String[] @default([])

  createdAt DateTime @default(now())
  updatedAt DateTime @updatedAt

  projectId String
  project   ResearchProject @relation(fields: [projectId], references: [id], onDelete: Cascade)
  userId    String
  user      User            @relation(fields: [userId], references: [id], onDelete: Cascade)

  @@unique([projectId, kind])
  @@index([userId, updatedAt])
}
```

`@@unique([projectId, kind])` gives one live artifact of each kind per project —
the same one-per-parent rule `Summary`, `FlashcardSet` and `QuizSet` already
follow. Regeneration overwrites rather than accumulating history.

---

## 4. Changes to existing models

```prisma
model ChatSession {
  // ... existing fields
  researchProjectId String?
  researchProject   ResearchProject? @relation(fields: [researchProjectId], references: [id], onDelete: Cascade)

  @@index([researchProjectId, updatedAt])
}

model Document {
  // ... existing fields
  researchSources ResearchSource[]
}

model User {
  // ... existing relations
  researchProjects  ResearchProject[]
  researchSources   ResearchSource[]
  researchNotes     ResearchNote[]
  researchSections  ResearchSection[]
  researchArtifacts ResearchArtifact[]
}

model UserPreference {
  // ... existing fields
  /// "coach_only" | "up_to_structure" | "up_to_draft": the most the AI may
  /// write, i.e. which DraftAssistMode values the section editor offers at all.
  /// Default "up_to_draft": Coach and Structure always available, Draft
  /// available but opt-in per section. Renamed from "coach" | "off" |
  /// "assisted" on 9 October 2026 — see Decision D4 and its amendment in
  /// roadmap.md §11.
  researchDraftMode String @default("up_to_draft")
  /// Default citation style for new projects. The project's own column is
  /// what renders; this only seeds it.
  researchCitationStyle String @default("APA7")
}
```

These land phase by phase rather than all at once: `User.researchProjects` and
`UserPreference.researchCitationStyle` in R0, `Document.researchSources` in R2,
`ChatSession.researchProjectId` in R3, and each remaining `User` relation with
the model it points at. §5 is the authoritative list.

`ChatSession` now has two nullable parents (`documentId`, `researchProjectId`).
The invariant — at most one set, and `mode` must agree with which — is enforced
in `domain/schemas.ts` and re-checked in the session-creating server module. It
is *not* a database `CHECK`, because unlike `QuizSet` there is no correctness
disaster if it is violated: a mislabelled session renders in the wrong sidebar,
it does not teach a student something false.

---

## 5. Migration order

One migration per phase, additive only. No phase rewrites an earlier phase's
column.

| Phase | Migration contents |
| --- | --- |
| R0 | The five enums `ResearchPaperType`, `ResearchLevel`, `ResearchPhase`, `ResearchTemplate`, `CitationStyle`; the `ResearchProject` model carrying `user` as its **only** relation field (see §3); the `User.researchProjects` back-relation and no other `User` relation; `UserPreference.researchCitationStyle` |
| R1 | `UsageFeature.RESEARCH_WRITING`, then `ResearchProject.coachOutput` and `coachGeneratedAt` in a second migration. The enum value is needed because the question coach is metered and `UsageEntry.feature` is this type. The two columns are working state R0 did not anticipate: R0 gave the project columns for the saved question but none for the run that produces it, so the critique, candidates and feasibility flags were lost on every reload. R1 was planned as the one migration-free phase — that was optimism in the drafting rather than a design decision |
| R2 | `ResearchSource`, `ResearchNote`, their enums, `Document.researchSources`, `DocumentOrigin.RESEARCH_SOURCE`, `UsageFeature.RESEARCH_SOURCE_CARD`, `ProgressEventType.RESEARCH_SOURCE_READ`, the §6 constraint |
| R3 | `ResearchArtifact`, `ResearchArtifactKind`, `UsageFeature.RESEARCH_SYNTHESIS`, `ProgressEventType.RESEARCH_SYNTHESIS_SAVED`, `ChatSession.researchProjectId` with its index, `ChatSessionMode.RESEARCH`, and the `ResearchProject.artifacts` and `.chatSessions` relation fields |
| R4 | `ResearchSection`, the `SectionSources` join, `ResearchNote.sectionId` |
| R5 | `DraftAssistMode`, `ResearchSection` draft columns, `UserPreference.researchDraftMode`, `ProgressEventType.RESEARCH_SECTION_DRAFTED`. **Not** `UsageFeature.RESEARCH_WRITING` — R1 adds it. A second R5 migration renames the `researchDraftMode` values (the D4 amendment): a column default and one data `UPDATE`. A third, R5-4's, adds `aiContentMode`, `aiPackSourceIds` and `aiStrongestMode`, and the provenance trigger that owns `aiFirstUsedAt` and `aiStrongestMode` (§6) |
| R6 | No schema change — `READINESS_REPORT` and `DEFENSE_QUESTIONS` are `ResearchArtifactKind` values added in R3 |
| R7 | [`20261122090000_add_scholar_cache`](../../prisma/migrations/20261122090000_add_scholar_cache/migration.sql) adds the shared `ScholarCacheEntry` model, with a unique lookup key and an expiry index. Discovered sources use `ResearchSourceOrigin.DISCOVERED`, the `external*` columns, and `ResearchSourceAccess` from R2. |

**Adding an enum value and using it are two migrations, not one.** Postgres
will not let a new enum value be *used* in the transaction that adds it, and
Prisma runs each migration file in one transaction. R1’s migration is safe
because it only adds — nothing reads or writes `RESEARCH_WRITING` in the same
file. A later phase that adds a value **and** wants it as a column default, or
in a backfill `UPDATE`, has to split across two migrations. R2 and R3 both add
enum values that later columns default to; keep them separate from the columns
that use them.

**R2 ships the R7 columns.** `access`, `externalSource`, `externalId`,
`externalFetchedAt` and `abstract` exist from R2 even though nothing writes the
external ones until R7. This is the single most important decision in this
document for R7's sake: adding an access tier *after* sources exist would mean
backfilling a column that decides whether a source may be cited, on rows whose
full text may or may not still be retrievable. Adding four nullable columns now
costs nothing.

---

## 6. Constraints Prisma cannot express

Following the `QuizSet_single_source_check` precedent, these are hand-written
SQL appended to the R2 migration. **If this migration history is ever collapsed
into a fresh baseline, they must be re-appended by hand** — the same warning the
`QuizSet.documentId` comment carries. That applies to the trigger below as
much as to the two constraints: Prisma can express none of the three, so
`prisma validate` passing says nothing about whether they are still there.

All three are verified by executing them, in `test/research-source-sql.test.ts`
— see [`testing.md`](./testing.md) §7.

```sql
-- A source is exactly one of: backed by an uploaded document, discovered
-- externally, or manually entered. It may lose its document later (SetNull),
-- which is why documentId null is legal for every origin.
ALTER TABLE "ResearchSource" ADD CONSTRAINT "ResearchSource_origin_check"
  CHECK (
    ("origin" = 'DISCOVERED' AND "externalSource" IS NOT NULL)
    OR ("origin" <> 'DISCOVERED' AND "externalSource" IS NULL)
  );

-- A source with no readable text cannot claim a readable tier.
ALTER TABLE "ResearchSource" ADD CONSTRAINT "ResearchSource_access_check"
  CHECK (
    "access" <> 'FULL_TEXT' OR "documentId" IS NOT NULL
  );
```

### The access downgrade trigger

`ResearchSource.documentId` is `SetNull`, and §3 says the row "drops to
`METADATA_ONLY` when this clears". Nothing performed that write. A foreign-key
action sets the column it names and no other, so `SET NULL` left `access` at
`FULL_TEXT` and the row then failed `ResearchSource_access_check` — which made
**deleting a `Document` that backed a full-text source fail outright**. Account
deletion was unaffected (the source goes by its own user cascade); deleting one
document from `/documents` was not.

This trigger is the mechanism that sentence always implied:

```sql
-- Forces the tier back to the floor when a source loses its document, so the
-- SetNull cannot strand a FULL_TEXT row with nothing behind it.
CREATE OR REPLACE FUNCTION "research_source_downgrade_access"()
RETURNS TRIGGER AS $
BEGIN
  IF NEW."documentId" IS NULL AND NEW."access" = 'FULL_TEXT' THEN
    NEW."access" := 'METADATA_ONLY';
  END IF;

  RETURN NEW;
END;
$ LANGUAGE plpgsql;

CREATE TRIGGER "ResearchSource_access_downgrade"
  BEFORE UPDATE ON "ResearchSource"
  FOR EACH ROW
  EXECUTE FUNCTION "research_source_downgrade_access"();
```

Two choices in it are worth keeping:

- **`METADATA_ONLY`, not the tier the row might still qualify for.** A source
  that kept an abstract is really `ABSTRACT_ONLY`, and deciding that here would
  put a second implementation of the tier rule in SQL beside `access-tier.ts`,
  which is supposed to be the only place a tier is decided. The floor
  under-claims rather than over-claims, and the application re-derives the
  higher tier on its next write.
- **`BEFORE UPDATE` only.** On insert the CHECK should reject the row: a caller
  writing `FULL_TEXT` with no document has a bug, and silently rewriting it
  would hide it.

The synthesis scope filter carries a redundant `documentId IS NOT NULL` anyway
(`SYNTHESIS_SCOPE_WHERE` in `access-tier.ts`). One clause decides which way a
lost trigger fails: without it a stale `FULL_TEXT` row reaches the prompt with
nothing behind it and the synthesis reports findings from a paper it never
read; with it, the source is merely left out.

### The provenance trigger (R5-4)

`ResearchSection_ai_provenance`, `BEFORE INSERT OR UPDATE`, owns two columns
outright: `aiFirstUsedAt` and `aiStrongestMode`. `aiFirstUsedAt` first. It is the fact the R6 AI-use appendix is built from,
so grounding-and-citations.md §7's two promises about it — set the first time
`aiContent` is non-empty, never cleared — are kept by the database rather than
by whichever code path remembered:

| The row | What the trigger does |
| --- | --- |
| Already stamped | Keeps the stamp, whatever the write sent — a regeneration, a student editing or emptying the AI text, a mode change, an update that names the column |
| Not stamped, `aiContent` non-empty | Stamps it with the database's clock — a caller cannot backdate it |
| Not stamped, `aiContent` empty | Leaves it NULL — a caller cannot forge one |

`aiStrongestMode` (D12, roadmap.md §11) is the high-water mark the R6 appendix
reads — the strongest mode that has ever produced the section's AI text, on the
enum's order COACH < STRUCTURE < DRAFT:

| The write | What the trigger does |
| --- | --- |
| Leaves AI text in the row | Records `GREATEST(what was recorded, aiContentMode)` — raised by a stronger generation, never lowered by a weaker one |
| Leaves no AI text | Keeps what was recorded — an emptied text, an edit, a mode change and a cleared `aiContentMode` change nothing |
| Names `aiStrongestMode` | Ignored either way — it is never computed from what the write sent |

So no application code writes either column; `server/section-draft.ts` sends
neither. Verified by executing it in `test/research-draft-provenance-sql.test.ts`,
each branch mutation-checked. **If the migration history is ever collapsed, the
trigger must be re-appended by hand**, like the two above.

---

Enforced in the action layer rather than the database, because a violation is a
UI bug rather than a falsehood taught to a student:

- a `QUOTE` note must carry a `sourceId`
- a `ChatSession` has at most one of `documentId` / `researchProjectId`, and
  `mode` agrees with it
- `ResearchSource.position` and `ResearchSection.order` are contiguous from 0

---

## 7. Multi-row writes without interactive transactions

R4 creates 5–7 `ResearchSection` rows from a template in one user action. The
transaction pooler makes `prisma.$transaction(async (tx) => …)` unsafe, so:

```ts
// Correct: one statement.
await prisma.researchSection.createMany({ data: rows, skipDuplicates: true });

// Also correct: the array form of $transaction, which is a single batched
// statement set, not an interactive session.
await prisma.$transaction([ /* independent writes */ ]);

// Wrong here: interactive callback form.
await prisma.$transaction(async (tx) => { /* … */ });
```

Where a create must be idempotent under a double-submit, rely on the unique
constraint (`@@unique([projectId, order])`) plus `skipDuplicates`, not on a
read-then-write.

---

## 8. Cascade and deletion behaviour, end to end

| Deleting | Effect |
| --- | --- |
| A `User` | Everything cascades. Verified as part of the existing Data & privacy account delete — the Research models must be added to `buildExport()` in `app/api/export/route.ts` in the same phase they land, or the JSON export silently omits a student's entire thesis |
| A `ResearchProject` | Sources, notes, sections, artifacts, and research chat sessions cascade |
| A `ResearchSource` | Its notes cascade. Section links drop. Artifacts keep the id in `sourceIds` and become stale on next read |
| A `Document` that a source points at | The source survives, drops to `METADATA_ONLY`, keeps its citation |
| A `ResearchSection` | Its notes survive with `sectionId` nulled — a note is the student's thinking, not the section's property |

**The account export is a per-phase obligation, not an R6 task.** Each phase
that adds a model touches **two** files in the same PR, and they are not the
same file:

- `app/api/export/route.ts` — `buildExport()` is the account JSON export. This
  is the one that drops a student's thesis if it is forgotten.
- `features/settings/actions/data-privacy.ts` — the three destructive actions.
  `deleteStudyDataAction` needs a `deleteMany` for each new model;
  `deleteAccountAction` relies on cascade, so it needs verifying rather than
  editing.

Extending only the second file satisfies the letter of the obligation and none
of its purpose.
