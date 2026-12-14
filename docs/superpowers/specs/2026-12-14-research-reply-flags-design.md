# Flagging research chat replies — Design

**Status:** draft for approval · **Date:** 2026-12-14 · **Owner:** kian

## Why

A student who doesn't trust a chat answer has nowhere to say so and nothing to do next. Thales already makes answers checkable (verified citations, page chips). This closes the loop: the student can mark a reply as wrong or weak, so they don't build on it, and ask again with their reason; and the owner (kian) learns where the AI goes wrong.

## What the student sees

```
Short sleep predicted lower GPA [Okano 2019 · p. 4]

  ⚑ Flag  ·  Copy
    │
    ▼
  What's wrong?
  ○ Not what the paper says
  ○ No source for this claim
  ○ Wrong paper cited
  ○ Unclear or off-topic
  ○ Something else
  [ optional note…                    ]
  [Flag]

  ⚑ You flagged this: not what the paper says · Undo
  [Ask again, sticking to the papers · up to N credits]
```

- `Flag` sits under every finished assistant reply in the research chat (not on cards, not while streaming, not on the fixed no-model replies).
- A flagged reply stays marked across reloads. `Undo` removes the flag.
- `Ask again, sticking to the papers` re-asks the student's question for that reply, with their reason added to the request. It costs a normal chat reply; the price is shown on the button before the click.

## Goals

1. A free, one-click way to mark a reply, with a reason, that persists.
2. A paid, explicit "ask again" that uses the reason.
3. A record the owner can read: what was flagged, why, which papers and which model.

## Non-goals

- The study partner chat (it stores replies the same way, so the table is ready for it later).
- An owner page in the app (a script for now; no admin area exists and nothing is deployed).
- AI re-checking a flagged claim. Page chips are the check.
- Flags changing anything outside the chat (sections, cards, sources).

## Anti-goals

- Spending credits on flagging, or on "ask again" without a shown price and a click.
- The student's complaint text reaching the AI except through "ask again".
- Flags outliving the chat or account they belong to.

## Approaches considered

- **A. A flags table tied to chat messages — chosen.** One row per flag, pointing at the reply, with a snapshot. Cascades with the chat and account; the report is one query; the study partner chat can reuse it.
- **B. Store the flag inside the reply** (hidden marker, like cards). No schema change, but reports must scan all messages and the marker must be stripped before history goes to the model.
- **C. One general feedback table for every feature.** Can't reference each target properly, so deletes don't cascade; built for needs nobody has.

## Design

### Data

New model `ChatReplyFlag`:
- `id`, `createdAt`, `updatedAt`
- `messageId` → `ChatMessage`, `onDelete: Cascade`; unique (one flag per reply).
- `userId` → `User`, `onDelete: Cascade`, always filtered on directly.
- `reason` enum `ChatReplyFlagReason`: `NOT_WHAT_PAPER_SAYS`, `NO_SOURCE`, `WRONG_PAPER`, `UNCLEAR`, `OTHER`.
- `note` String? (max 500 characters, plain text).
- Snapshot at flag time: `question` (the student message the reply answered, max 2,000 characters), `replyText` (max 8,000), `sourceIds` String[] (the sources the reply **cited**, read from its stored citations, not every source it was given), `provider`, `model`.
- Index on `(createdAt)` and `(reason, createdAt)` for the report.

Undo deletes the row. Flagging again replaces reason and note (upsert on `messageId`).

### Actions

- `flagReplyAction({ messageId, reason, note })`: free. The message must be an assistant reply in a research chat the caller owns; cards and fixed replies are refused. Rate limit: the existing per-user action limit pattern, generous (e.g. 30/hour).
- `unflagReplyAction({ messageId })`: free, owner-scoped.
- Thread loading returns each reply's flag (reason, note) so the marker survives reloads.

### Ask again

A new message intent `ask-again` with `messageId`, allowed on any flagged reply.

- **Which question:** the student's real question for that reply. Walk back past "Continue" turns (the fixed continue instruction) to the last ordinary student message.
- **History for this turn:** only the conversation *before* that question. The flagged reply and everything after it are left out.
- **The new turn** is appended at the end of the chat as the original question, stored with a hidden marker (like the interrupted marker) so it shows a small `Asked again` label after a reload. The marker is stripped before any history goes to the model.
- **One instruction for this turn only:** the student flagged the previous answer as `<reason>` (plus their note), and the reply must stick to what the cards say and cite each claim.
- **Price, two steps:** clicking `Ask again` first fetches the quote for this exact request (same estimate the chat meters with) and shows `Ask again · up to N credits` with a confirm. Nothing is spent until the confirm. Normal metering after that. The original reply and its flag stay.

### Flagged replies in later history

Whenever chat history goes to the model, a flagged reply is replaced by one line: `[An earlier answer here was flagged by the student (<reason label>) and should not be relied on.]` The student's note never goes into history.

### The report

`npm run flags:report` (read-only, uses `.env`): flags from the last 30 days by default (`--days N`), newest first, each with date, reason, note, question, the first 300 characters of the reply, cited source titles and model; then counts by reason and by model. It prints no user email or id (a short hash of the user id is enough to see repeats).

## Edge cases (decided)

- Reply whose question can't be found (very old chat): flag works; `Ask again` is hidden.
- Reply cut off mid-stream (interrupted): can be flagged.
- Source deleted after the flag: the snapshot keeps its id; the report shows `(removed source)`.
- Chat deleted: its flags go with it.
- Archived project: flags still show and can be removed; `Ask again` follows the chat's existing archived rule.

## Calls made during the builder check (check these)

- **Flagged replies are swapped for a one-line notice in history**, so later answers don't build on them. The note stays out.
- **"Ask again" finds the real question**, skipping "Continue" turns, and is hidden only if none exists.
- **"Asked again" is remembered** with a hidden marker, the same trick used for interrupted replies, stripped before history.
- **"Ask again" works on any flagged reply.** Its history stops before the flagged question.
- **Price comes from a quote fetched on the first click**, confirmed on the second. Nothing is computed on page load.
- **The saved copy lists the papers the reply actually cited**, not every paper it was given.

## Left to the builder

- Exact layout of the flag control under replies (must work at 390px and by keyboard).
- The precise wording of the ask-again instruction, within existing grounding rules.
- Report formatting.
