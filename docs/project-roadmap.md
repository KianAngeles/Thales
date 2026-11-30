# Thales AI Study Assistant - Source of Truth

This file is the canonical source of truth for product scope, phasing, and implementation direction.

If code and docs conflict, update the docs or realign the code.

## 1. Product Vision

- App summary: Thales AI Study Assistant is a document-centered study workspace that turns uploaded learning materials into summaries, flashcards, quizzes, and later conversational study support across document-grounded chat and a universal study-partner workspace.
- Target user: students and self-directed learners who study from PDFs, notes, and reference materials.
- Core value proposition: reduce manual study prep by converting raw learning material into structured study outputs inside a calm, premium academic SaaS experience.

## 2. MVP Scope

### Included in MVP

- User authentication with Supabase Auth.
- Protected dashboard and app shell.
- Document creation, upload, listing, and detail views.
- PDF upload pipeline backed by Supabase Storage.
- AI-generated summaries from document content.
- AI-generated flashcards from document content.
- AI-generated quizzes from document content.
- Basic dashboard organization for a user's study assets.
- Light and dark mode support with a consistent design system.

### Explicitly Excluded from MVP

- Real-time collaboration.
- Shared classrooms or multi-user workspaces.
- Billing and subscriptions.
- Mobile app.
- Advanced analytics and spaced repetition engine.
- Conversational chat surfaces, including document chat and a universal study-partner page.
- Progress tracking beyond basic internal planning.
- Full production hardening beyond what is needed to ship an initial usable MVP.

## 3. Product Principles

### UX Principles

- Keep the product document-first so users always understand what study output came from which source.
- Prioritize clarity over density; every page should have a primary action and obvious next step.
- Design for trust: AI outputs should feel organized, editable, and grounded in the source material.
- Keep future chat surfaces distinct: document chat should stay source-grounded, while the universal study-partner page can support broader study help without pretending to cite a document.
- Maintain a premium academic tone rather than a playful consumer tone.
- Support calm focus in both light and dark mode.

### Engineering Principles

- Keep implementation aligned to the roadmap and avoid building future phases early.
- Prefer server-side data access for protected resources in the App Router.
- Keep Prisma schema changes incremental and tied to active feature phases.
- Favor simple domain models first, then split models only when feature needs justify it.
- Keep API surfaces small, typed, and easy to reason about.

### Implementation Priorities

- Finish product shell and design system before broad feature expansion.
- Build auth before protected user workflows.
- Build document lifecycle before AI generation features.
- Reuse shared components and page patterns instead of one-off implementations.
- Keep health checks, environment setup, and progress tracking current in docs as implementation moves.

## 4. Stack

| Layer | Tool / Service | Purpose |
| --- | --- | --- |
| Framework | Next.js App Router | Application routing, server rendering, route handlers, protected app structure |
| UI | React | Component model for all front-end interfaces |
| Language | TypeScript | Static typing across app, server, and docs-driven implementation |
| Styling | Tailwind CSS | Utility-first styling and theme token usage |
| Component Layer | shadcn/ui | Planned component primitives for consistent UI composition |
| ORM | Prisma 7 | Database schema, typed queries, and server data access |
| Database | Supabase Postgres | Primary relational datastore |
| Auth | Supabase Auth | User sign-up, sign-in, sessions, protected app access |
| File Storage | Supabase Storage | PDF and document asset storage |
| AI | Gemini API | Summary, flashcard, quiz, and later document chat plus study-partner generation |
| Runtime DB Driver | `@prisma/adapter-pg` + `pg` | Prisma 7 runtime database adapter pattern |
| Deployment | Vercel later | Deployment target after MVP is functionally complete |

## 5. Design System Direction

### Visual Direction

- Premium academic SaaS with quiet confidence.
- Clean spacing, readable typography, and restrained use of accent color.
- Layouts should feel editorial and productivity-oriented, not flashy.

### Design Goals

- Make documents, outputs, and actions visually distinct.
- Keep the app credible for serious study sessions.
- Use strong hierarchy for document title, status, and AI actions.
- Build reusable card, panel, navigation, and form patterns early.

### Light and Dark Mode

- Both modes are required, not optional polish.
- Light mode should feel paper-like, airy, and calm.
- Dark mode should feel focused and premium, not neon.
- Components must preserve contrast and hierarchy in both modes.

### Component Consistency Goals

- Standardize button, input, card, table, badge, modal, and empty-state patterns.
- Keep spacing and radius rules consistent across marketing and app surfaces.
- Treat sidebars, top bars, and right-side AI panels as repeatable layout primitives.

