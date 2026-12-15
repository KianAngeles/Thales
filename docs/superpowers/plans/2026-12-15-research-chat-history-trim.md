# Trimming research chat history — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** History sent with a research chat question keeps the last 3 exchanges whole, shortens older replies to 400 characters, and never exceeds 6,000 characters.

**Architecture:** One pure function trims the already-built history (after flag notices, card lines and citation relabelling). `buildResearchHistory` in `src/features/research/server/chat-history.ts` calls it last, so the messages route and both ask-again paths share it.

**Tech Stack:** TypeScript, Vitest.

**Spec:** `docs/superpowers/specs/2026-12-15-research-chat-history-trim-design.md`

## Global Constraints

- Window still up to 12 messages. Last 6 messages verbatim. Older assistant replies cut to their first **400** characters at a word boundary, ending `…`; older user messages whole. Total ≤ **6,000** characters; over → drop the oldest messages first, never one of the last 4 messages.
- No model call. Flag notices, card lines, citation labels and the `Asked again` stripping are unchanged and happen before trimming.
- Branch `perf/research-chat-history-trim` from up-to-date `main`. Don't deploy.

## Review Focus

1. **A follow-up right after a long reply**: that reply (in the last 6) is sent whole, even if over 400 characters (Task 1 test).
2. **Last 4 messages alone exceed 6,000 characters**: nothing from them is dropped; only older messages go (Task 1 test).
3. **Cutting inside a citation label** (`[S2]` at character 398): the cut never leaves a half label like `[S` (Task 1 test).
4. **Ask again uses the same trimming** (Task 1 test through `buildResearchHistory`).
5. **Short chats are unchanged** (≤ 6 messages, byte-identical output) (Task 1 test).

---

### Task 1: Trim the history

**Files:**
- Create: `src/features/research/domain/trim-history.ts`
- Modify: `src/features/research/server/chat-history.ts` (call it last), `app/api/research/messages/route.ts` (log `historyChars` on the existing `[research.chat]` line)
- Test: `test/research-trim-history.test.ts`, extend the chat-history test file

**Interfaces:**
- Produces:
  ```ts
  export const HISTORY_FULL_MESSAGES = 6;
  export const HISTORY_OLDER_REPLY_CHARS = 400;
  export const HISTORY_MAX_CHARS = 6_000;
  export const HISTORY_PROTECTED_MESSAGES = 4;
  export function trimHistory<T extends { role: "USER" | "ASSISTANT"; content: string }>(history: readonly T[]): T[];
  export function historyChars(history: readonly { content: string }[]): number;
  ```
- Cut rule: if a cut lands inside `[...]`, move it before the `[`; then back to the last whitespace; append `…`.

- [ ] **Step 1: Failing tests:** 6 messages → identical array; 12 messages → first 6 assistant replies over 400 chars end `…` and are ≤ 401 chars, user messages untouched, last 6 identical; total 7,000 chars → oldest dropped until ≤ 6,000; last 4 messages totalling 7,000 → kept, everything older dropped; cut near `[S2]` never leaves `[S`; `buildResearchHistory` returns trimmed output for both the route and ask-again callers; `historyChars` sums contents.
- [ ] **Step 2: Run, confirm fail** (`npx vitest run test/research-trim-history.test.ts`). **Step 3: Implement. Step 4: Run, confirm pass.**
- [ ] **Step 5: Commit** `perf(research): trim chat history sent with each question`.

---

### Task 2: Ship

- [ ] **Step 1:** `npm run typecheck && npm run lint && npm test && npm run build`; report the count (3,261 before).
- [ ] **Step 2:** superpowers:requesting-code-review on the diff; fix or justify findings.
- [ ] **Step 3:** no paid browser check needed; tests cover the behaviour. Open the PR, merge once CI passes, pull, keep the dev server on main.
