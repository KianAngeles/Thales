# Research piece 5: the section card in chat — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A student types "make the significance of the study per beneficiary" in the project chat and gets a card where they confirm the part, the papers it uses, the format and how much Thales writes (Coach / Structure / Draft), see the cost, and run it. The output goes to the part's AI column and the Draft panel opens on that part beside the chat.

**Architecture:** The messages route already answers paper searches without a model (piece 4). It now also recognises a section request (`detectDraftRequest`, extended with "make"/"create" and part titles) and stores a **section card** as a structured assistant message, using the same `\u001eresearch-chat:card\n` storage. No model call, no credits, no schema change. Like the papers card, everything that can change (the part, its sources, the reading state, the price) is filled in live each time the chat loads. Running the card goes through a new server action that assigns the chosen papers, saves the format and then calls the **same generation core** as the Draft editor (`generateSectionDraftAction`, extracted into a shared function), so the holds, the gate, the Draft confirmation and the citation rules are identical.

**Tech Stack:** Next.js 16 (App Router, Server Actions), React, Prisma, Zod, Vitest + Testing Library.

**Spec:** `docs/superpowers/specs/2026-12-04-research-chat-workspace-design.md`, section "5. Section card in chat", plus "Ticked but unread papers in the section card" (builder-check calls) and the edge cases "Part deleted while its card is in chat history" and "Results card when the student has no research question".

## Global Constraints

- Creating a section card costs nothing and calls no model. Running it costs exactly what the card showed, through the existing hold: if the server's estimate is higher than the number shown, nothing runs and the card shows the new price (existing `updatedQuote` behaviour).
- Output goes only to the part's `aiContent` through `writeGeneratedProse`. The chat never shows drafted prose: the card's stored outcome holds the mode, the part id and the time, never `aiContent`. Coach writes nothing to the part (as today); its points show in the card.
- Same rules as the editor, from the same code: `modeAvailability` / `offeredModes` (Settings ceiling, sources rule, the same disabled sentences from `unavailableReason`), `formatBlockedReason`, "Save a research question first", Draft needs an explicit per-part confirmation, citations resolved in code. No second copy of any rule.
- Every refusal comes before `runMetered`. A refused run assigns nothing, saves no format and charges nothing.
- Chapters hold no writing. A request that names a chapter ("write my introduction" in IMRaD) shows that chapter's parts to pick from.
- "Write my whole paper" keeps today's model reply and `WriteHandoffCard`. Unchanged.
- Old chats keep rendering: a stored turn without a card still gets today's client-side `WriteHandoffCard`.
- Copy (exact):
  - Card title: `<Part title>` with `in <Chapter title>` under it.
  - Missing part: `<Chapter title> has no <Part title> yet.` and a button `Add <Part title> to <Chapter title>`.
  - Ambiguous: `Which part?` and a list of matching parts as `<Part> · <Chapter>`.
  - Papers heading: `Using`. Picked papers have a checkbox each; the part's already-assigned sources are listed under `Already assigned to this part` with no checkbox.
  - Paper states: `Reading…`, `No full text yet. Add the PDF in Sources.`, `Removed from project`.
  - Mode reasons, in addition to the existing sentences: `Waiting for <n> paper(s) to finish reading.` (Structure and Draft only) and `Save a research question first.` (all modes, with a link to the Question tab).
  - Cost line: Structure/Draft `Up to <N> credits · Goes to the AI column of <Part>, never into your text`; Coach `Up to <N> credits · Coach asks questions and writes nothing into your part`.
  - Run buttons: `Get coaching`, `Write structure`, `Write draft`. While running: `Working…`.
  - Draft confirm (inside the card, before the run button is enabled): `Turn on Draft for "<Part>"?` with the same body text the editor's picker uses, and `Turn on Draft`.
  - Done: `Done. <Structure|Draft> is in the AI column of <Part>.` with `Open <Part>`. Coach done: the points, then `Open <Part>`.
  - Part deleted later: `Part removed.` and nothing to press.
