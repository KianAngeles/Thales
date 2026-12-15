# Flagging research chat replies — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Students can flag a research chat reply with a reason (free, persistent, undoable) and ask again with that reason (paid, quoted first); flagged replies stop feeding later answers; the owner reads flags with `npm run flags:report`.

**Architecture:** A new `ChatReplyFlag` table (one per assistant `ChatMessage`, cascading with the chat and the user) holds the reason, note and a snapshot. Server actions flag/unflag; thread loading returns each reply's flag. The messages route gains an `ask-again` intent and a quote endpoint that share one builder for the question, the trimmed history and the one-turn instruction. History sent to the model replaces flagged replies with a fixed notice.

**Tech Stack:** Next.js 16, React, Prisma + Postgres, Zod, Vitest + Testing Library.

**Spec:** `docs/superpowers/specs/2026-12-14-research-reply-flags-design.md`

## Global Constraints

- Flagging and unflagging are free and call no model. `Ask again` spends credits only after the student has seen `Ask again · up to N credits` and confirmed; if the server's estimate is now higher, nothing runs and the new price is shown (same rule as the Draft editor's `updatedQuote`).
- Research chat only. Assistant replies only: not cards, not fixed no-model replies, not while streaming.
- Reasons (enum → label, exact): `NOT_WHAT_PAPER_SAYS` "Not what the paper says", `NO_SOURCE` "No source for this claim", `WRONG_PAPER` "Wrong paper cited", `UNCLEAR` "Unclear or off-topic", `OTHER` "Something else". Note ≤ 500 characters, plain text.
- Copy (exact): button `Flag`; heading `What's wrong?`; marker `You flagged this: <label lowercased> · Undo`; action `Ask again, sticking to the papers`; quoted `Ask again · up to N credits` + `Confirm`; label on the re-asked question `Asked again`.
- History notice (exact): `[An earlier answer here was flagged by the student (<label>) and should not be relied on.]` The note never goes to the model, except inside the ask-again instruction for that one turn.
- The report never prints a user email or id; a short hash of the user id only.
- Works at 390px and by keyboard. Graphite tokens only. Branch `feat/research-reply-flags` from up-to-date `main`. Don't deploy.

## Review Focus

1. **Another user's message id** sent to flag, unflag, quote or ask-again → not found, nothing written (Task 1 + 3 tests).
2. **Flag on a card, a no-sources reply or a user message** → refused (Task 1 test).
3. **Reply that followed "Continue"** → ask-again re-asks the real question, not the continue instruction; a reply with no real question → `Ask again` hidden (Task 3 test).
4. **Quote shown, then the project gained sources** (estimate rises) → no run, new price returned (Task 3 test).
5. **History after a flag**: the next ordinary message sends the notice instead of the flagged text, and the `Asked again` marker never reaches the model (Task 2 test).

---

### Task 1: The flags table and flag/unflag

**Files:**
- Modify: `prisma/schema.prisma`; Create: a migration `…_chat_reply_flags`
- Create: `src/features/research/domain/reply-flags.ts`, `src/features/research/server/reply-flags.ts`, `src/features/research/actions/reply-flags.ts`
- Modify: `src/features/research/server/chats.ts`, `src/features/research/domain/chats.ts` (turn gets `flag`)
- Test: `test/research-reply-flags.test.ts`, extend `test/research-chats.test.ts`

**Interfaces:**
- Schema: `ChatReplyFlag { id, messageId @unique → ChatMessage onDelete Cascade, userId → User onDelete Cascade, reason ChatReplyFlagReason, note String?, question String, replyText String, sourceIds String[], provider AiProvider?, model String?, createdAt, updatedAt; @@index([createdAt]); @@index([reason, createdAt]) }`.
- Produces:
  ```ts
  // domain
  export const REPLY_FLAG_LABELS: Record<ChatReplyFlagReason, string>;
  export const MAX_FLAG_NOTE = 500;
  export function replyFlagNotice(reason: ChatReplyFlagReason): string; // the history notice
  // server
  export async function flagReply(userId: string, input: { messageId: string; reason: ChatReplyFlagReason; note?: string }): Promise<{ ok: true } | { ok: false; message: string }>;
  export async function unflagReply(userId: string, messageId: string): Promise<boolean>;
  export function findRealQuestion(messages: readonly { id: string; role: ChatMessageRole; content: string }[], replyId: string): { id: string; content: string } | null;
  // actions: flagReplyAction(prev, formData), unflagReplyAction(prev, formData) → { message?: string; saved?: boolean }
  // ResearchChatTurn gains: flag?: { reason: ChatReplyFlagReason; note: string | null }; canAskAgain?: boolean
  ```
