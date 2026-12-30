# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Students and self-directed learners who study from PDFs, notes, and reference materials — a broad audience, not tied to one course, school, or cohort. They are doing focused, often solo study sessions and want raw source material turned into usable study output with minimal manual prep.

## Product Purpose

Thales AI Study Assistant is a document-centered study workspace: users upload learning material (primarily PDFs) and the product converts it into structured study outputs — summaries, flashcards, and quizzes — plus conversational study support, either grounded in a specific document or general-purpose. Success means less manual study prep and more time actually studying, inside a calm, trustworthy tool rather than a novelty AI demo.

## Positioning

The product's differentiating mechanism is source-grounded honesty under real-world AI constraints: every generation and chat reply runs through a provider fallback chain (Gemini → Groq → OpenRouter) so the app keeps working when a free-tier limit is hit, but it never silently degrades — non-Gemini output is labeled in the UI, quiz answer keys from a fallback provider carry an explicit "unverified" warning, and a scanned/image-only PDF with no extractable text causes the app to refuse rather than answer ungrounded. Document-grounded chat and the universal study-partner chat are kept deliberately distinct so a response never implies grounding it doesn't have.

## Operating Context

- Users upload PDFs (via Supabase Storage) or enter manual content; PDFs are extracted to structured Markdown at upload time (tables preserved, headings detected by font size and identity).
- Core loop: upload/create a document → generate summary / flashcards / quiz → review or study from the output → optionally ask follow-up questions grounded in that document.
- A separate `/study-partner` surface supports general study conversation not tied to a document, with explicit (not implied) document attachment.
- Documents can optionally belong to one flat `Collection` (no nesting) for organization.
- Flashcards support spaced repetition (SM-2) via a cross-document due-card review queue.
- Quizzes support both a standard form and a one-at-a-time flashcard-style mode, with scored attempts, history, and score trends over time.
- Users can select text in a saved summary, a PDF's own text layer, or an assistant reply and ask a follow-up question about that exact selection.
- Both light and dark mode are required, first-class states, not optional polish.

## Capabilities and Constraints

- Auth via Supabase Auth; protected app shell gated behind sign-in, with a server-enforced onboarding step for incomplete accounts.
- AI generation and chat depend on a three-provider fallback chain; Gemini's free tier (500 requests/day, shared by every student) is the primary and only provider that can read a PDF directly (multimodal), so the fallback chain is a functional necessity, not a nice-to-have.
- Explicitly excluded from MVP scope: real-time collaboration, shared/multi-user classrooms, billing/subscriptions, a native mobile app, and an advanced analytics/spaced-repetition engine beyond the SM-2 implementation already shipped.
- No formal accessibility standard is targeted (no WCAG certification requirement) — good practice (contrast, keyboard access, semantic HTML) applies as general engineering hygiene, not a compliance target.
- "Thales" is the current project name/codename; treat it as descriptive, not a binding brand identity — future naming or identity decisions are open.

## Evidence on Hand

No real users, testimonials, case studies, or press exist yet. Do not fabricate any of these in future work. Development has been verified live against a real (test) Supabase user and real Gemini/Groq/OpenRouter responses throughout, per `docs/handoff.md`, but this is developer-side verification, not product evidence like customer proof or usage data.

## Product Principles

1. Keep the product document-first: users should always know what study output came from which source.
2. Never let an AI response imply more grounding or confidence than it actually has — label fallback provider output, warn on unverified answer keys, and refuse rather than hallucinate when there's no extractable source text.
3. Prioritize clarity over density: every page should have a primary action and an obvious next step.
4. Maintain a premium academic, calm-focus tone in both light and dark mode rather than a playful consumer tone.
5. Reuse shared components and interaction patterns (e.g. text-selection → ask-about-this) across surfaces instead of building one-off variants per page.