## 6. Color Scheme

### Recommended Palette Direction

- Base direction: soft neutrals, deep slate/ink tones, muted blue accent, restrained success/warning/error tones.
- Avoid overly saturated colors and novelty gradients.

### Semantic Tokens

| Token | Light Direction | Dark Direction | Notes |
| --- | --- | --- | --- |
| `primary` | deep academic blue | muted luminous blue | Primary actions and active states |
| `accent` | desaturated teal or indigo tint | softened teal or indigo tint | Supporting emphasis, not dominant |
| `background` | warm off-white | near-black slate | Global page canvas |
| `surface` | white / soft gray | charcoal / elevated slate | Cards, panels, dialogs |
| `text-primary` | near-black ink | near-white | Main reading content |
| `text-secondary` | slate gray | muted gray-blue | Supporting copy |
| `border` | cool gray | low-contrast slate | Dividers and control boundaries |
| `success` | muted green | muted green | Completion and healthy states |
| `warning` | muted amber | muted amber | Cautions and incomplete states |
| `error` | restrained red | restrained red | Validation and failure states |

### Light Mode Notes

- Use soft warm backgrounds to support an academic reading feel.
- Preserve strong contrast for headings and document text.
- Avoid hard black borders on every surface; use subtle separation.

### Dark Mode Notes

- Use layered dark surfaces instead of flat black everywhere.
- Keep accent usage limited to active states and key CTAs.
- Ensure cards, side panels, and editors remain visually separable.

## 7. Layout System

### Marketing Layout

- Public landing page with clear product positioning, feature overview, and primary auth CTA.
- Minimal navigation, clean hero, and trust-oriented product framing.

### Auth Layout

- Focused, low-distraction layout for sign-in and sign-up.
- Single-column or split-panel design with strong form clarity.

### Protected App Layout

- Persistent app shell with top bar and left navigation.
- Designed for authenticated study workflows only.

### Dashboard Layout

- Primary overview page for recent documents, generated study assets, and next actions.
- Should surface creation, resume, and revisit actions quickly.

### Document Detail Layout

- Main content area for document metadata and generated outputs.
- Room for source preview, summary panel, flashcard section, and quiz section over time.

### Right Panel for AI Tools Later

- Reserve a right-side contextual panel for AI actions and generated outputs.
- This should become the future home for document chat and contextual study tools.

### Study Partner Page Later

- Add a dedicated protected page for universal AI chat that is not tied to a single document.
- Keep this separate from document detail so users can choose between source-grounded help and broader study coaching.
- Allow optional document attachment later, but never imply document grounding when no document is active.

## 8. Route Map

### Public Routes

- `/` - marketing landing page

### Auth Routes

- `/login`
- `/signup`

### Protected App Routes

- `/dashboard`
- `/documents`
- `/documents/[documentId]`
- `/study-partner`
- `/flashcards`
- `/quizzes`
- `/settings`

### API Route Groups

- `/api/health/*` - health and connectivity checks
- `/api/auth/*` - auth helpers if needed alongside Supabase flows
- `/api/documents/*` - document CRUD and metadata actions
- `/api/uploads/*` - upload orchestration and storage callbacks
- `/api/ai/summary/*` - summary generation
- `/api/ai/flashcards/*` - flashcard generation
- `/api/ai/quizzes/*` - quiz generation
- `/api/ai/chat/*` - future chat endpoints for document-grounded chat and universal study-partner conversations
- `/api/progress/*` - future progress tracking

## 9. Database Plan

### Current Models

| Model | Status | Responsibility |
| --- | --- | --- |
| `User` | Present | Application user record and document ownership root |
| `Document` | Present | User-owned study source with title, content, and relationship to `User` |
| `Summary` | Present | Stores generated summary output and regeneration metadata for a document |
| `FlashcardSet` | Present | Groups flashcards generated from a document |
| `Flashcard` | Present | Stores prompt/answer pairs under a flashcard set |
| `QuizSet` | Present | Groups quiz generations for a document |
| `QuizQuestion` | Present | Stores question, choices, answer, and explanation |
| `QuizAttempt` | Present | Tracks a user attempt and score for a quiz set |
| `ChatSession` | Present | Stores persistent study-partner conversations with optional document attachment |
| `ChatMessage` | Present | Stores per-message user and assistant chat history within a session |
| `ProgressEvent` | Present | Stores lightweight study activity records for summaries, flashcards, quizzes, and quiz completion |
| `UsagePeriod` | Present | One row per user per local day; the atomic counter that gates every AI call |
| `UsageEntry` | Present | One row per metered turn, keeping the pre-flight estimate beside the providers' real token counts |
| `UserPreference` | Present | One row per user for settings choices; every column defaults, so a missing row means all defaults |