- `flagReply`: message must be an assistant message in a research workspace chat the user owns (`projectChatScope`), not a card and not a fixed reply (`readResearchCard`, `researchReplyFailure`, the no-sources text); upsert on `messageId`; snapshot `question` (via `findRealQuestion`, capped 2,000; empty string if none), `replyText` (stripped, capped 8,000), `sourceIds` = cited ids parsed with `segmentResearchChatCitations` from the stored reply, `provider`, `model`. Rate limit: reuse an existing action limiter at about 30/hour.
- `findRealQuestion`: nearest earlier USER message whose content isn't the continue instruction (`continueResearchReply`) and isn't an `Asked again` marker-only message; null if none.
- `readProjectResearchChat` adds `flag` and `canAskAgain` (= a real question exists) per assistant turn, with one query for the chat's flags.

- [ ] **Step 1: Failing tests:** flag saves reason, note and snapshot with cited ids only; flag again replaces reason/note; note of 501 chars refused; card / no-sources / user message refused; an interrupted reply can be flagged; another user's message → refused and nothing written; unflag removes; deleting the chat session deletes its flags (real-Postgres or Prisma cascade test following the repo's existing pattern); `findRealQuestion` skips a continue turn; thread load returns `flag` and `canAskAgain`.
- [ ] **Step 2: Run, confirm fail. Step 3: Implement (`npx prisma migrate dev --name chat_reply_flags`). Step 4: Run, confirm pass; `npx prisma migrate status` up to date.**
- [ ] **Step 5: Commit** `feat(research): flag chat replies`.

---

### Task 2: History respects flags; the `Asked again` marker

**Files:**
- Modify: `src/features/research/domain/chat-reply.ts` (marker store/read), `app/api/research/messages/route.ts` (history builder)
- Test: extend `test/research-chat-reply.test.ts` and the messages route tests

**Interfaces:**
- Produces:
  ```ts
  export function storeAskAgainQuestion(text: string, reason: ChatReplyFlagReason): string; // "\u001eresearch-chat:ask-again:<REASON>\n" + text
  export function readAskAgainQuestion(content: string): { text: string; reason: ChatReplyFlagReason } | null;
  ```
  `readResearchReply` / user-turn display strip the marker; the thread turn gets `askedAgain: true`.
- History builder: load the window's message ids and their flags; a flagged assistant message's history content is `replyFlagNotice(reason)`; a user message with the marker sends only its text.

- [ ] **Step 1: Failing tests:** marker round-trips and an unknown reason reads as null; a flagged reply in the window is sent as the exact notice; the note is never in history; the marker text never reaches the provider (spy on the history passed to the chain); unflagged replies unchanged.
- [ ] **Step 2: Run, confirm fail. Step 3: Implement. Step 4: Run, confirm pass.**
- [ ] **Step 5: Commit** `feat(research): flagged replies stop feeding later answers`.

---

### Task 3: Ask again, with a quote first

**Files:**
- Create: `src/features/research/server/ask-again.ts`, `app/api/research/messages/quote/route.ts`
- Modify: `app/api/research/messages/route.ts` (intent `ask-again`)
- Test: `test/research-ask-again.test.ts`, extend the messages route tests

**Interfaces:**
- Produces:
  ```ts
  export const ASK_AGAIN_INTENT = "ask-again";
  export async function buildAskAgainTurn(userId: string, projectId: string, sessionId: string, messageId: string):
    Promise<{ question: string; reason: ChatReplyFlagReason; history: { role: "USER" | "ASSISTANT"; content: string }[]; instruction: string } | null>;
  // instruction: "The student flagged the previous answer to this question as: <label>.<' Their note: "<note>"' if any> Answer again using only what the source notes say, and cite every claim."
  ```
