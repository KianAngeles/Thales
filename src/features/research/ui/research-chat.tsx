"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { Fragment, useEffect, useEffectEvent, useId, useRef, useState } from "react";
import { takeComposerHandoffEntry } from "@/src/features/research/ui/composer-handoff";
import { continueResearchReply, researchReplyFailure, trimInterruptedResearchReply } from "@/src/features/research/domain/chat-reply";
import type { ProjectResearchChat, ResearchChatTurn } from "@/src/features/research/domain/chats";
import type { ClaimSourceLabel } from "@/src/features/research/ui/claim-chip";
import { ResearchChatMarkdown } from "@/src/features/research/ui/research-chat-markdown";
import { maxResearchChatMessageCharacters } from "@/src/features/research/domain/limits";
import { detectDraftRequest, WRITE_HANDOFF_INTENT } from "@/src/features/research/domain/write-handoff";
import { ComposerSendButton, composerSurfaceClass, composerTextareaClass, submitComposerOnEnter } from "@/src/features/research/ui/composer-controls";
import { WriteHandoffCard, type WriteHandoffSection } from "@/src/features/research/ui/write-handoff-card";
import { Button } from "@/src/ui/button";

// A chat grounded on the project's sources.
//
// The mode label is not decoration. Every other chat surface in this app is
// grounded on one document or on nothing, and a student who cannot tell which
// they are talking to will read a general-knowledge answer as a claim about
// their literature. The composer says how many sources are in context, and the
// provider badge says who answered — the same two facts the study-partner
// thread shows, for the same reason.

const PROVIDER_LABELS: Record<string, string> = {
  GEMINI: "Gemini",
  GROQ: "Groq",
  OPENROUTER: "OpenRouter",
};

export type ResearchChatProps = {
  projectId: string;
  projectTitle: string;
  /** Sources in the pack, so the label can say what "grounded" means here. */
  sourceCount: number;
  launchToken?: string;
  sessionId?: string;
  title?: string;
  initialTurns?: ResearchChatTurn[];
  sources?: Map<string, ClaimSourceLabel>;
  writeSections?: readonly WriteHandoffSection[];
  onChatCreated?: (chat: ProjectResearchChat) => void;
};