- Graphite tokens only. Works at 390px. Tap targets ≥44px.
- Never commit `build/graphite-prototypes`. Branch `feat/research-section-card` from up-to-date `main`. Don't deploy.

## Review Focus

1. **The chat session survives the run.** On `/research/<id>?chat=<session>`, running the card opens the Draft panel on the part and the same chat stays open (`chat=` kept). Pin with a test on the href builder (Task 5).
2. **A refused run changes nothing.** Settings at `coach_only` and a tampered `mode=DRAFT`: refused with the preference sentence, no source assigned, no format saved, no meter call (Task 4).
3. **Tampered ids.** `sourceIds` that are not in the card's picked list, or belong to another project, are ignored; another user's `messageId` returns not found; a `sectionId` from another project is refused (Task 4).
4. **Papers still reading.** A picked paper with no card yet: Coach runs; Structure and Draft are disabled with the waiting sentence; unticking that paper enables them if other read sources remain (Task 2 + 5).
5. **Part deleted after the card was made.** The card reads `Part removed.`; a stale run posts are refused with "That section could not be found." (Task 2 + 4).

---

### Task 1: Recognise section requests and formats

**Files:**
- Modify: `src/features/research/domain/write-handoff.ts`
- Create: `src/features/research/domain/format-request.ts`
- Test: `test/research-write-handoff.test.ts` (extend), `test/research-format-request.test.ts` (create)

**Interfaces:**
- Produces:
  ```ts
  export type HandoffSection = { id: string; title: string; parentId?: string | null; slot?: string };
  export type MissingPart = { slot: string; title: string; chapterSlot: string };
  export type DraftRequest =
    | { kind: "none" }
    | { kind: "whole-paper" }
    | { kind: "section"; section: HandoffSection | null; missingTitle?: string;
        /** Two or more parts match, or the target is a chapter: its parts. */
        candidates?: HandoffSection[];
        /** A template part this project doesn't have yet. */
        missingPart?: MissingPart };
  export function detectDraftRequest(message: string, sections?: readonly HandoffSection[], template?: ResearchTemplate): DraftRequest;

  export function formatFromRequest(message: string, slot: string): string | null; // a key from formatsFor(slot), or null
  ```
  Existing callers (`research-chat.tsx`, `research-landing-composer.tsx`) keep compiling and behaving the same: the new fields are optional.
- Matching order: (1) the project's own part titles (longest first; two parts with the same normalised title → `candidates`); (2) a chapter title → `candidates` = its parts; (3) template part titles and these aliases for the project's template (`significance` → Significance of the Study; `problem statement`, `statement of the problem`; `scope`, `scope and delimitation(s)`; `background`, `background of the study`; `definition of terms`; `theoretical framework`; `conceptual framework`; `objectives`; `hypothesis`, `hypotheses`; `rrl`) → existing part or `missingPart`; (4) today's `standardSectionTitles`; (5) generic and whole-paper as today.
- Verbs: add `make` and `create` to the request prefix. Advice questions still never match.

- [ ] **Step 1: Write the failing tests.** `make the significance of the study` with a part titled "Significance of the Study" → that part. `create my statement of the problem` → that part. `make the significance` → same part via alias. Project without that part → `missingPart: { slot: "significance", title: "Significance of the Study", chapterSlot: <its chapter's slot> }`. Two parts titled "Synthesis" → `candidates` of both. IMRaD `write my introduction` → `candidates` = Introduction's parts. Unchanged: `how do I make the significance of the study?` → none; `write my whole paper` → whole-paper; `make a list of papers on sleep` → none; `write the significance of the study outline` → none. Format: `make the significance of the study per beneficiary` → `"per-beneficiary"` key (use the real key from `part-formats.ts`); `… in paragraphs` → the Paragraphs key; a format label from another part's list → null; no format words → null.
- [ ] **Step 2: Run, confirm fail** (`npx vitest run test/research-write-handoff.test.ts test/research-format-request.test.ts`).
- [ ] **Step 3: Implement.** Keep `detectDraftRequest` one function; put the alias table next to `standardSectionTitles`. `formatFromRequest` matches each format's lowercased label (and its key with hyphens as spaces) as a whole phrase in the text after the target.
- [ ] **Step 4: Run, confirm pass, and run the whole `test/research-*` suite for regressions. Commit** `feat(research): recognise part requests and named formats`.