### Planned Models

- No additional MVP data models are planned before production-readiness hardening.
- Post-MVP, the Research Workspace milestone adds `ResearchProject`, `ResearchSource`, `ResearchNote`, `ResearchSection`, and `ResearchArtifact`, plus additive values on `ChatSessionMode`, `UsageFeature`, `ProgressEventType`, and `DocumentOrigin`. `ResearchProject` and `UserPreference.researchCitationStyle` landed in R0, `ResearchSource` and `ResearchNote` in R2, `ResearchArtifact` in R3, and `ResearchSection` with the `SectionSources` join in R4. Two migrations are still outstanding, and R5's is the one easy to miss because its table already exists: **R5** adds the `DraftAssistMode` enum, the four draft columns on `ResearchSection` (`studentContent`, `aiContent`, `assistMode`, `aiFirstUsedAt` — deliberately absent today, see the note on the model in `prisma/schema.prisma`), `UserPreference.researchDraftMode`, and `ProgressEventType.RESEARCH_SECTION_DRAFTED`; **R7** adds `ScholarCacheEntry`. `docs/research/data-model.md` §12 is the per-phase migration order. None of it changes an existing column. The full schema, migration order, and cascade behaviour are in `docs/research/data-model.md`.

### Modeling Notes

- Keep file upload metadata on `Document` during MVP unless splitting it out becomes necessary.
- Add generation models only when their corresponding feature phase starts.
- Design `ChatSession` to support both `document` and `study-partner` modes before introducing separate chat tables; a nullable document relation plus explicit session mode is enough unless later requirements prove otherwise.
- Avoid introducing chat or progress models before those phases are active.
- Every write to `UsagePeriod` must stay a single self-contained SQL statement. `DATABASE_URL` points at Supabase's transaction pooler (port 6543), where session-level advisory locks and interactive `prisma.` callbacks are unsafe; the conditional `UPDATE` in `app/_lib/usage/period.ts` is what makes the gate correct under concurrency.

## 10. Feature Phases

### Phase 0: Foundation and setup

**Goal**

- Establish a working local foundation with verified app, database, and runtime wiring.

**Scope**

- Next.js project bootstrap.
- Tailwind baseline.
- Prisma 7 configuration.
- Supabase database connectivity.
- Prisma runtime adapter setup.
- Basic DB health route.
- Initial `User` and `Document` schema models.

**Deliverables**

- Local app runs.
- Prisma connects successfully.
- Supabase Postgres connection works.
- Prisma runtime singleton is configured.
- DB health route verifies connectivity.
- Initial schema contains `User` and `Document`.

**Exit criteria**

- `npm run dev` works locally.
- Prisma health route returns success.
- `prisma db push` succeeds.
- Base schema is stable enough to start product-facing work.

### Phase 1: Design system and app shell

**Goal**

- Build the visual and navigational foundation for the product.

**Scope**

- Replace starter UI with brand-aligned shell.
- Define typography, spacing, color tokens, and shared components.
- Create marketing, auth, and protected app layout structure.
- Add navigation patterns for future dashboard and documents.

**Deliverables**

- Design token setup and theme direction documented in code.
- Reusable button, card, input, badge, and empty-state primitives.
- Root app shell and protected app shell.
- Updated metadata and base page structure.

**Exit criteria**

- No starter scaffold UI remains.
- Light and dark mode are coherent.
- Layout primitives are ready for auth and document workflows.

### Phase 2: Auth

**Goal**

- Enable secure user access to protected study workflows.

**Scope**

- Supabase Auth setup.
- Login and signup routes.
- Session handling in App Router.
- Protected route gating.
- OAuth-ready auth entry points and onboarding-aware redirects.

**Deliverables**

- Sign-in and sign-up flows.
- Protected layout enforcement.
- Auth-aware navigation states.
- Minimal onboarding gate for first-time OAuth users.

**Exit criteria**

- Anonymous users cannot access protected routes.
- Signed-in users reach the dashboard reliably.
- Authenticated users with incomplete onboarding are routed to onboarding before full app access.

### Phase 3: Document CRUD

**Goal**

- Let authenticated users create, view, update, and delete their study documents.

**Scope**

