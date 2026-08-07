# Handoff — 7 August 2026

Written at a device switch. Start here.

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
| `OPENROUTER_API_KEY` | Second fallback.                                                    |

Also needed, and already in `.env`: `DATABASE_URL`, `DIRECT_URL`,
`NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`,
`SUPABASE_SERVICE_ROLE_KEY`, `NEXT_PUBLIC_ENABLE_GOOGLE_AUTH`.

Optional model overrides (sensible defaults are in the code):
`GEMINI_CHAT_MODEL`, `GROQ_CHAT_MODEL`, `GROQ_STRUCTURED_MODEL`,
`OPENROUTER_CHAT_MODEL`, `OPENROUTER_STRUCTURED_MODEL`.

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

---

## 1. In flight — finish this first

**Fallback for summaries, flashcards, and quizzes.** Code-complete, typechecks
and lints clean, **never run against a live server**.

Why it exists: Gemini's free tier is ~20 requests a day. Chat already falls back
to Groq then OpenRouter, but the generation features still went straight to
Gemini and threw when it was exhausted — which, in practice, was most of the
time. This closes that hole.

### What to verify

1. Generate a summary, a flashcard set, and a quiz while Gemini is exhausted
   (or force it: set `GEMINI_CHAT_MODEL=gemini-does-not-exist` in `.env` and
   restart — remember to remove it afterwards).
2. Each should succeed via Groq rather than erroring.
3. The document page should show provenance under each panel:
   - summary / flashcards → a quiet grey line naming the provider
   - quiz → an amber **"Unverified answer key"** warning
4. Attach a scanned/image-only PDF with Gemini unavailable → generation must
   **refuse** with a message about needing Gemini, not invent content.
5. With Gemini working, no badge should appear anywhere.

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
  json_schema`. Groq's `openai/gpt-oss-120b` does, as does OpenRouter's
  `openai/gpt-oss-20b:free`. That is why each provider carries both a `model`
  (prose) and a `structuredModel` (flashcards, quizzes). Do not "simplify" these
  back into one.
- Chat titles run Groq-first and Gemini-last, the reverse of every other chain.
  Naming a chat is trivial and Gemini's 20/day is better spent on answers.

---

## 2. Loose ends

### Duplicate documents in the live database

Uploads are deduplicated by SHA-256 now, but files stored before that are still
duplicated. A dry run found three copies of `API.pdf`.

```bash
node scripts/dedupe-documents.mjs           # reports, changes nothing
node scripts/dedupe-documents.mjs --apply   # actually merges and deletes
```

`--apply` has **never been run**. It repoints chat messages, sessions, and
progress events onto the keeper before deleting, because `ChatSession.documentId`
and `ProgressEvent.documentId` both cascade on document delete — a naive delete
takes conversations and quiz history with it.

### Migration history is drifted

Every schema change this session went through `prisma db push` with a
hand-written migration file added alongside, because `prisma/migrations/` was
already inconsistent before the session started.

This works fine against the current database and **will fail on a fresh one**.
Reconcile it before deploying anywhere new, not after. Options: baseline the
existing database, or rebuild the folder from the current schema.

### Dead code noticed but left alone

- `getDocumentCountForCurrentUser` and `getRecentDocumentsForCurrentUser` in
  `app/_lib/documents.ts` — no callers.
- `Document.ingestionStatus` — written as `PENDING`, never read or updated
  anywhere that matters.

---

## 3. Next features, in the order I would take them

**Quiz results loop.** The best value for the least work. Every attempt already
stores per-question answers, and the UI shows only a percentage. Show which
questions were missed, with the explanation, and offer "make flashcards from
what I got wrong". This is the difference between generating study material and
helping someone learn.

**PDF viewer on the document page.** You can upload a PDF and then never look at
it again inside the app.

**Collections / subjects.** One flat document list will not survive a semester.
Prerequisite for any cross-document study ("quiz me on all four lectures").

**Spaced repetition.** The largest gap in the product as a *study* tool —
flashcards get generated and then never scheduled. Also the biggest build. Worth
having the quiz results loop first, so there is real signal about what the
student does not know.

Smaller, whenever: bulk select/delete on documents, quiz attempt history and
score trends, "ask about this selection" from the PDF or summary.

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
  applies to chat and generation alike.
- Anything a non-Gemini provider produced is labelled in the UI. A reply that
  had a PDF in context but could only read extracted text gets a stronger
  warning than a plain fallback.

Key modules:

| File                                 | Role                                            |
| ------------------------------------ | ----------------------------------------------- |
| `app/_lib/ai/providers.ts`           | Groq + OpenRouter client, streaming and JSON.   |
| `app/_lib/ai/grounding.ts`           | Shared grounding + refusal rules.               |
| `app/_lib/ai/study-partner-chain.ts` | Chat replies, chat titles.                      |
| `app/_lib/ai/document-generation.ts` | Summary, flashcards, quiz.                      |
| `app/_lib/ai/navigation-context.ts`  | App map + library, for the floating helper.     |
| `app/_lib/study-partner-stream.ts`   | The NDJSON wire format, in one place.           |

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