---

### Task 2: The stored section card and its live view

**Files:**
- Modify: `src/features/research/domain/chat-reply.ts` (card union and schema)
- Create: `src/features/research/server/chat-section-card.ts` (create-time picks and live annotation)
- Modify: `src/features/research/server/chats.ts` (`readProjectResearchChat` also annotates section cards, one batch per load)
- Test: `test/research-chat-card-storage.test.ts` (extend), `test/research-chat-section-card.test.ts` (create)

**Interfaces:**
- Produces (stored, in `chat-reply.ts`):
  ```ts
  export type SectionCardOutcome =
    | { status: "written"; mode: "STRUCTURE" | "DRAFT"; sectionId: string; at: string }
    | { status: "coached"; sectionId: string; at: string; points: GuidancePoint[] };
  export type SectionCard = {
    kind: "section";
    sectionId: string | null;
    candidateIds: string[];                         // max 30
    missingPart: MissingPart | null;
    pickedSourceIds: string[];                      // max 25
    format: string | null;                          // from the request, if named
    outcome: SectionCardOutcome | null;
  };
  export type ResearchChatCard = PapersCard | NoSourcesCard | SectionCard;
  ```
  The schema rejects any other field (no `aiContent`, no text from the part).
- Produces (live, never stored, in `chat-section-card.ts`):
  ```ts
  export type LiveSectionCard = SectionCard & {
    live:
      | { state: "removed" }
      | { state: "choose"; candidates: { id: string; title: string; chapterTitle: string }[] }
      | { state: "missing"; chapterId: string | null; chapterTitle: string | null }
      | { state: "ready";
          part: { id: string; title: string; chapterTitle: string; slot: string;
                  formats: { key: string; label: string; needsBeneficiaries: boolean }[];
                  format: string | null; beneficiaries: string[]; assistMode: DraftAssistMode };
          picked: { id: string; title: string; state: "read" | "reading" | "no-text" | "removed" }[];
          assigned: { id: string; title: string }[];
          /** Only on the newest card with no outcome; null on older cards. */
          assist: (SectionAssist & { waitingCount: number }) | null };
  };
  export async function pickSourcesForSectionCard(userId: string, projectId: string, sessionId: string, now: Date): Promise<string[]>;
  export async function annotateSectionCards(userId: string, projectId: string, cards: (SectionCard | undefined)[]): Promise<(LiveSectionCard | undefined)[]>;
  ```
- `pickSourcesForSectionCard`: the newest papers card among the session's last 10 messages; its rows whose live match is `same` and whose source was created after that card's message. Empty when there is none. (This is "the papers you just added from that card"; see "Calls made".)
- `assist` is priced with `describeSectionAssist` over `packFromSources(assigned ∪ picked with state "read")`, so the card's price is the price after assignment. `waitingCount` = picked with state `reading`. When `waitingCount > 0`, Structure and Draft are reported unavailable with the waiting sentence (Coach stays available).

- [ ] **Step 1: Write failing tests.** Storage: a section card round-trips; an extra `aiContent` field is stripped or rejected; 26 picked ids rejected. Picks: papers card two messages back with 3 rows added after it and 1 row that was already in the project → 3 ids; papers card 11 messages back → none. Annotate: deleted part → `removed`; part from another project id → `removed`; ambiguous → `choose` with chapter titles; picked paper without a card → `reading` and Structure/Draft unavailable with the waiting sentence; picked paper with no text → `no-text` and excluded from the price; two section cards → only the newest unrun one gets `assist`; one batched query for N cards (assert call counts on the mocked Prisma).
- [ ] **Step 2: Run, confirm fail. Step 3: Implement. Step 4: Run, confirm pass.**
- [ ] **Step 5: Commit** `feat(research): stored section card with live part, papers and price`.