- Documents dashboard.
- Document list and detail pages.
- Create and edit flows.
- Ownership-aware server actions or route handlers.

**Deliverables**

- Documents index page.
- Create document flow.
- Read/update/delete capability.
- Empty states and loading states.

**Exit criteria**

- A user can manage only their own documents end to end.
- Document detail page is ready to host AI outputs later.

### Phase 4: PDF upload pipeline

**Goal**

- Support real uploaded source material instead of manual content only.

**Scope**

- Supabase Storage integration.
- PDF upload UI.
- File metadata association with documents.
- Extraction or ingestion preparation step for later AI processing.

**Deliverables**

- Upload action in the app.
- Stored file path metadata on the document layer.
- Basic upload success and failure handling.

**Exit criteria**

- A user can upload a PDF and see it attached to a document record.
- The document pipeline is ready for summary generation.

### Phase 5: AI summary generation

**Goal**

- Generate useful summaries from a document.

**Scope**

- Gemini integration for summaries.
- Summary request and response persistence.
- Summary display in document detail.
- Regeneration handling.

**Deliverables**

- Generate summary action.
- Saved summary output.
- Summary UI state for loading, success, and failure.

**Exit criteria**

- A user can generate and re-view a summary for a document.
- Summary output is attached to the correct document.

### Phase 6: Flashcards generation

**Goal**

- Turn document content into study flashcards.

**Scope**

- Flashcard generation workflow.
- Flashcard data persistence.
- Flashcard browsing UI.

**Deliverables**

- Generate flashcards action.
- Flashcard set model and storage.
- Flashcard review surface in app.

**Exit criteria**

- A user can generate and review flashcards from a document.
- Flashcard content is persisted and re-openable.

### Phase 7: Quiz generation

**Goal**

- Generate self-test quizzes from document content.

**Scope**

- Quiz generation workflow.
- Quiz question persistence.
- Quiz answering UI.
- Basic scoring.

**Deliverables**

- Generate quiz action.
- Quiz set and question models.
- Quiz-taking interface.
- Result summary.

**Exit criteria**

- A user can generate and complete a quiz based on a document.
- Quiz score and result state are visible.

### Phase 8: Dashboard polish

**Goal**

- Make the dashboard feel cohesive, useful, and product-ready for MVP.

**Scope**

- Organize recent items and study assets.
- Improve empty states, loading states, and navigation clarity.
- Tighten visual consistency across dashboard surfaces.

**Deliverables**

- Useful dashboard information architecture.
- Better hierarchy for recent documents and generated outputs.
- Refined responsive states.

**Exit criteria**

- Dashboard clearly supports repeat study sessions.
- The app feels like a connected product instead of separate screens.

### Phase 9: Conversational study tools

**Goal**

- Let users ask questions about a document directly and open a separate universal study-partner chat for broader help.

**Scope**

- Shared chat session model with optional document relationship.
- Message persistence.
- Document-aware AI interaction inside the document detail route.
- Right-side AI panel integration for document chat.
- Dedicated protected study-partner route for universal chat.
- Clear mode signaling so users know whether a response is grounded in a document.

**Deliverables**

- Chat UI inside document context.
- `/study-partner` page for universal conversation.
- Stored conversations.
- Basic source-aware response flow for document chat.
- Basic general-purpose study coaching flow for universal chat.

**Exit criteria**

- A user can ask document-specific questions and receive persistent responses from the document page.
- A user can open a universal study-partner page for cross-topic help without ambiguity about whether a document is being used.

### Phase 10: Progress tracking

**Goal**

- Track study activity and completion over time.

**Scope**

- Study progress event model.
- Dashboard indicators for completed actions.
- Lightweight progress summaries.

**Deliverables**

- Progress record creation.
- Dashboard progress widgets or summaries.
- Basic tracking for summaries, flashcards, and quizzes.

**Exit criteria**

- Users can see meaningful signals of study activity and completion.

### Phase 11: Production readiness

**Goal**

- Prepare the product for an initial deploy and real user validation.

**Scope**

- Environment validation.
- Error handling and resilience.
- Metadata and SEO basics for marketing pages.
- Deployment configuration.
- Security and data-handling review.

**Deliverables**

- Production environment checklist.
- Stable deployment path.
- Improved error and empty states.
- Launch-ready polish pass.

**Exit criteria**

- The app can be deployed with confidence for MVP testing.
- Major functional flows have appropriate guardrails and observability basics.

### Phase 13: Research Workspace (in progress)

**Goal**

