# Trimming research chat history — Short design

**Status:** approved 2026-12-15 · **Owner:** kian

**Why:** on free tiers every token counts. A fresh chat question costs about 26–28 credits (roughly half the reply, half the notes and rules). Each later question also carries up to 12 earlier messages (~6–7k characters), adding about 10–15 credits by the sixth question. Long chats shouldn't cost more per question than short ones.

**Goals:** cap what history adds; keep follow-ups working. **Non-goals:** changing first questions, paper selection, reply length, or Draft/Outline/Review. **Anti-goals:** follow-ups losing their context; an extra model request.

**Approaches:** (A, chosen) keep recent exchanges whole, shorten older replies, cap the total. (B) AI summary of the conversation: an extra request per question, the scarcest free-tier limit. (C) fewer messages only: loses follow-up context.

**Design:**
- History still looks back over up to 12 messages (6 exchanges).
- The last 3 exchanges (6 messages) go in full.
- Older exchanges: the student's questions in full; each assistant reply cut to its first 400 characters at a word boundary, ending `…`.
- Total history capped at 6,000 characters; if over, drop the oldest messages first, never a message from the last 2 exchanges.
- Unchanged: flagged replies become their notice; cards their one line; citations relabelled per pack; the `Asked again` marker stripped. Ask again (flag and all) uses the same builder.
- The per-question log line adds `historyChars`.

**Left to the builder:** where the trimming sits in the existing history builder.