---

### Task 3: The messages route answers section requests with a card

**Files:**
- Modify: `app/api/research/messages/route.ts`
- Test: extend the messages route tests

**Interfaces:**
- Consumes: Task 1 `detectDraftRequest(message, parts, project.template)`, `formatFromRequest`; Task 2 `pickSourcesForSectionCard`, `storeResearchCard`.
- Order in the route: paper search (piece 4) → **section request** → write-handoff intent → no readable sources → model path.
- Section request (`kind === "section"`, not sent with `intent: write-handoff`): build the card (`sectionId` = matched part or null; `candidateIds`; `missingPart`; `pickedSourceIds`; `format` from `formatFromRequest` only when a single part is known; `outcome: null`) and persist both messages with the same `replyWithoutModel` helper and NDJSON event shape the search path uses (`card` event with `messageId`). No provider call, no usage row. Archived project → 409 `Restore this project before writing.` Works with zero sources.
- `whole-paper` → unchanged (model reply; the client shows `WriteHandoffCard`).

- [ ] **Step 1: Write failing tests:** `make the significance of the study` persists a section card for that part and never calls the provider (spy); with a papers card two turns earlier and 2 papers added from it, `pickedSourceIds` has those 2; `make the significance of the study per beneficiary` stores the format key; zero sources still gets the card; `write my whole paper` still takes the model path; archived → 409.
- [ ] **Step 2: Run, confirm fail. Step 3: Implement. Step 4: Run, confirm pass.**
- [ ] **Step 5: Commit** `feat(research): section requests get a card, not a model reply`.

---

### Task 4: One generation core, and the card's actions