- Add a fifth study surface: a persistent research project that carries a student through a formal academic paper — research question, sources, synthesis, outline, draft, defense — grounded entirely in sources the student owns.

**Scope (summary)**

- Three milestones. **M1 (R0–R3)** ships project foundation, a research-question coach, a source library with cached per-source structured reads, and cross-source synthesis: literature matrix, themes, contradictions, and gap analysis. **M2 — Plan and defend your paper** (R4–R6) ships outline and section briefs, three draft-assistance modes with stored provenance, critique, Review, and Markdown export. **M3 — Scholar search** (R7) ships scholarly source discovery using Crossref, OpenAlex, and arXiv, with Semantic Scholar enrichment.
- Reuses the existing PDF upload pipeline, provider fallback chain, grounding labels, usage metering, rate limiting, progress events, and design system without introducing parallel implementations.

**Non-negotiables**

- A model may never emit a citation, only select one from the project's own sources; this is enforced by a post-generation validator in code, not by prompt text.
- A source's access tier — metadata-only, abstract-only, full-text — decides what it may be used for. Only full-text sources enter grounded synthesis.
- Coach is the default drafting posture; full prose is opt-in per section and its provenance is recorded.

**Exit criteria**

- M1: eleven uploaded sources produce a literature matrix with no AI call and a synthesis in which every finding links to a source the student uploaded.
- **M2 release gate.** In the Review tab, the readiness report finds a real
  gap. The Markdown download contains only the paper, its reference list in the
  required citation style, and the AI-use appendix when selected. The appendix
  accurately records historical Draft assistance after a section is regenerated
  as Structure. DOCX is outside the gate (see `docs/research/roadmap.md` §9).