export function ResearchChat({
  projectId, projectTitle, sourceCount, launchToken, sessionId, title, initialTurns = [], sources, writeSections = [], onChatCreated,
}: ResearchChatProps) {
  const router = useRouter();
  const [turns, setTurns] = useState<ResearchChatTurn[]>(initialTurns);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const composerId = useId();
  const length = draft.trim().length;
  const overLimit = length > maxResearchChatMessageCharacters;
  const showCounter = length >= maxResearchChatMessageCharacters - 200;
  const sessionRef = useRef<string | null>(sessionId ?? null);
  const [createdSessionId, setCreatedSessionId] = useState<string>();
  const mounted = useRef(false);
  const projectPath = "/research/" + encodeURIComponent(projectId);

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  async function send(text = draft, intent?: typeof WRITE_HANDOFF_INTENT, continuing = false) {
    const message = text.trim();

    if (!message || message.length > maxResearchChatMessageCharacters || sending ||
      (sourceCount === 0 && intent !== WRITE_HANDOFF_INTENT)) {
      return;
    }

    if (!continuing) setDraft("");
    setError(null);
    setSending(true);
    setTurns((current) => [
      ...current,
      { role: "user", text: message },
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
        body: JSON.stringify({
          projectId,
          message,
          sessionId: sessionRef.current,
          intent,
        }),
      });

      // A 429 arrives as a status with a body, because the route meters
      // before it opens the stream. Reading it as JSON is only possible
      // because of that ordering.
      if (!response.ok || !response.body) {
        const payload = await response.json().catch(() => null);

        setError(
          payload?.message ??
            "The reply could not be started. Try again in a moment.",
        );
        setTurns((current) => current.slice(0, -2));
        if (!continuing) setDraft(message);
        return;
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
            const sourceIds = Array.isArray(event.sourceIds)
              ? event.sourceIds.filter((id): id is string => typeof id === "string")
              : undefined;
            setTurns((current) => current.map((turn, index) =>
              index === current.length - 1 && turn.role === "assistant" ? { ...turn, sourceIds } : turn));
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

          if (event.type === "error") {
            setError(String(event.message));
          }
          if (event.type === "saved") {
            terminal = true;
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
              next[next.length - 1] = {
                ...last,
                provider: String(event.provider),
                model: String(event.model),
              };
            }

            if (event.type === "chunk") {
              next[next.length - 1] = {
                ...last,
                text: last.text + String(event.text),
              };
            }

            if (event.type === "interrupted" && typeof event.text === "string") {
              next[next.length - 1] = { ...last, text: event.text, interrupted: true };
            }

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
    <article className="min-w-0">
      <header className="space-y-1 border-b border-border pb-4">
        <h1 className="wrap-anywhere font-serif text-2xl leading-tight text-foreground">
          {title ?? "New chat"}
        </h1>
        <p className="wrap-anywhere text-sm text-muted">{projectTitle}</p>
      </header>

      <div className="mx-auto mt-6 min-w-0 max-w-3xl space-y-5">
        {turns.length > 0 ? (
          <ul aria-label="Conversation" className="space-y-4">
            {turns.map((turn, index) => {
              // Use the saved student turn so the assistant cannot create or
              // suppress a handoff and reloading the thread derives it again.
              const previous = turns[index - 1];
              const draftingTurn = turn.role === "assistant" && previous?.role === "user"
                ? previous
                : turn.role === "user" && turns[index + 1]?.role !== "assistant" ? turn : undefined;
              const request = draftingTurn ? detectDraftRequest(draftingTurn.text, writeSections) : null;
              const showHandoff = request && request.kind !== "none" &&
                (turn.role === "user" || turn.text || !sending || index !== turns.length - 1);
              const handoff = showHandoff
                ? <WriteHandoffCard projectId={projectId} request={request} sections={writeSections} />
                : null;
              return (
                <Fragment key={index}>
                  <li
                    className={[
                      "min-w-0",
                      turn.role === "user"
                        ? "ml-auto w-fit max-w-[90%] rounded-2xl bg-surface-strong px-4 py-3"
                        : "pr-2",
                    ].join(" ")}
                  >
                    <p className="text-xs font-semibold uppercase tracking-[0.14em] text-muted">
                      {turn.role === "user" ? "You" : "Thales"}
                    </p>
                    {turn.role === "user" ? (
                      <p className="mt-1 wrap-anywhere whitespace-pre-wrap text-sm leading-7 text-foreground">{turn.text}</p>
                    ) : (
                      <div className="mt-1 wrap-anywhere text-sm leading-7 text-foreground">
                        {turn.text ? <ResearchChatMarkdown text={turn.text} answerId={(sessionId ?? createdSessionId ?? composerId) + ":" + index}
                          sourceIds={turn.sourceIds} sources={sources} />
                          : sending && index === turns.length - 1 ? "Thinking…" : null}
                      </div>
                    )}
                    {turn.provider ? (
                      <p className="mt-2 inline-flex max-w-full wrap-anywhere rounded-xl border border-border/60 bg-surface-strong px-2.5 py-1 text-xs font-medium text-muted">
                        {`Answered by ${PROVIDER_LABELS[turn.provider] ?? turn.provider}${turn.model ? ` (${turn.model})` : ""}`}
                      </p>
                    ) : null}
                    {turn.interrupted && (
                      <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted">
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
          <p className="rounded-2xl border border-error/15 bg-error/10 px-4 py-3 text-sm leading-6 text-error">
            {error}
          </p>
        ) : null}

        {sourceCount === 0 ? (
          <p className="text-sm text-muted">
            <Link href={projectPath + "?tab=sources"} className="font-medium text-primary underline underline-offset-4">
              Generate a source card
            </Link>{" "}before asking about this project.
          </p>
        ) : null}
        <div className="space-y-2">
          <form className={composerSurfaceClass} onSubmit={(event) => { event.preventDefault(); void send(); }}>
            <textarea value={draft} onChange={(event) => setDraft(event.target.value)} rows={2}
              disabled={sourceCount === 0 || sending}
              className={composerTextareaClass} aria-label="Ask about your sources"
              aria-describedby={composerId + "-hint" + (showCounter ? " " + composerId + "-count" : "")}
              aria-invalid={overLimit || undefined}
              placeholder="Ask about this project’s sources…"
              onKeyDown={submitComposerOnEnter} />
            <div className="mt-2 flex items-center justify-end gap-2">
              {showCounter && (
                <span id={composerId + "-count"} className={"text-xs tabular-nums " + (overLimit ? "text-error" : "text-muted")}>
                  {length.toLocaleString()} / {maxResearchChatMessageCharacters.toLocaleString()}
                </span>
              )}
              <ComposerSendButton label="Send (Ask)" pending={sending}
                disabled={sending || sourceCount === 0 || !length || overLimit} />
            </div>
          </form>
          <p id={composerId + "-hint"} className="px-2 text-sm text-muted">
            {`Grounded on ${sourceCount} source${sourceCount === 1 ? "" : "s"}`}
          </p>
        </div>
      </div>
    </article>
  );
}
