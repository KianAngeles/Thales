"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { Fragment, useEffect, useEffectEvent, useId, useRef, useState, type CSSProperties } from "react";
import { takeComposerHandoffEntry } from "@/src/features/research/ui/composer-handoff";
import { pagesInText, removeUncheckedPages } from "@/src/lib/ai/unchecked-pages";
import { continueResearchReply, researchReplyFailure, trimInterruptedResearchReply } from "@/src/features/research/domain/chat-reply";
import type { ProjectResearchChat, ResearchChatTurn, ResearchChatTurnCard } from "@/src/features/research/domain/chats";
import type { ClaimSourceLabel } from "@/src/features/research/ui/claim-chip";
import type { FindingLocation } from "@/src/features/research/domain/finding-location";
import { ResearchChatMarkdown } from "@/src/features/research/ui/research-chat-markdown";
import { maxResearchChatMessageCharacters } from "@/src/features/research/domain/limits";
import { detectDraftRequest, WRITE_HANDOFF_INTENT } from "@/src/features/research/domain/write-handoff";
import { ComposerSendButton, composerControlClass, composerSurfaceClass, composerTextareaClass, submitComposerOnEnter } from "@/src/features/research/ui/composer-controls";
import { WriteHandoffCard, type WriteHandoffSection } from "@/src/features/research/ui/write-handoff-card";
import { ChatPapersCard } from "@/src/features/research/ui/chat-papers-card";
import { ChatSectionCard } from "@/src/features/research/ui/chat-section-card";
import { ChatNoSourcesCard } from "@/src/features/research/ui/chat-no-sources-card";
import { PAPER_SEARCH_INTENT } from "@/src/features/research/domain/paper-search-intent";
import { useKeepChatPlace } from "@/src/features/research/ui/use-keep-chat-place";
import { ChatMessagePriceLine } from "@/src/features/usage/ui/chat-message-price-line";
import { Button } from "@/src/ui/button";
import { useResearchContextPanel } from "@/src/features/research/ui/project-context-panel";
import { ASK_AGAIN_INTENT, ASK_ALL_INTENT } from "@/src/features/research/domain/reply-flags";
import { ReplyFlag } from "@/src/features/research/ui/reply-flag";
import { AnsweredFromLine } from "@/src/features/research/ui/answered-from-line";
import type { AskAgainRequest } from "@/src/features/research/ui/ask-quote";
import { ReplyProviderLabel } from "@/src/features/study-partner/ui/reply-provider-badge";

// A chat grounded on the project's sources.
//
// The mode label is not decoration. Every other chat surface in this app is
// grounded on one document or on nothing, and a student who cannot tell which
// they are talking to will read a general-knowledge answer as a claim about
// their literature. The composer says how many sources are in context, and the
// provider badge says who answered — the same two facts the study-partner
// thread shows, for the same reason.

export type ResearchChatProps = {
  projectId: string;
  /** Shown by the workspace's top bar, not by the chat itself. */
  projectTitle: string;
  /** Sources in the pack, so the label can say what "grounded" means here. */
  sourceCount: number;
  /** Every source in the project, readable or not. Defaults to sourceCount. */
  totalSourceCount?: number;
  /** Readable papers a chat question can use, for "answered from N of M"; a saved reply brings a fresher one. */
  availableCount?: number;
  /** The most the next message can cost, when the page worked it out. */
  messagePrice?: number | null;
  launchToken?: string;
  sessionId?: string;
  /** Shown by the workspace's top bar, not by the chat itself. */
  title?: string;
  initialTurns?: ResearchChatTurn[];
  sources?: Map<string, ClaimSourceLabel>;
  /** Verified locations by source, then finding id; computed on the server. */
  findingLocations?: Record<string, Record<string, FindingLocation>>;
  writeSections?: readonly WriteHandoffSection[];
  /** The student's stored time zone, for dates on cards. */
  timeZone?: string | null;
  onChatCreated?: (chat: ProjectResearchChat) => void;
};