- `buildAskAgainTurn`: owner-scoped; the message must be flagged; question from `findRealQuestion`; history = up to `HISTORY_WINDOW` messages **before** that question, built with Task 2's rules; null when anything is missing.
- Quote route `POST /api/research/messages/quote` `{ projectId, sessionId, messageId }` → `{ credits }` using `estimateChatTurn` on the same question, history and context (+ instruction). No metering.
- Messages route with `intent: "ask-again"`, `messageId`, `quotedCredits`: build the turn; if the estimate exceeds `quotedCredits` → 409 `{ quote: credits }`, nothing saved; else store the user message with `storeAskAgainQuestion`, append the instruction to this turn's request only, meter and stream as a normal turn. Archived project → the chat's existing archived response.

- [ ] **Step 1: Failing tests:** history ends before the flagged question; the instruction contains the label and note; unflagged message → null/404; another user's message → 404 on both routes; quote equals the metered estimate for the same input; estimate above `quotedCredits` → 409 with the new quote and no message saved; happy path saves the marker question and calls the provider once with the instruction; continue-turn reply re-asks the real question.
- [ ] **Step 2: Run, confirm fail. Step 3: Implement. Step 4: Run, confirm pass.**
- [ ] **Step 5: Commit** `feat(research): ask again after a flag, quoted first`.

---

### Task 4: Flag controls in the chat

**Files:**
- Create: `src/features/research/ui/reply-flag.tsx`
- Modify: `src/features/research/ui/research-chat.tsx`
- Test: `test/research-reply-flag.test.tsx`

**Behaviour:** under each finished assistant reply that isn't a card or fixed reply: `Flag` opens an inline form (`What's wrong?`, five radio options, note textarea with a counter to 500, `Flag` submit). Flagged: the marker line with `Undo`, and, when `canAskAgain`, `Ask again, sticking to the papers`. First click fetches the quote and shows `Ask again · up to N credits` with `Confirm` and `Cancel`; `Confirm` sends `intent: "ask-again"` through the existing send path; a 409 replaces the quote with the new one. A user turn with `askedAgain` shows the `Asked again` label. All controls reachable by keyboard; Escape closes the form.

- [ ] **Step 1: Failing tests:** no `Flag` on cards, fixed replies or the streaming reply; submitting sends reason and note; marker shows the lowercased label and Undo works; Ask again hidden when `canAskAgain` is false; first click shows the quote and sends nothing; Confirm sends the intent with `quotedCredits`; 409 shows the new price; note counter stops at 500; `<b>` in a note renders as text; `Asked again` label on the re-asked question.
- [ ] **Step 2: Run, confirm fail. Step 3: Implement. Step 4: Run, confirm pass.**
- [ ] **Step 5: Commit** `feat(research): flag and ask-again controls in the chat`.

---

### Task 5: `npm run flags:report`

**Files:**
- Create: `scripts/flags-report.mjs` (follow `scripts/cleanup-orphan-documents.mjs`'s env loading), `src/features/research/domain/flags-report.mjs` (pure formatter)
- Modify: `package.json` (`"flags:report": "node --env-file-if-exists=.env scripts/flags-report.mjs"`)
- Test: `test/research-flags-report.test.ts`

**Behaviour:** read-only; `--days N` (default 30). Prints, newest first: date, reason label, note, question, first 300 characters of the reply, cited source titles (`(removed source)` for missing ids), provider/model, and `user <8-char hash>`. Then counts by reason and by model. No email, no raw user id.

- [ ] **Step 1: Failing tests (formatter):** output contains labels and counts; reply text truncated at 300; removed source shown as `(removed source)`; no `@` or raw user id in the output; hash stable for the same user.
- [ ] **Step 2: Run, confirm fail. Step 3: Implement. Step 4: Run, confirm pass.**
- [ ] **Step 5: Commit** `feat(research): flags report script`.

---

### Task 6: Ship

- [ ] **Step 1:** `npm run typecheck && npm run lint && npm test && npm run build`; `npx prisma migrate status`. Report the count (3,075 before).
- [ ] **Step 2:** superpowers:requesting-code-review against this plan and the spec; fix or justify findings in the PR body.
- [ ] **Step 3: Browser check.** One normal chat question is allowed (state credits before and after): in a throwaway project with at least one read source, or a new chat in an existing project that has read sources (delete that chat afterwards). Flag the reply with a note → marker; reload → still there; Undo → gone; flag again → `Ask again` → quote shows; **Cancel, don't confirm**. Run `npm run flags:report` and paste its output (redact nothing it shouldn't contain). 390px and keyboard.
- [ ] **Step 4:** commit, push, `gh pr create --title "Research: flag chat replies"` with summary, credits, review findings, test count.
