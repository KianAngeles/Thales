"use client";

import { usePathname } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import type { SVGProps } from "react";
import { AskAboutSelection } from "@/app/_components/chat-widget/ask-about-selection";
import { useRegisterAskWidgetHandler } from "@/app/_components/chat-widget/ask-widget-context";
import { Mascot } from "@/app/_components/chat-widget/mascot";
import { ReplyProviderBadge } from "@/app/_components/study-partner/reply-provider-badge";
import { StudyPartnerMarkdown } from "@/app/_components/study-partner/study-partner-message-thread";
import { streamStudyPartnerMessage } from "@/app/_lib/study-partner-stream";

const MAX_QUOTED_SELECTION_CHARS = 500;

function buildSelectionPrompt(selectedText: string) {
  const trimmed = selectedText.trim().replace(/\s+/g, " ");
  const quoted =
    trimmed.length > MAX_QUOTED_SELECTION_CHARS
      ? `${trimmed.slice(0, MAX_QUOTED_SELECTION_CHARS)}…`
      : trimmed;

  return `About this part of the document:\n"${quoted}"\n\n`;
}

function buildReplySelectionPrompt(selectedText: string) {
  const trimmed = selectedText.trim().replace(/\s+/g, " ");
  const quoted =
    trimmed.length > MAX_QUOTED_SELECTION_CHARS
      ? `${trimmed.slice(0, MAX_QUOTED_SELECTION_CHARS)}…`
      : trimmed;

  return `About this part of the reply:\n"${quoted}"\n\n`;
}

// Smaller than StudyPartnerComposer's 200px cap (study-partner-composer.tsx)
// — the whole floating widget is only ~520px tall, so that cap would eat
// most of the message thread. Matches the max-h-28 already on the textarea.
const WIDGET_TEXTAREA_MAX_HEIGHT = 112;

function resizeWidgetTextarea(textarea: HTMLTextAreaElement) {
  textarea.style.height = "0px";
  const nextHeight = Math.min(textarea.scrollHeight, WIDGET_TEXTAREA_MAX_HEIGHT);
  textarea.style.height = `${nextHeight}px`;
  textarea.style.overflowY =
    textarea.scrollHeight > WIDGET_TEXTAREA_MAX_HEIGHT ? "auto" : "hidden";
}

type WidgetMessage = {
  id: string;
  role: "USER" | "ASSISTANT";
  content: string;
  model?: string | null;
  provider?: string | null;
  degradedGrounding?: boolean;
};

type WidgetThreadResponse = {
  sessionId: string | null;
  documentId: string | null;
  documentTitle: string | null;
  messages: WidgetMessage[];
};

function CloseIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" {...props}>
      <path d="m6 6 12 12M18 6 6 18" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
    </svg>
  );
}

function ExpandIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" {...props}>
      <path
        d="M14 4h6v6M10 20H4v-6M20 4l-7 7M4 20l7-7"
        stroke="currentColor"
        strokeWidth="1.7"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function CollapseIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" {...props}>
      <path
        d="M20 10h-6V4M4 14h6v6M13 11l7-7M11 13l-7 7"
        stroke="currentColor"
        strokeWidth="1.7"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function SendIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" {...props}>
      <path d="M5 12h13M12 5l7 7-7 7" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

// The helper is hidden on the full chat page, where it would just be a
// second, smaller copy of what is already on screen.
const hiddenOnPaths = ["/study-partner"];

function getDocumentIdFromPath(pathname: string) {
  return /^\/documents\/([^/]+)$/.exec(pathname)?.[1] ?? null;
}

