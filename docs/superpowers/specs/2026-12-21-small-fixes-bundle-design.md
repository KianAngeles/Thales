# Small fixes bundle: AI fill double charge, "Ask again using all" on Groq, phase-link scroll

Date: 2026-12-21. Size: small change (short design). Approved by kian in chat.

## Why
Three leftovers from the progress list. The first breaks the credits rule ("credits are spent only after a stated price and a click", and never twice for one thing); the other two are an offer that cannot deliver and a navigation annoyance.

## 1. "Fill in details with AI" can charge twice
**Today.** `fillAiDetails` (src/features/research/server/ai-source-details.ts) re-reads eligibility per source, then meters it. Two tabs confirming the same quote both pass the re-read before either writes, so both run the model and both charge.

**Approaches.**
- A. Claim each source with a conditional write before metering (new nullable column). **Picked**: works across tabs, servers and connections.
- B. Postgres advisory lock: cannot be held across a minute-long model call on Supabase's pooled connections.
- C. Disable the button client-side: does nothing across two tabs.

**Design.** New column `ResearchSource.aiDetailsClaimedAt DateTime?`. Before metering a source, one `updateMany` sets it to now only where the source is still eligible (caller's, this project, `metadataVerified: false`, `year: null`) and the claim is null or older than 10 minutes. Count 1 → this run owns it and meters it; count 0 → skipped, not charged, not counted as filled. The run clears its own claim when it finishes that source (success or failure), matching on the timestamp it set so it never clears another run's newer claim. A claim older than 10 minutes is ignored, so a crashed run cannot block a paper. As built, releasing writes an already expired time instead of clearing the column, and a run claims a paper only if the column still holds what it was when the run first listed it, so a paper the AI found nothing for is not charged again by a second tab.

**Left as is, on purpose.** A paper the student confirms while the model is already running for it: the model work happened, so it is charged; the conditional write keeps the student's details. Record this in a code comment.

## 2. "Ask again using all" when only Groq is available
**Today.** Under a reply that Groq answered from every paper that fits (say 7 of 12), the link still shows, and its price step offers "using 7 of 12": paying again for the same answer.

**Design.** At quote time (and at the send's hold, which uses the same `prepareAskAgain`), mode `all` compares the papers the plan would send with the papers the reply was given. If it would send no more, return a new status and no price; nothing is charged. The quote route answers with the message:
"This reply already used every paper that fits right now (7 of 12). Try again later, when all 12 can be sent."
(numbers filled in; "1 paper" singular is not possible here since available > given ≥ 1.) The link stays visible, because Gemini can become available again later the same day; the check runs on click.

## 3. Phase links scroll the chat to the top
The phase links in the project's left column (`ProjectColumn` in src/features/research/ui/project-workspace.tsx) lack `scroll={false}`, which the draft-section links already pass. Add it.

## Non-goals
No change to prices, providers, or which papers are chosen. No refunds. No new UI beyond the one message.

## Left to the builder
Test harness details (follow the existing tests for these files); the migration name.
