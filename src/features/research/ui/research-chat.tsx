"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { takeComposerHandoff } from "@/src/features/research/ui/composer-handoff";
import type { ResearchChatTurn } from "@/src/features/research/domain/chats";
import { maxResearchChatMessageCharacters } from "@/src/features/research/domain/limits";
import { Badge } from "@/src/ui/badge";
import { Button } from "@/src/ui/button";
import { Spinner } from "@/src/ui/spinner";
import { Textarea } from "@/src/ui/textarea";

// A chat grounded on the project's sources.
//
// The mode label is not decoration. Every other chat surface in this app is
// grounded on one document or on nothing, and a student who cannot tell which
// they are talking to will read a general-knowledge answer as a claim about
// their literature. The badge says how many sources are in context, and the
// provider badge says who answered — the same two facts the study-partner
// thread shows, for the same reason.

const PROVIDER_LABELS: Record<string, string> = {
  GEMINI: "Gemini",
  GROQ: "Groq",
  OPENROUTER: "OpenRouter",
};

export function ResearchChat({
  projectId,
  projectTitle,
  sourceCount,
  launchToken,
  sessionId,
  title,
  initialTurns = [],
}: {
  projectId: string;
  projectTitle: string;
  /** Sources in the pack, so the label can say what "grounded" means here. */
  sourceCount: number;
  launchToken?: string;
  sessionId?: string;
  title?: string;
  initialTurns?: ResearchChatTurn[];
}) {
  const router = useRouter();
  const [turns, setTurns] = useState<ResearchChatTurn[]>(initialTurns);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const sessionRef = useRef<string | null>(sessionId ?? null);
  const mounted = useRef(false);
  const projectPath = "/research/" + encodeURIComponent(projectId);

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  async function send(text = draft) {
    const message = text.trim();

    if (!message || sending || sourceCount === 0) {
      return;
    }

    setDraft("");
    setError(null);
    setSending(true);
    setTurns((current) => [
      ...current,
      { role: "user", text: message },
      { role: "assistant", text: "" },
    ]);

    let accepted = false;
    try {
      const response = await fetch("/api/research/messages", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          projectId,
          message,
          sessionId: sessionRef.current,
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
        setDraft(message);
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
            if (isNew && mounted.current) {
              const url = new URL(window.location.href);
              if (url.pathname === projectPath && !url.searchParams.has("chat")) {
                url.searchParams.set("chat", event.sessionId);
                url.searchParams.delete("ask");
                window.history.replaceState(window.history.state, "", url);
              }
            }
            continue;
          }

          if (event.type === "error") {
            setError(String(event.message));
            continue;
          }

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

            return next;
          });
        }
      }
    } catch {
      setError("The connection dropped. Your message was saved — ask again.");
    } finally {
      if (mounted.current) {
        setSending(false);
        if (accepted && window.location.pathname === projectPath) router.refresh();
      }
    }
  }

  const sendLaunch = useEffectEvent((token: string) => {
    const message = takeComposerHandoff(token, "/research/" + projectId);
    if (message) void send(message);
  });
  useEffect(() => {
    if (!launchToken || !sourceCount) return;
    const timeout = window.setTimeout(() => sendLaunch(launchToken), 0);
    return () => window.clearTimeout(timeout);
  }, [launchToken, sourceCount]);

  return (
    <article className="min-w-0">
      <header className="space-y-1 border-b border-border pb-4">
        <h1 className="wrap-anywhere font-serif text-2xl leading-tight text-foreground">
          {title ?? "New chat"}
        </h1>
        <p className="wrap-anywhere text-sm text-muted">{projectTitle}</p>
      </header>

      <div className="mx-auto mt-6 min-w-0 max-w-3xl space-y-5">
        {turns.length === 0 && sourceCount > 0 ? (
          <p className="text-sm leading-6 text-muted">
            Ask about the saved sources in this project.
          </p>
        ) : null}

        {turns.length > 0 ? (
          <ul aria-label="Conversation" className="space-y-4">
            {turns.map((turn, index) => (
              <li
                key={index}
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
                <p className="mt-1 wrap-anywhere whitespace-pre-wrap text-sm leading-7 text-foreground">
                  {turn.text ||
                    (sending && index === turns.length - 1 ? "Thinking…" : "")}
                </p>
                {turn.provider ? (
                  <p className="mt-2 inline-flex max-w-full wrap-anywhere rounded-xl border border-border/60 bg-surface-strong px-2.5 py-1 text-xs font-medium text-muted">
                    {`Answered by ${PROVIDER_LABELS[turn.provider] ?? turn.provider}${turn.model ? ` (${turn.model})` : ""}`}
                  </p>
                ) : null}
              </li>
            ))}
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
        <div className="space-y-3 rounded-[24px] border border-border bg-surface p-3 focus-within:border-primary/60 sm:p-4">
          <Textarea
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            rows={3}
            maxLength={maxResearchChatMessageCharacters}
            disabled={sourceCount === 0 || sending}
            className="min-h-20! resize-y rounded-xl border-transparent px-2 focus:ring-2"
            aria-label="Ask about your sources"
            placeholder="Which of my sources disagree about tenure?"
            onKeyDown={(event) => {
              if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
                event.preventDefault();
                void send();
              }
            }}
          />
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Badge size="sm" tone="neutral">
              {`Grounded on ${sourceCount} source${sourceCount === 1 ? "" : "s"}`}
            </Badge>
            <Button
              type="button"
              size="sm"
              onClick={() => void send()}
              disabled={sending || sourceCount === 0 || draft.trim().length === 0}
            >
              {sending ? <Spinner className="size-4 animate-spin" /> : null}
              {sending ? "Asking..." : "Ask"}
            </Button>
          </div>
        </div>
      </div>
    </article>
  );
}