The signed-in localhost pass on 22 November 2026 found a methodology gap in
Review, checked the APA 7 references in the Markdown download, and verified
the appendix against a fixture with Draft followed by Structure. The signed-in
M2 release-candidate acceptance check was completed on localhost on
30 November 2026. It covered one project, verifying Review gaps, APA 7
Markdown, and historical Draft provenance after a Structure regeneration.
M3 deployment verification remains pending.
See [Research testing](research/testing.md#m2-release-candidate-acceptance--30-november-2026)
for the scope.

**Detailed plan**

- `docs/research/roadmap.md` is the detailed R0-R7 implementation roadmap, including per-phase tasks, definitions of done, open decisions, and architectural risks. `docs/research/README.md` indexes the rest of the Research documentation.
- Of the four product decisions listed in `docs/research/roadmap.md` section 11, three were approved on 2026-09-05 (D1 the document library, D5 the source cap, D6 the streak) and D4 on 2026-09-20 (how hard Draft mode is gated, approved as recommended: Coach default per section, Draft opt-in per section, `researchDraftMode` defaulting to `up_to_draft` (spelled `assisted` until the 9 October 2026 amendment), provenance recorded in every mode, and no bulk "draft my whole paper" action). **No product decision is now open.**

## 11. Progress Tracker

| Phase | Title | Status | Notes |
| --- | --- | --- | --- |
| Phase 0 | Foundation and setup | Completed | Next.js app runs locally, Prisma is connected, Supabase Postgres is connected, Prisma runtime singleton exists, health route works, and initial `User`/`Document` models are present. |
| Phase 1 | Design system and app shell | Completed | Starter UI has been replaced with route-grouped marketing, auth, and protected app shells, shared primitives exist, and light/dark styling is coherent. |
| Phase 2 | Auth | Completed | Supabase Auth is wired for login, signup, sign-out, session-aware redirects, protected route gating, and onboarding-ready Google OAuth preparation in the App Router. |
| Phase 3 | Document CRUD | Completed | Ownership-aware document create, list, detail, edit, and delete flows are now implemented in the protected app. |
| Phase 4 | PDF upload pipeline | Completed | PDF upload now stores files in Supabase Storage, attaches file metadata to `Document`, and exposes secure access from the document detail route. |
| Phase 5 | AI summary generation | Completed | Gemini-backed summaries now persist on documents, support regeneration, and render inside the document detail route. |
| Phase 6 | Flashcards generation | Completed | Gemini-backed flashcards now persist per document, support regeneration, and reopen on the dedicated flashcards review route. |
| Phase 7 | Quiz generation | Completed | Gemini-backed quizzes now persist per document, support regeneration, save scored attempts, and reopen on the dedicated `/quizzes` review route. |
| Phase 8 | Dashboard polish | Completed | The protected dashboard now organizes recent documents, saved study outputs, and next-step actions into a cohesive repeat-study home. |
| Phase 9 | Conversational study tools | Completed | Shared persistent chat now powers a dedicated `/study-partner` route plus document-attached conversations with explicit attachment state and message history. |
| Phase 10 | Progress tracking | Completed | `ProgressEvent` now records summary, flashcard, quiz, and quiz-completion activity, while the dashboard surfaces recent activity plus lightweight completion signals. |
| Phase 11 | Production readiness | In Progress | AI usage metering has landed: a daily per-user allowance, gated server side before any provider call, with the 0-100% bar in the account menu and a breakdown on `/settings`. Deployment and the rest of hardening are still deferred. |
| Phase 12 | Settings | Completed | All nine sub-phases are done: `UserPreference` backs per-user settings storage, General is fully live (editable time zone, language, start page, week start), Appearance drives a real theme, density, and reduce-motion setting from a server-read cookie, Notifications stores all five choices — saved but not delivered, since there is no mail or push layer — Study & review remembers the quiz defaults the chooser used to re-ask every time and caps the review queue on the server, Streaks & goals decides what lights a day on the dashboard grid and how many of them make a complete week, and Study Partner now lets a student choose which model answers first — across chat and generated material alike, without ever being able to turn fallback off — how far a reply may stray from its document, and whether the floating widget and selection shortcut appear at all, Account is editable rather than a readout — a display name that the sidebar and the Study Partner both use, a password change that asks for the current password first, and Google linking through `linkIdentity` — and Plan & limits now reports the two caps the app actually enforces, including the per-day Gemini request cap that the usage meter has always folded into its percentage without naming, with the plan badge read off the stored allowance instead of hardcoded and the billing controls deleted. and Data & privacy closes it out: a JSON export of every user-scoped table, and three typed-confirmation deletes for chat history, study data, and the account itself — the last of which needed `Document.user` changed to cascade, the one user relation that did not and the reason `prisma.user.delete()` had never been able to run. No section in settings is a disabled preview any more. See `docs/settings-implementation.md`. |
| Phase 13 | Research Workspace | R0–R7 built. M2 release-candidate acceptance completed on localhost. M3 deployment verification pending. | R0: the `ResearchProject` migration, the domain layer, owner-scoped queries and actions, the citation-style preference, the `/research` project library with create, rename, archive and delete, and the workspace shell — six phase tabs behind a `?tab=` search param, an honest empty state per tab, a sidebar entry and a dashboard card. Research projects are in the account export and the study-data delete, and account deletion still cascades. R1: the question coach — one `ADVICE`-level metered call that interrogates a topic and returns 3-5 candidate questions with their trade-offs, a bare author-year backstop that discards any generation that cites something, and a save-and-edit form for the question, sub-questions, scope, variables and hypotheses that advances the phase to `SOURCES`. R1 also added `UsageFeature.RESEARCH_WRITING`, the one migration it was planned not to need. R2: the source library — `ResearchSource` and `ResearchNote`, a derived access tier that decides whether a source may enter synthesis at all, two hand-written `CHECK` constraints and a trigger, the existing PDF upload path reused rather than rebuilt, cached source cards generated on cheap providers with an opt-in Gemini read for scanned PDFs, notes saved from the existing text-selection widget, and the Sources tab with a source detail route. R2 also amended D7 with a fourth `UsageFeature`. R3: synthesis, the M1 release gate — `ResearchArtifact`, a literature matrix and coverage warnings derived purely from cached cards at zero AI cost, one metered run producing themes, contradictions and a gap analysis together, staleness computed on read with no job or stored flag, a `PROJECT`-grounded project chat, and citation closure enforced in code so a fabricated citation is stripped by a validator rather than trusted to prompt wording. **M1 is genuinely shipped: the release gate in `docs/research/roadmap.md` §6 was driven manually on a real account on 18 September 2026 and met** — twelve sources produced a matrix with no AI call, one run produced themes, contradictions and a gap analysis with every finding source-linked and none demoted, and a twelfth source marked the result stale without re-running anything. The pass was **partial** and should not be read as full coverage: the account export check of `matchesResearchQuestion`, light/dark mode on the Synthesis tab, scanned-PDF behaviour at add time, and account deletion with a project present were not run. It also found and fixed three defects that unit tests had passed — a citation-validator hole on theme names and contradiction summaries, raw `[Sn]` markers rendering in every prose field but the claim bullets, and a sub-question coverage check that could never fire. Measured cost on the free tier (cards on Groq, the synthesis run answered by `gemini-2.5-flash`): ~56 credits per source card and 317 per synthesis run against a 150-250 estimate, with an 11-card pack at 6,657 tokens against Groq's 8,000 cap, so D5's 25-source scope needs a paid tier. R4: the outline — `ResearchSection` with its `SectionSources` join and `ResearchNote.sectionId`, a template-driven skeleton created with `createMany` and `skipDuplicates` at zero AI cost, one metered call producing every section's brief together with single-brief regeneration (since D11, grounded only on that section's assigned sources), source assignment that rejects a source from another project, add/rename/reorder/delete, methodology guidance on the methodology brief, and word targets apportioned from the template. R4 is the first phase with mixed grounding, and the separation is enforced by the brief's type rather than by prompt wording: the structural fields are template constants no model writes, and the only field that may carry a literature claim is typed as validated claims, so an unanchored sentence is demoted to an interpretation instead of being stored as a finding. **R4's Definition of Done was driven manually on a real account on 21 September 2026 and met, apart from one clause**, so it is now verified in the product and not only in the suite: the skeleton cost nothing, coverage flags named every unassigned section and source and updated correctly when sources were assigned, eleven sources across four IMRaD sections generated without a refusal, mixed grounding read correctly on every slot with no raw markers anywhere, reordering and a middle delete both survived a reload, two sections sharing a name got distinct briefs, and a hand-edited brief survived a regenerate-all with overwrite offered as an unchecked opt-in. As with R3-19 the pass was **partial** and should not be read as full coverage. The clause left un-run is part of the Definition of Done itself — "assigns their eleven sources across it" was exercised as three sources onto one section, which verifies the write, its persistence and the coverage derivation but never takes an outline to full support; the eleven-source figure above is the brief-generation pack, which #108 establishes is independent of assignment. Three whole areas were also missed: note filing was untestable on a project with no notes, the generic no-synthesis path was never exercised, and dark mode over the Outline tab was never walked methodically. It cost 189 credits against an 81-credit hold — about 2.3x (corrected 8 October 2026 from ~49 and 3.9x: 49 was the old default at Groq's provider weight, and the run was answered by Gemini), reproducing issue #101's under-estimate on a second feature, which places the fault in the reservation calculation rather than in the synthesis call. #116 fixed it and #101 closed on 8 October 2026; the October baseline over-reserved 1.9–2.4x (#126). See **Usage holds** in [the handoff](handoff.md#usage-holds) for the changes that followed. Four issues came out of the pass, all closed by 1 October 2026. The one that matters is **#107: methodology guidance crosses from advising into deciding, nondeterministically** — the same project and inputs produced "The study design will be correlational" on one run and "Choose a research design" on the next, the first contradicting the panel's own label, *not a decision made for you*. Nothing in the pipeline can currently see the difference, because both runs are the same type, both parse, and neither cites; the advising/deciding boundary inside an `ADVICE` field was carried by prompt wording alone, and is written up as a trap in `docs/research/testing.md` §6b. **#107 and #109 were fixed before R5 started**: the boundary now lives in `src/features/research/domain/advice-mood.ts`, where a guidance point is a question plus what to weigh plus what the answer must survive — a shape the violation cannot take — and a commitment-language check runs beside the citation validator, retries once, then drops the guidance rather than storing it. The prompt wording sits in the same module as the check so the two cannot drift, and it is a shared module because R5 generates far more ADVICE-level prose than R4 does. #109 was the add-section dialog never sending the word target its action read. #108 is decided as D11 in `docs/research/roadmap.md` §11 (decided 21 September, recorded 1 October 2026): "Write/Regenerate this brief" grounds only on that section's assigned sources, through `assembleSectionPack`, which R5-4 reuses; "Write/Regenerate all briefs" keeps the whole project pack; a section with no qualifying assigned source gets structural-only guidance and is told so before spending. #110 (three unconfirmed UI observations) was checked and closed on 1 October 2026 — none is an app defect. R5 (draft) is complete. R5-1, its migration — `DraftAssistMode`, the section's separate student and AI halves, `aiFirstUsedAt`, and `UserPreference.researchDraftMode` defaulting to "up_to_draft" per D4 (renamed from "assisted" the same day) — landed and was applied on 9 October 2026. R5-2 through R5-9 and R5-12 are also built; R5-10, the critique panel, landed on 12 November 2026 with saved-text feedback, source chips, provider/coverage labels, named source exclusions, outdated-feedback detection, and component/action tests. Browser verification passed on 22 November 2026. R5-11, the project-only citation picker, also landed on 12 November 2026: author/year/title search, stable marker insertion preserving selected text, explicit save, and component coverage. Browser verification passed on 22 November 2026. R5-13 also landed on 12 November 2026: successfully saved Structure/Draft generations record RESEARCH_SECTION_DRAFTED and refresh the dashboard; Coach and failed/refused runs are excluded, and failed progress bookkeeping does not fail saved prose. R5-14 automated verification passed on 12 November 2026, including the full suite, required checks and client-boundary audit. The live localhost checklist, including disposable-account export and study-data deletion, passed on 22 November 2026. See docs/research/testing.md section 6. **M2 — Plan and defend your paper** landed with R6 Review and Export on 22 November 2026 ([#156](https://github.com/KianAngeles/Thales/pull/156)). **M3 — Scholar search** landed with R7 on 23 November 2026 ([#157](https://github.com/KianAngeles/Thales/pull/157)). See the exit criteria above and the recorded passes in [Research testing](research/testing.md). |