const NO_TURNS: ResearchChatTurn[] = [];

function readSourceIds(value: unknown): string[] | undefined {
  return Array.isArray(value) ? value.filter((id): id is string => typeof id === "string") : undefined;
}

/** The session event's finding numbers, keeping only well-formed entries. */
function readFindingIdsBySource(value: unknown): Record<string, string[]> | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  return Object.fromEntries(Object.entries(value)
    .filter((entry): entry is [string, unknown[]] => Array.isArray(entry[1]))
    .map(([sourceId, ids]) => [sourceId, ids.map((id) => (typeof id === "string" ? id : ""))]));
}

export function ResearchChat({
  projectId, sourceCount, totalSourceCount = sourceCount, availableCount: initialAvailable, messagePrice = null, launchToken, sessionId, initialTurns = NO_TURNS, sources, findingLocations, writeSections = [], timeZone, onChatCreated,
}: ResearchChatProps) {
  const router = useRouter();
  const [turns, setTurns] = useState<ResearchChatTurn[]>(initialTurns);
  // A refresh brings each card's live view again (a paper finished reading, a
  // part was picked): take the new cards, keep the turns this visit added.
  const [seenTurns, setSeenTurns] = useState(initialTurns);
  if (seenTurns !== initialTurns) {
    setSeenTurns(initialTurns);
    const fresh = new Map(initialTurns.flatMap((turn) => (turn.messageId && turn.card ? [[turn.messageId, turn.card] as const] : [])));
    if (fresh.size > 0) {
      setTurns((current) => current.map((turn) => {
        const card = turn.messageId ? fresh.get(turn.messageId) : undefined;
        return card ? { ...turn, card } : turn;
      }));
    }
  }
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [availableCount, setAvailableCount] = useState(initialAvailable);
  const [findPapers, setFindPapers] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const composerId = useId();
  const length = draft.trim().length;
  const overLimit = length > maxResearchChatMessageCharacters;
  const showCounter = length >= maxResearchChatMessageCharacters - 200;
  const sessionRef = useRef<string | null>(sessionId ?? null);
  const [createdSessionId, setCreatedSessionId] = useState<string>();
  const mounted = useRef(false);
  const composerRef = useRef<HTMLDivElement>(null);
  const [composerHeight, setComposerHeight] = useState(0);
  const projectPath = "/research/" + encodeURIComponent(projectId);
  const panel = useResearchContextPanel();
  const keepPlace = useKeepChatPlace();
  const cardParts = writeSections.map(({ id, title, partTitle, chapterTitle }) =>
    ({ id, title: partTitle ?? title, chapterTitle: chapterTitle ?? "" }));
  const sourcesHref = panel ? panel.tabHref("sources") : projectPath + "?panel=sources";

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  // The composer is sticky at the bottom of the same scroll area as the turns.
  // Cards with their own sticky footer need its height to stop above it.
  useEffect(() => {
    const element = composerRef.current;
    if (!element) return;
    const measure = () => setComposerHeight(Math.round(element.getBoundingClientRect().height));
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  async function send(
    text = draft, intent?: typeof WRITE_HANDOFF_INTENT | typeof PAPER_SEARCH_INTENT, continuing = false, askAgain?: AskAgainRequest,
  ): Promise<{ quote?: number } | undefined> {
    const message = text.trim();

    if (!message || message.length > maxResearchChatMessageCharacters || sending) {
      return;
    }

    if (!continuing) setDraft("");
    if (intent === PAPER_SEARCH_INTENT) setFindPapers(false);
    setError(null);
    setSending(true);
    setTurns((current) => [
      ...current,
      { role: "user", text: message, ...(askAgain ? { askedAgain: true } : {}) },
      { role: "assistant", text: "" },
    ]);

    let accepted = false;
    let terminal = false;
    function handleDroppedStream() {
      if (terminal) return;
      setTurns((current) => {
        const last = current.at(-1);
        if (last?.role !== "assistant") return current;
        return [...current.slice(0, -1), { ...last, text: trimInterruptedResearchReply(last.text) }];
      });
      setError(accepted ? researchReplyFailure : "The connection dropped before this chat could confirm your message.");
    }
    try {
      const response = await fetch("/api/research/messages", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(askAgain
          ? { projectId, sessionId: sessionRef.current, intent: askAgain.mode === "all" ? ASK_ALL_INTENT : ASK_AGAIN_INTENT, messageId: askAgain.messageId, quotedCredits: askAgain.quotedCredits }
          : { projectId, message, sessionId: sessionRef.current, intent }),
      });

      // A 429 arrives as a status with a body, because the route meters
      // before it opens the stream. Reading it as JSON is only possible
      // because of that ordering.
      if (!response.ok || !response.body) {
        const payload = await response.json().catch(() => null);

        // The price rose since the quote: nothing ran, so show the new one.
        if (askAgain && response.status === 409 && typeof payload?.quote === "number") {
          setTurns((current) => current.slice(0, -2));
          return { quote: payload.quote };
        }
        setError(
          payload?.message ??
            "The reply could not be started. Try again in a moment.",
        );
        setTurns((current) => current.slice(0, -2));
        if (!continuing) setDraft(message);
        if (intent === PAPER_SEARCH_INTENT) setFindPapers(true);
        return undefined;
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";

      for (;;) {
        const { done, value } = await reader.read();

        if (done) {
          break;
        }

        buffer += decoder.decode(value, { stream: true });

        const lines = buffer.split("\n");
        buffer = lines.pop() ?? "";

        for (const line of lines) {
          if (!line.trim()) {
            continue;
          }

          let event: Record<string, unknown>;

          try {
            event = JSON.parse(line);
          } catch {
            continue;
          }

          if (event.type === "session" && typeof event.sessionId === "string") {
            const isNew = !sessionRef.current;
            sessionRef.current = event.sessionId;
            accepted = true;
            const sourceIds = readSourceIds(event.sourceIds);
            const findingIdsBySource = readFindingIdsBySource(event.findingIdsBySource);
            setTurns((current) => current.map((turn, index) =>
              index === current.length - 1 && turn.role === "assistant" ? { ...turn, sourceIds, findingIdsBySource } : turn));
            if (isNew && mounted.current) {
              setCreatedSessionId(event.sessionId);
              const url = new URL(window.location.href);
              if (url.pathname === projectPath && !url.searchParams.has("chat")) {
                url.searchParams.set("chat", event.sessionId);
                url.searchParams.delete("ask");
                window.history.replaceState(null, "", url);
                if (typeof event.title === "string" && typeof event.updatedAt === "string") {
                  onChatCreated?.({
                    id: event.sessionId, title: event.title, updatedAt: new Date(event.updatedAt),
                    messageCount: typeof event.messageCount === "number" ? event.messageCount : 1,
                  });
                }
              }
            }
            continue;
          }

          if (event.type === "card" && event.card && typeof event.card === "object") {
            const card = event.card as ResearchChatTurnCard;
            const messageId = typeof event.messageId === "string" ? event.messageId : undefined;
            setTurns((current) => current.map((turn, i) =>
              i === current.length - 1 && turn.role === "assistant" ? { ...turn, card, messageId } : turn));
            continue;
          }

          if (event.type === "error") {
            setError(String(event.message));
          }
          if (event.type === "saved") {
            terminal = true;
            // The stored text has [S2.3] rewritten to stable references.
            // The id and ask-again flag let this reply be flagged without a reload.
            const stored = typeof event.text === "string" ? event.text : undefined;
            const savedId = typeof event.messageId === "string" ? event.messageId : undefined;
            const canAskAgain = event.canAskAgain === true;
            const given = typeof event.givenCount === "number" ? event.givenCount : undefined;
            if (typeof event.availableCount === "number") setAvailableCount(event.availableCount);
            setTurns((current) => current.map((turn, i) =>
              i === current.length - 1 && turn.role === "assistant"
                ? { ...turn, ...(stored !== undefined ? { text: stored } : {}), ...(savedId ? { messageId: savedId, canAskAgain, givenCount: given } : {}) }
                : turn));
            continue;
          }
          if (event.type === "interrupted" || event.type === "error") terminal = true;

          setTurns((current) => {
            const next = [...current];
            const last = next[next.length - 1];

            if (!last || last.role !== "assistant") {
              return current;
            }

            if (event.type === "meta") {
              // Only there when fewer papers were sent than the session event said.
              const sourceIds = readSourceIds(event.sourceIds);
              next[next.length - 1] = {
                ...last,
                provider: String(event.provider),
                model: String(event.model),
                ...(sourceIds ? { sourceIds, findingIdsBySource: readFindingIdsBySource(event.findingIdsBySource) } : {}),
              };
            }

            if (event.type === "chunk") {
              next[next.length - 1] = {
                ...last,
                text: last.text + String(event.text),
              };
            }

            if (event.type === "interrupted" && typeof event.text === "string") {
              next[next.length - 1] = {
                ...last, text: event.text, interrupted: true,
                ...(typeof event.messageId === "string" ? { messageId: event.messageId, canAskAgain: event.canAskAgain === true, givenCount: typeof event.givenCount === "number" ? event.givenCount : undefined } : {}),
              };
            }

            if (event.type === "interrupted" && typeof event.availableCount === "number") setAvailableCount(event.availableCount);

            if (event.type === "error" && event.clearReply === true) {
              next[next.length - 1] = { ...last, text: "" };
            }

            return next;
          });
        }
      }
      handleDroppedStream();
    } catch {
      handleDroppedStream();
    } finally {
      if (mounted.current) {
        setSending(false);
        if (accepted && window.location.pathname === projectPath) router.refresh();
      }
    }
    return undefined;
  }

  const sendLaunch = useEffectEvent((token: string) => {
    const entry = takeComposerHandoffEntry(token, "/research/" + projectId);
    if (entry) void send(entry.text, entry.intent);
  });
  useEffect(() => {
    if (!launchToken) return;
    const timeout = window.setTimeout(() => sendLaunch(launchToken), 0);
    return () => window.clearTimeout(timeout);
  }, [launchToken]);

  return (
    <article aria-label="Project chat" className="mx-auto flex min-h-[calc(100dvh-52px)] w-full min-w-0 max-w-[620px] flex-col">
      <div className="min-w-0 flex-1 space-y-5 pt-6"
        style={{ "--chat-composer-height": composerHeight + "px" } as CSSProperties}>
        {turns.length > 0 ? (
          <ul {...keepPlace} aria-label="Conversation" className="flex flex-col gap-5">
            {turns.map((turn, index) => {
              // Use the saved student turn so the assistant cannot create or
              // suppress a handoff and reloading the thread derives it again.
              const previous = turns[index - 1];
              // The question this reply answers, past any "Continue".
              const asked = turn.role === "assistant"
                ? turns.slice(0, index).findLast((earlier) => earlier.role === "user" && earlier.text !== continueResearchReply)?.text ?? ""
                : "";
              const draftingTurn = turn.role === "assistant" && previous?.role === "user"
                ? previous
                : turn.role === "user" && turns[index + 1]?.role !== "assistant" ? turn : undefined;
              const request = draftingTurn ? detectDraftRequest(draftingTurn.text, writeSections) : null;
              // Only a section card answers for itself; other cards and old chats keep the handoff.
              const showHandoff = request && request.kind !== "none" && turn.card?.kind !== "section" &&
                (turn.role === "user" || turn.text || !sending || index !== turns.length - 1);
              const handoff = showHandoff
                ? <WriteHandoffCard projectId={projectId} sessionId={sessionId ?? createdSessionId ?? null} request={request} sections={writeSections} />
                : null;
              return (
                <Fragment key={index}>
                  <li
                    aria-label={turn.role === "user" ? "You" : "Thales"}
                    className={turn.role === "user"
                      ? "ml-auto w-fit min-w-0 max-w-[85%] rounded-card border border-border-strong bg-surface-2 px-3.5 py-2.5 sm:max-w-[80%]"
                      : "min-w-0"}
                  >
                    {turn.role === "user" ? (
                      <>
                        {turn.askedAgain ? <p className="mb-1 text-meta text-faint">Asked again</p> : null}
                        <p className="wrap-anywhere whitespace-pre-wrap text-reading text-foreground">{turn.text}</p>
                      </>
                    ) : (
                      <div className="wrap-anywhere text-reading leading-[1.7] text-body">
                        {turn.card?.kind === "papers" ? (
                          <ChatPapersCard card={turn.card} projectId={projectId} timeZone={timeZone}
                            sessionId={sessionId ?? createdSessionId ?? sessionRef.current ?? ""} messageId={turn.messageId ?? ""} />
                        ) : turn.card?.kind === "section" ? (
                          <ChatSectionCard card={turn.card} projectId={projectId} parts={cardParts} sources={sources}
                            sessionId={sessionId ?? createdSessionId ?? sessionRef.current ?? ""} messageId={turn.messageId ?? ""} />
                        ) : turn.card?.kind === "no-sources" ? (
                          <ChatNoSourcesCard card={turn.card} disabled={sending} sourcesHref={sourcesHref} timeZone={timeZone}
                            projectId={projectId} sessionId={sessionId ?? createdSessionId ?? sessionRef.current ?? ""} messageId={turn.messageId ?? ""}
                            onSearch={(query) => { void send(query, PAPER_SEARCH_INTENT); }} />
                        ) : turn.text ? <ResearchChatMarkdown
                          text={removeUncheckedPages(turn.text, pagesInText(asked), { streaming: sending && index === turns.length - 1 })} answerId={(sessionId ?? createdSessionId ?? composerId) + ":" + index}
                          sourceIds={turn.sourceIds} sources={sources}
                          projectId={projectId} chatSessionId={sessionId ?? createdSessionId ?? sessionRef.current}
                          findingLocations={findingLocations} findingIdsBySource={turn.findingIdsBySource} />
                          : sending && index === turns.length - 1 ? <span className="text-faint">Thinking…</span> : null}
                      </div>
                    )}
                    {turn.provider ? (
                      <p className="mt-2 flex min-w-0">
                        {/* The project chat has no backup wording to give: it
                            names whoever answered, never a preference. */}
                        <ReplyProviderLabel provider={turn.provider} model={turn.model}
                          preferredProvider={turn.provider} suffix="cites saved sources only" />
                      </p>
                    ) : null}
                    {turn.role === "assistant" && turn.messageId && turn.provider && !turn.card && !(sending && index === turns.length - 1) ? (
                      <>
                      {turn.canAskAgain && !turn.interrupted && turn.givenCount !== undefined && availableCount !== undefined && turn.givenCount < availableCount ? (
                        <AnsweredFromLine key={turn.messageId + ":all"} projectId={projectId} messageId={turn.messageId}
                          sessionId={sessionId ?? createdSessionId ?? sessionRef.current ?? ""}
                          givenCount={turn.givenCount} availableCount={availableCount} busy={sending}
                          onAskAll={(request) => send(request.question, undefined, true, request)} />
                      ) : null}
                      <ReplyFlag key={turn.messageId} projectId={projectId} messageId={turn.messageId}
                        sessionId={sessionId ?? createdSessionId ?? sessionRef.current ?? ""}
                        flag={turn.flag} canAskAgain={turn.canAskAgain} busy={sending}
                        onFlagChange={(flag) => setTurns((current) => current.map((t) =>
                          t.messageId === turn.messageId ? { ...t, flag } : t))}
                        onAskAgain={(request) => send(request.question, undefined, true, request)} />
                      </>
                    ) : null}
                    {turn.interrupted && (
                      <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-ui text-muted">
                        <p role="status">This reply stopped early.</p>
                        {index === turns.length - 1 && sourceCount > 0 && (
                          <Button type="button" variant="secondary" size="sm" className="min-h-11"
                            disabled={sending} onClick={() => { void send(continueResearchReply, undefined, true); }}>
                            Continue
                          </Button>
                        )}
                      </div>
                    )}
                    {turn.role === "assistant" ? handoff : null}
                  </li>
                  {turn.role === "user" && handoff ? <li>{handoff}</li> : null}
                </Fragment>
              );
            })}
          </ul>
        ) : null}

        {error ? (
          <p role="alert" className="rounded-panel border border-warning/45 px-3.5 py-2.5 text-ui text-warning">
            {error}
          </p>
        ) : null}

      </div>
      {turns.length === 0 && !launchToken ? (
        <p className="text-ui text-muted">Start by asking a question, or say “find papers on …”.</p>
      ) : null}
      <div ref={composerRef} className="sticky bottom-0 bg-background pb-2 pt-3.5">
        <form className={composerSurfaceClass} onSubmit={(event) => { event.preventDefault(); void send(draft, findPapers ? PAPER_SEARCH_INTENT : undefined); }}>
          <textarea value={draft} onChange={(event) => setDraft(event.target.value)} rows={2}
            disabled={sending}
            className={composerTextareaClass} aria-label="Ask about your sources"
            aria-describedby={composerId + "-hint" + (messagePrice ? " " + composerId + "-price" : "") + (showCounter ? " " + composerId + "-count" : "")}
            aria-invalid={overLimit || undefined}
            placeholder="Ask about this project’s sources, or say “find papers on …”"
            onKeyDown={submitComposerOnEnter} />
          <div className="flex min-w-0 items-center gap-1.5">
            <Link href={panel ? panel.tabHref("sources", { upload: "1" }, "source-upload") : projectPath + "?panel=sources&upload=1#source-upload"} aria-label="Add a PDF or DOI" title="Add a PDF or DOI"
              className={composerControlClass + " w-[30px] shrink-0 justify-center px-0 text-muted"}>
              <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" className="size-3.5">
                <path d="M12 5v14M5 12h14" />
              </svg>
            </Link>
            <button type="button" aria-pressed={findPapers} onClick={() => setFindPapers((on) => !on)}
              className={composerControlClass + " shrink-0" + (findPapers ? " border-foreground bg-surface-2" : "")}>
              Find papers
            </button>
            <span id={composerId + "-hint"} className="min-w-0 truncate text-meta text-faint">
              {sourceCount === 0
                ? totalSourceCount === 0
                  ? "No sources yet. Say “find papers on …” to start."
                  : "None of your sources is read yet. Read them in Sources, or say “find papers on …”."
                : `Grounded on ${sourceCount} source${sourceCount === 1 ? "" : "s"}`}
            </span>
            <span className="ml-auto flex shrink-0 items-center gap-2">
              {showCounter && (
                <span id={composerId + "-count"} className={"font-mono text-label tabular-nums " + (overLimit ? "text-warning" : "text-faint")}>
                  {length.toLocaleString()} / {maxResearchChatMessageCharacters.toLocaleString()}
                </span>
              )}
              <ComposerSendButton label="Send (Ask)" pending={sending}
                disabled={sending || !length || overLimit} />
            </span>
          </div>
        </form>
        <ChatMessagePriceLine id={composerId + "-price"} credits={messagePrice} className="mt-1.5" />
      </div>
    </article>
  );
}
