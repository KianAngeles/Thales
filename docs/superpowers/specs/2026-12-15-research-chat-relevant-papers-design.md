# Research chat answers from the relevant papers — Design

**Status:** draft for approval · **Date:** 2026-12-15 · **Owner:** kian

## Why

Thales runs on the AI providers' free tiers. Every research chat question sends the notes for every read paper (up to ~68,000 characters), so one question in a 12-paper project cost 70 credits and students get about 14 questions a day. On free tiers the real limits are tokens per minute and requests per day, so the fix is to send less, not to cache. Sending less also lets the Groq fallback fit under its 8,000-token request cap.

## What the student sees

```
Short sleep predicted lower GPA [Okano 2019 · p. 4] …
Answered from 4 of 12 papers · Ask again using all
```

- Most replies are answered from the papers relevant to the question. When that is fewer than all, a quiet line under the reply says so, with `Ask again using all`.
- `Ask again using all` re-asks the same question with every read paper. Like `Ask again` after a flag, the first click shows `Ask again using all · up to N credits` with a confirm; the charge is capped at the shown price.
- Questions about the whole project get every paper and no line.

## Goals

1. Send only relevant paper notes for most questions, cutting credits roughly in proportion.
2. Never answer from fewer papers than the student thinks: say so, and offer all.
3. Keep answer quality: when unsure, send everything.

## Non-goals

- Changing the credit formula or using provider caching (free tiers: cached tokens still count toward quotas).
- Matching by meaning (embeddings) or an AI router (approaches B and C).
- Changing what Draft, Outline, Synthesis, Readiness or Review send.

## Anti-goals

- A paper the student named being left out.
- A follow-up ("what about the second one?") losing the papers it refers to.
- Silent narrowing: an answer from a subset with no sign of it.
- Extra requests per question.

## Approaches considered

- **A. Topic-word overlap in code — chosen.** Free, no extra request, deterministic, reuses the existing topic-word rules. Misses synonyms; the fallback (send all when unsure) turns a miss into extra cost, not a worse answer.
- **B. Embeddings.** Catches synonyms, but adds a schema change, a backfill and an embedding call per question with its own quota. Revisit if the flags report shows misses.
- **C. AI picks the papers first.** Doubles requests per question, the scarcest free-tier limit (18 Gemini requests a day). Rejected.

## Design

### 1. Choosing the papers (pure, free)

Inputs: the question, the last two assistant replies' cited source ids (from their stored citations), and the readable sources with their cards.

1. **Whole-project question** → all papers. Recognised by phrases such as "my sources", "all (of) my papers", "compare", "disagree", "agree", "contradict", "summar(ise|ize) (what )?my", "strongest", "weakest", "overall", "across (the|my) (papers|sources|studies)", "every paper", "gap(s)", and the chat's own suggestion chips.
2. **Named papers** → always in: a source whose first author's family name, or a distinctive title phrase (3+ consecutive title words), appears in the question.
3. **Follow-up papers** → always in: sources cited in the last two assistant replies, when the question has a follow-up cue ("it", "they", "that study", "the first/second/…", "this paper", "those", "more about", "why") or has no topic words of its own.
4. **Topic matches**: score each remaining source by distinct question topic words (existing `MIN_TOPIC_TERM_LENGTH`, `TOPIC_STOP_WORDS`) found in its title (×2), objective, findings and relevance-to-question. Keep sources with score ≥ 2, best first.
5. **Cap**: at most **5** papers in total. Named papers are always in; if the student names more than 5, send all. Follow-up papers come next (most recently cited first), then topic matches, until the cap.
6. **Fallback to all** (today's behaviour, no line) when the project has 5 or fewer readable papers, or when nothing was named, there are no follow-up papers and fewer than **2** topic matches. A question about one named paper ("Explain Okano 2019") sends that paper plus any topic matches; it does not fall back.

### 2. Sending them

`buildResearchChatContext` takes the chosen ids and builds the pack from those sources only, with the same per-card rendering (finding numbers included). Each card is rendered exactly as it would be with all papers sent; a smaller set never makes cards longer. Labels `S1…Sn` follow the subset; stored citations are already rewritten to stable ids, so chips and page links are unaffected. The reply stores `researchSourceIds` = the papers it was given (as today).

**Papers not sent:** after the pack, one compact list: `Also in this project (notes not included for this question): <Author Year · short title>` per paper. The chat rule changes from "if a paper isn't in this list, it isn't in the project" to: a paper in neither list isn't in the project; a paper in the second list is in the project, so say its notes weren't included and suggest **Ask again using all**. Never describe it from memory.

**Earlier citations in history:** when history goes to the model, stored citations are written as the current pack's `S` label if that paper is in this pack, otherwise as `(Author Year)`. That's how "the second one" stays resolvable.

### 3. The line under the reply

Shown when a reply's given papers are fewer than the project's readable papers at render time: `Answered from N of M papers · Ask again using all`. Not shown on cards, fixed replies, or replies given all papers.

### 4. Ask again using all

New intent `ask-all` with `messageId`, built on the ask-again machinery from PR #199 (`server/ask-again.ts`, the quote route, the capped charge): same real-question lookup, same history rule (only messages before that question, flagged replies as notices), every readable paper, quote first via the existing quote route (`mode: "all"`), confirm, charge capped at the quote. The re-asked question shows the `Asked again` label. No flag needed.

### 5. Measuring it

The usage record of each chat turn already has its tokens. Add to the chat turn's server log line: papers given, papers available, and whether the fallback fired, so the effect can be checked in development.

## Edge cases (decided)

- Question that names a paper not in the project: no source matches by name; normal selection runs; the model's rules already say "not in this project".
- Project with exactly 6 papers and a 2-paper match: subset of 2, line shown.
- History shows citations to a source since deleted: ignored.
- Ask-again after a flag still uses the reply's own selection rules (a fresh selection for that question).

## Expected effect

Cards are capped at about 1.5–2 kB each, so a 12-paper pack is roughly 6,000 tokens; history (up to 12 messages) and the reply make up much of the rest. Answering from 4 of 12 papers should cut a typical question by around half, not two-thirds. Trimming history is a separate, later lever.

## Calls made during the builder check (check these)

- **Papers not sent are listed by title** (about a line each), so the AI says "its notes weren't included", never "not in this project".
- **Named papers always win**: naming more than 5 sends all.
- **A question about one named paper sends just that paper** (plus topic matches); the "fewer than 2" fallback only applies when nothing was named or followed up.
- **Cards keep their normal size** in a smaller set.
- **Earlier citations in history** become the current `S` label or `(Author Year)`.

## Left to the builder

- Exact phrase list and follow-up cues, as long as the tests' examples hold.
- Where the selection log line goes.