## 12. Current Completion Snapshot

- Next.js App Router project is bootstrapped and runs locally.
- Tailwind CSS is configured.
- Prisma 7 is configured with the PostgreSQL adapter runtime pattern.
- Supabase Postgres connectivity works.
- `prisma db push` succeeds.
- A DB health route exists and works.
- Initial Prisma models `User` and `Document` are present.
- A docs system now exists to track product direction and implementation progress.
- Phase 1 design tokens, shared primitives, and grouped layouts for marketing, auth, and the protected app shell are implemented.
- `/documents` and `/documents/[documentId]` now provide ownership-aware document CRUD with loading, empty, and not-found states.
- PDF uploads now create storage-backed document records, persist file metadata on `Document`, and expose the attached source file from the document detail route.
- Gemini-backed summaries now generate from manual document content or attached PDFs, persist on the `Summary` model, and can be regenerated from the document detail route.
- Gemini-backed flashcards now generate from document source material, persist as `FlashcardSet` and `Flashcard` records, and reopen on `/flashcards`.
- Gemini-backed quizzes now generate from document source material, persist as `QuizSet` and `QuizQuestion` records, save scored `QuizAttempt` results, and reopen on `/quizzes`.
- The protected dashboard now organizes recent documents, saved summaries, flashcard decks, quiz sets, and clear next-step actions for repeat study sessions.
- Study Partner chat now persists as shared conversation history, supports optional document attachment on `/study-partner`, and also allows grounded follow-up questions directly from the document detail page.
- Progress tracking now records lightweight study events for summaries, flashcards, quiz generation, and quiz completion, and the dashboard surfaces recent activity plus completion summaries over time.
- Supabase Auth now powers `/login` and `/signup` with server actions and session cookies.
- Protected app routes redirect anonymous users to `/login`, while authenticated users with incomplete onboarding are sent to `/onboarding` before entering the app shell.
- The app `User` model now stores an optional `authUserId` bridge plus onboarding completion state for Supabase-authenticated users.
- `/api/auth/google` and `/api/auth/callback` now provide a conditional Google OAuth preparation path that stays hidden or disabled until provider setup is enabled.