export function ChatWidget() {
  const pathname = usePathname();
  const documentId = getDocumentIdFromPath(pathname);

  const [open, setOpen] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [messages, setMessages] = useState<WidgetMessage[]>([]);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [documentTitle, setDocumentTitle] = useState<string | null>(null);
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loadingThread, setLoadingThread] = useState(false);

  const scrollRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const sentSinceOpenRef = useRef(false);

  // Bumped whenever a reply-selection prefill happens while the widget is
  // already open, so the open/expanded effect below (which only reruns on
  // those two deps) doesn't miss it.
  const [selectionPromptTick, setSelectionPromptTick] = useState(0);

  // Threads are per document, so moving between pages swaps the
  // conversation. Anything older than a day is already gone server-side.
  useEffect(() => {
    if (!open) {
      return;
    }

    const controller = new AbortController();
    // Results from a superseded request must not land: switching pages
    // quickly would otherwise show one document's thread under another's,
    // or clear the loading state while the current request is still going.
    let cancelled = false;
    sentSinceOpenRef.current = false;

    setLoadingThread(true);
    setError(null);

    void (async () => {
      try {
        const response = await fetch(
          documentId
            ? `/api/study-partner/widget?documentId=${encodeURIComponent(documentId)}`
            : "/api/study-partner/widget",
          { signal: controller.signal },
        );
        const payload = (
          response.ok ? await response.json() : null
        ) as WidgetThreadResponse | null;

        // A message sent while this load was still in flight (the prefilled
        // "ask about this selection" flow makes that easy: open, then send
        // within a second) is authoritative. Applying a load that started
        // before the send would silently wipe the just-sent exchange back
        // to whatever the thread looked like before it existed.
        if (cancelled || sentSinceOpenRef.current) {
          return;
        }

        setMessages(payload?.messages ?? []);
        setSessionId(payload?.sessionId ?? null);
        setDocumentTitle(payload?.documentTitle ?? null);
      } catch {
        // An aborted or failed load just leaves an empty thread.
      } finally {
        if (!cancelled) {
          setLoadingThread(false);
        }
      }
    })();

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [open, documentId]);

  useEffect(() => {
    const textarea = inputRef.current;

    if (open && textarea) {
      textarea.focus();
      // A prefilled selection quote should hand off to the user's cursor at
      // the end, not select-all or land at position 0.
      const end = textarea.value.length;
      textarea.setSelectionRange(end, end);
      // A multi-line prefilled quote should open already expanded, not wait
      // for the user's first keystroke — resizing only fires on input
      // events, and setting `input` via state doesn't count as one.
      resizeWidgetTextarea(textarea);
    }
    // selectionPromptTick: a reply-selection prefill (see askAboutReply
    // below) needs this same focus/caret/resize handling even when the
    // widget is already open, so open/expanded alone isn't enough here.
  }, [open, expanded, selectionPromptTick]);

  const openWithSelection = useCallback((selectedText: string) => {
    setOpen(true);
    setInput(buildSelectionPrompt(selectedText));
  }, []);

  useRegisterAskWidgetHandler(openWithSelection);

  const askAboutReply = useCallback((selectedText: string) => {
    setInput(buildReplySelectionPrompt(selectedText));
    setSelectionPromptTick((tick) => tick + 1);
  }, []);

  useEffect(() => {
    const container = scrollRef.current;

    if (container) {
      container.scrollTop = container.scrollHeight;
    }
  }, [messages, loadingThread]);

  useEffect(() => {
    if (!open) {
      return;
    }

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        if (expanded) {
          setExpanded(false);
        } else {
          setOpen(false);
        }
      }
    }

    document.addEventListener("keydown", handleKeyDown);

    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [open, expanded]);

  const send = useCallback(async () => {
    const trimmed = input.trim();

    if (!trimmed || sending) {
      return;
    }

    sentSinceOpenRef.current = true;

    const userId = `local-user-${Date.now()}`;
    const assistantId = `local-assistant-${Date.now()}`;

    setInput("");
    // Clearing `input` alone leaves the textarea's own inline height style
    // in place (it was set imperatively, not via a React prop) — reset it
    // by hand so a grown box shrinks back down for the next message.
    if (inputRef.current) {
      inputRef.current.style.height = "";
      inputRef.current.style.overflowY = "";
    }
    setError(null);
    setSending(true);
    setMessages((previous) => [
      ...previous,
      { id: userId, role: "USER", content: trimmed },
      { id: assistantId, role: "ASSISTANT", content: "" },
    ]);

    try {
      for await (const event of streamStudyPartnerMessage({
        message: trimmed,
        sessionId: sessionId ?? "",
        documentId: documentId ?? "",
        surface: "WIDGET",
      })) {
        if (event.type === "chunk") {
          setMessages((previous) =>
            previous.map((existing) =>
              existing.id === assistantId
                ? { ...existing, content: existing.content + event.text }
                : existing,
            ),
          );
        } else if (event.type === "meta") {
          setMessages((previous) =>
            previous.map((existing) =>
              existing.id === assistantId
                ? {
                    ...existing,
                    provider: event.provider,
                    model: event.model,
                    degradedGrounding: event.degradedGrounding,
                  }
                : existing,
            ),
          );
        } else if (event.type === "done") {
          setSessionId(event.sessionId);
          setDocumentTitle(event.documentTitle);
        }
      }
    } catch (streamError) {
      setError(
        streamError instanceof Error
          ? streamError.message
          : "That didn't go through. Try again in a moment.",
      );
      setMessages((previous) =>
        previous.filter((existing) => existing.id !== userId && existing.id !== assistantId),
      );
      setInput(trimmed);
    } finally {
      setSending(false);
    }
  }, [input, sending, sessionId, documentId]);

  if (hiddenOnPaths.some((path) => pathname.startsWith(path))) {
    return null;
  }

  if (!open) {
    return (
      <div className="fixed bottom-5 right-5 z-40 flex items-end gap-2">
        <span className="mb-3 hidden rounded-2xl rounded-br-sm border border-border bg-surface px-3 py-1.5 text-sm font-medium text-foreground shadow-[var(--shadow)] sm:block">
          Hello!
        </span>
        <button
          type="button"
          onClick={() => setOpen(true)}
          aria-label="Open the study helper"
          className="rounded-full bg-surface p-1.5 shadow-[var(--shadow)] ring-1 ring-border transition-transform hover:-translate-y-0.5"
        >
          <Mascot className="size-14" />
        </button>
      </div>
    );
  }

  const contextLabel = documentTitle
    ? `Asking about ${documentTitle}`
    : "Ask me anything about your studies";

  return (
    <div
      role="dialog"
      aria-label="Study helper"
      className={[
        "fixed bottom-5 right-5 z-40 flex flex-col overflow-hidden rounded-[24px] border border-border bg-surface shadow-[var(--shadow)]",
        expanded
          ? "h-[min(78vh,760px)] w-[min(880px,calc(100vw-2.5rem))]"
          : "h-[min(70vh,520px)] w-[min(380px,calc(100vw-2.5rem))]",
      ].join(" ")}
    >
      <header className="flex items-center gap-3 border-b border-border/70 px-4 py-3">
        <Mascot className="size-8 shrink-0" />
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold text-foreground">Thales</p>
          <p className="truncate text-xs text-muted">{contextLabel}</p>
        </div>
        <button
          type="button"
          onClick={() => setExpanded((value) => !value)}
          aria-label={expanded ? "Shrink the helper" : "Expand the helper"}
          className="rounded-full p-2 text-muted hover:bg-surface-strong hover:text-foreground"
        >
          {expanded ? <CollapseIcon className="size-4" /> : <ExpandIcon className="size-4" />}
        </button>
        <button
          type="button"
          onClick={() => setOpen(false)}
          aria-label="Close the helper"
          className="rounded-full p-2 text-muted hover:bg-surface-strong hover:text-foreground"
        >
          <CloseIcon className="size-4" />
        </button>
      </header>

      <div
        ref={scrollRef}
        className="study-partner-scrollbar flex-1 space-y-4 overflow-y-auto px-4 py-4"
      >
        {loadingThread ? (
          <div className="flex h-full items-center justify-center gap-1.5" aria-label="Loading">
            <span className="size-1.5 animate-bounce rounded-full bg-muted" style={{ animationDelay: "0ms" }} />
            <span className="size-1.5 animate-bounce rounded-full bg-muted" style={{ animationDelay: "120ms" }} />
            <span className="size-1.5 animate-bounce rounded-full bg-muted" style={{ animationDelay: "240ms" }} />
          </div>
        ) : null}

        {messages.length === 0 && !loadingThread ? (
          <div className="flex h-full flex-col items-center justify-center px-4 text-center">
            <Mascot className="size-12 opacity-70" />
            <p className="mt-3 text-sm font-medium text-foreground">
              {documentTitle ? `Questions about ${documentTitle}?` : "Need a hand?"}
            </p>
            <p className="mt-1.5 text-xs leading-5 text-muted">
              Ask about your material or where to find something. This chat clears
              itself after a day.
            </p>
          </div>
        ) : null}

        {messages.map((message) =>
          message.role === "USER" ? (
            <div key={message.id} className="flex justify-end">
              <p className="max-w-[85%] whitespace-pre-wrap rounded-[18px] bg-primary/12 px-3.5 py-2 text-sm leading-6 text-foreground">
                {message.content}
              </p>
            </div>
          ) : (
            <div key={message.id} className="text-sm leading-6 text-foreground">
              {message.content ? (
                <>
                  <AskAboutSelection onAsk={askAboutReply}>
                    <StudyPartnerMarkdown content={message.content} />
                  </AskAboutSelection>
                  <ReplyProviderBadge
                    provider={message.provider}
                    model={message.model}
                    degradedGrounding={message.degradedGrounding}
                  />
                </>
              ) : (
                <span className="text-muted">Thinking…</span>
              )}
            </div>
          ),
        )}

        {error ? (
          <p className="rounded-2xl border border-error/15 bg-error/10 px-3 py-2 text-xs leading-5 text-error">
            {error}
          </p>
        ) : null}
      </div>

      <form
        onSubmit={(event) => {
          event.preventDefault();
          void send();
        }}
        className="flex items-end gap-2 border-t border-border/70 px-3 py-3"
      >
        <textarea
          ref={inputRef}
          rows={1}
          value={input}
          onChange={(event) => setInput(event.target.value)}
          onInput={(event) => resizeWidgetTextarea(event.currentTarget)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey) {
              event.preventDefault();
              void send();
            }
          }}
          placeholder="Ask anything"
          className="max-h-28 flex-1 resize-none rounded-2xl border border-border bg-background/70 px-3.5 py-2.5 text-sm text-foreground outline-none placeholder:text-muted focus:border-primary"
        />
        <button
          type="submit"
          disabled={sending || !input.trim()}
          aria-label={sending ? "Sending" : "Send message"}
          className="grid size-10 shrink-0 place-items-center rounded-full bg-primary text-white disabled:opacity-45"
        >
          <SendIcon className="size-4" />
        </button>
      </form>
    </div>
  );
}