**Files:**
- Create: `src/features/research/server/generate-section-draft.ts` (the body of `generateSectionDraftAction`, moved; `server-only`, not a `"use server"` file, so it can't be called from the client)
- Modify: `src/features/research/actions/draft.ts` (`generateSectionDraftAction` becomes a thin wrapper; behaviour identical)
- Create: `src/features/research/actions/chat-section-card.ts`
- Create: `src/features/research/server/chat-card-message.ts` (move the owned-card lookup out of `app/api/research/chat-papers/import/route.ts` so both use it)
- Test: existing draft action tests pass untouched; create `test/research-chat-section-card-actions.test.ts`

**Interfaces:**
- Produces:
  ```ts
  // server/generate-section-draft.ts
  export async function generateSectionDraft(
    appUser: { id: string; timeZone: string },
    input: { projectId: string; sectionId: string; mode: DraftAssistMode;
             quotedCredits: string | null; draftConfirmed: boolean },
  ): Promise<DraftFormState>;

  // server/chat-card-message.ts
  export async function readOwnedChatCard<K extends ResearchChatCard["kind"]>(
    userId: string, projectId: string, sessionId: string, messageId: string, kind: K,
  ): Promise<{ messageId: string; card: Extract<ResearchChatCard, { kind: K }> } | null>;
  export async function writeChatCard(userId: string, messageId: string, card: ResearchChatCard): Promise<void>;

  // actions/chat-section-card.ts
  export type SectionCardFormState = DraftFormState & { done?: { href: string } };
  export async function setSectionCardTargetAction(prev: SectionCardFormState, formData: FormData): Promise<SectionCardFormState>;
  // fields: projectId, sessionId, messageId, sectionId → must be a part of this project; stores sectionId,
  // clears candidateIds/missingPart. Free.
  export async function runSectionCardAction(prev: SectionCardFormState, formData: FormData): Promise<SectionCardFormState>;
  // fields: projectId, sessionId, messageId, mode, sourceId[] (kept-ticked picks), format?, beneficiary[] +
  // setBeneficiaries, quotedCredits, confirmDraft ("1" for Draft)
  ```
- `runSectionCardAction` order: (1) owned card, target is an existing part of this project, card `live` would not be `removed`; (2) research question saved; (3) preference allows `mode` (`modeAvailability` with `hasAssignedSources: true`, so only the preference is judged here); (4) Draft requires `confirmDraft === "1"` → else `Turn on Draft for this part before generating.`; (5) assign each posted `sourceId` that is in `card.pickedSourceIds` with `setSourceAssignment` (others ignored); (6) save `format` / beneficiaries with `setPartFormat` when sent and different; (7) `generateSectionDraft(…, { draftConfirmed: true })`, which runs the full existing gate again, including sources and `formatBlockedReason`. Steps 1–4 refuse with nothing written. If step 7 refuses or fails after 5–6, the assignments and format stay (both free, visible in the Draft panel). On `updatedQuote`, return it unchanged.
- On success: write `outcome` (`written` with the mode, or `coached` with the points) to the card with `writeChatCard`, set the part's `assistMode` to `mode` (the stored "remembered mode"), and return `done.href` (Task 5's `panelHrefKeepingChat`, with the card's `sessionId`).
- `generateSectionDraft` takes `draftConfirmed` instead of reading the HMAC confirmation. The editor action keeps checking `hasDraftConfirmation` and passes the result in. Only these two callers may pass `true`.

- [ ] **Step 1: Write failing tests:** happy Structure run assigns the 2 kept picks, saves the format, calls the core once, stores `written` with no prose in the stored card, sets `assistMode`; `coach_only` + `DRAFT` → preference sentence, `setSourceAssignment`/`setPartFormat`/`runMetered` never called; Draft without `confirmDraft` → refusal, nothing written; a posted `sourceId` not in `pickedSourceIds` is not assigned; another user's message → `That card could not be found.`; part deleted → `That section could not be found.`; core returns `updatedQuote` → passed back, outcome not stored; target action rejects a chapter id and another project's part. Editor regression: the existing `generateSectionDraftAction` tests pass unchanged.
- [ ] **Step 2: Run, confirm fail. Step 3: Implement. Step 4: Run, confirm pass.**
- [ ] **Step 5: Commit** `feat(research): run a section card through the editor's generation core`.

---

### Task 5: The section card in the chat

**Files:**
- Create: `src/features/research/ui/chat-section-card.tsx`
- Modify: `src/features/research/ui/research-chat.tsx` (render `card.kind === "section"`; only show `WriteHandoffCard` for a turn with no card)
- Modify: `src/features/research/domain/panel-param.ts` (add `panelHrefKeepingChat`)
- Test (create): `test/research-chat-section-card.test.tsx`; extend `test/research-panel-param.test.ts`

**Interfaces:**
- Consumes: Task 2 `LiveSectionCard`, Task 4 actions.
- Produces:
  ```ts
  export function panelHrefKeepingChat(projectId: string, chatSessionId: string | null, tab: PanelTab,
    extra?: Record<string, string>, hash?: string): string; // panelHref plus chat=<id> when given
  ```
  Task 4's `done.href` = `panelHrefKeepingChat(projectId, sessionId, "draft", { section, mode }, "research-draft-section")`.
- States, top to bottom (copy from Global Constraints): `removed` → one line. `choose` → the list; picking posts `setSectionCardTargetAction` then `router.refresh()`. `missing` → the Add button, which uses the existing `addPartAction` (chapter from `live.chapterId`; if null, a chapter select), then `setSectionCardTargetAction` with the new part id. `ready` → title; a quiet `Change part` that reopens the `choose` list (all parts); `Using` with checkboxes for picks (default ticked; `no-text` and `removed` rows unticked and disabled) and the `Already assigned` list; Format select when `formats.length > 0` (preselect `card.format ?? part.format ?? formats[0]`), with the beneficiary chips from the existing format control when it needs them; the three modes as in `WriteHandoffCard` (preselect the part's `assistMode`, falling back to Coach if it's unavailable); cost line; Draft confirm row; `Cancel` (collapses the card to `Cancelled.`, client-only) and the run button.
- Unticking a pick changes the price: the card shows `Price updates when you run` next to the cost and the server's `updatedQuote` flow handles it (no client-side pricing).
- After `done`: show the outcome line and `router.push(done.href)`, so the Draft panel opens on the part with the chat still there. Older cards with an outcome show the outcome and `Open <Part>` only.
- Reading finishes elsewhere (the papers card already calls `router.refresh()`), and the section card re-renders from the new live state. No polling.

- [ ] **Step 1: Write failing tests:** each live state renders its copy; ticking/unticking sends the right `sourceId` fields; Structure disabled with `Waiting for 1 paper to finish reading.` and enabled after the prop changes to `read`; `Save a research question first.` disables all three; Draft shows the confirm row and the run button stays disabled until `Turn on Draft`; run button disabled while pending (no double submit); a `<script>` paper title renders as text; `done` pushes `…?panel=draft&section=<id>&mode=STRUCTURE&chat=<session>#research-draft-section`; a turn with no card still renders `WriteHandoffCard`; `panelHrefKeepingChat` with and without a session.
- [ ] **Step 2: Run, confirm fail. Step 3: Implement. Step 4: Run, confirm pass.**
- [ ] **Step 5: Commit** `feat(research): section card in the project chat`.

---

### Task 6: Ship

- [ ] **Step 1: Full checks** — `npm run typecheck && npm run lint && npm test && npm run build`. Report the test count (2,616 after #192).
- [ ] **Step 2: Code review.** Run superpowers:requesting-code-review against this plan and the spec section; fix or justify each finding in the PR body.
- [ ] **Step 3: Browser check** on the dev server, in a throwaway project you delete afterwards. **Run Coach only, once** (it's the cheapest; state the credits before and after). Don't run Structure or Draft. Check:
  - `make the significance of the study per beneficiary` → card for that part, Per beneficiary preselected, beneficiary chips shown; no model reply.
  - After adding 2 papers from a papers card, a section request lists them under `Using`; one still reading → waiting sentence on Structure/Draft.
  - A part the project lacks → `Add … to …` works and the card continues.
  - IMRaD project, `write my introduction` → the parts list.
  - Coach run: points in the card, Draft panel opens on the part, same chat (`chat=` in the URL), credits dropped by no more than the quote.
  - Delete that part, reload → `Part removed.`
  - `write my whole paper` → today's behaviour.
  - 390px and 1440px; keyboard through the card.
- [ ] **Step 4: Commit and open the PR**

```bash
git add -A -- ':!build'
git commit -m "chore(research): piece 5 checks"
git push -u origin feat/research-section-card
gh pr create --title "Research: section card in chat (5)" --body "<summary, free vs paid, review findings, test count, credits before/after the one Coach run>"
```

---

## Calls made while planning

- **"Ticked papers" means papers added from that card.** Ticks aren't saved anywhere and are lost on reload. The card uses the papers added from the most recent results card (within the last 10 messages), and the student can untick any of them. Same intent, and it survives a reload.
- **No model reply for section requests.** The card replaces it, which saves the student a reply's credits and keeps chat from ever writing section prose.
- **Coach points show in the card.** Coach writes nothing to the part and its output was always chat-style; the Draft panel still opens beside it so the student can write.
- **Draft confirmation happens in the card.** The editor's signed confirmation checks the part's sources before the picked papers are assigned, so it would refuse a part whose only sources are the new papers. The card asks the same question and the run action passes `draftConfirmed` to the shared core. The editor is unchanged.
- **"Remembered mode" is the existing `assistMode` column**, which nothing wrote until now. A card run sets it. The editor's own picker isn't changed in this piece.
- **The price is computed live** for the part's sources plus the read picked papers, so the number shown is the number after assignment. Unticking falls back to the existing "price changed, run again" flow.