## 13. Next Recommended Phase

- Build Phase 11 next: Production readiness.
- Note: the codebase was restructured after Phase 12. `app/` now holds routes
  only; everything else lives under `src/` in feature modules. Some of Phase 11
  has landed with it — HTTP rate limiting, security headers, centralized and
  validated environment configuration, and a server/client boundary the compiler
  enforces. See `docs/architecture/overview.md`.
- Reason: the MVP now includes the full core study loop plus progress visibility, so the next step is hardening environment setup, resilience, launch polish, and deployment confidence.
- Phase 13 is built through R7. M1 shipped with the partial 18 September 2026 manual pass described in the progress tracker. R4's partial pass on 21 September 2026 is recorded in `docs/research/testing.md` §6a. The signed-in acceptance check for **M2 — Plan and defend your paper** was completed on localhost on 30 November 2026. Deployment verification for **M3 — Scholar search** remains pending. Section 12 risk 13 is still open — no shadow database, so migration history cannot be replayed — but R2's hand-written SQL is verified by executing it against an ephemeral Postgres instead (`docs/research/testing.md` §7). D4 was approved on 2026-09-20. Two findings from the R4 pass shaped R5: #108, now decided as D11 (a section-scoped draft grounds only on the section's assigned sources, through the existing `assembleSectionPack`), and #107, the unenforced advising/deciding boundary in `ADVICE`-level guidance, which gets more expensive as R5 generates more of that prose.
