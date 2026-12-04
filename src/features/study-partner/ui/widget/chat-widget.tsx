"use client";

import { usePathname } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import type { SVGProps } from "react";
import { AskAboutSelection } from "@/src/features/study-partner/ui/widget/ask-about-selection";
import { useRegisterAskWidgetHandler } from "@/src/features/study-partner/ui/widget/ask-widget-context";
import { Mascot } from "@/src/features/study-partner/ui/widget/mascot";
import { DocumentIcon, SendIcon } from "@/src/features/study-partner/ui/icons";
import { QuizActionCard } from "@/src/features/study-partner/ui/quiz-action-card";
import { ReplyProviderBadge } from "@/src/features/study-partner/ui/reply-provider-badge";
import {
  StudyPartnerMarkdown,
  TypingIndicator,
} from "@/src/features/study-partner/ui/study-partner-message-thread";
import type { PreferredProvider } from "@/src/features/settings/domain/defaults";
import type { QuizChatAction } from "@/src/features/study-partner/domain/quiz-chat-action";
import {
  streamStudyPartnerMessage,
  StudyPartnerAuthError,
  StudyPartnerLimitError,
} from "@/src/features/study-partner/ui/stream";
import { useSignInPrompt } from "@/src/features/auth/ui/sign-in-prompt";
import { useUsage } from "@/src/features/usage/ui/usage-context";
import {
  maxStudyPartnerMessageCharacters,
  validateStudyPartnerMessage,
} from "@/src/features/study-partner/domain/message";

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
  /** The helper can start a study activity too, not only talk about one. */
  quiz?: QuizChatAction | null;
  quizPending?: boolean;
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

// The helper is hidden on the full chat page, where it would just be a
// second, smaller copy of what is already on screen.
// The flashcard review runs in focus mode, with nothing else on screen.
const hiddenOnPaths = ["/study-partner", "/flashcards/review"];

/**
 * Openers for the floating helper. Unlike the full workspace these are all
 * complete questions that send on click — the helper is for the quick ask
 * you did not want to leave the page for, so a prompt you still have to
 * finish typing would defeat it.
 *
 * The no-document set leans on the navigation context the widget alone is
 * given: it knows the student's library and what has been generated from
 * each document, so "what should I study next" has a real answer.
 */
const documentQuickAsks = [
  "Explain this simply",
  "What are the key points?",
  // Handled by the quiz generator rather than the reply chain: this one
  // creates a real saved quiz and hands back a "Start quiz" action.
  "Quiz me on this",
];

const generalQuickAsks = [
  "What should I study next?",
  "Which document needs the most work?",
  "Where do I find my flashcards?",
];

function getDocumentIdFromPath(pathname: string) {
  return /^\/documents\/([^/]+)$/.exec(pathname)?.[1] ?? null;
}

export function ChatWidget({
  preferredProvider,
  variant = "floating",
  document: groundedDocument,
}: {
  /** Which model was asked for, so a reply can say whether it obliged. */
  preferredProvider?: PreferredProvider;
  /**
   * "floating" is the helper in the corner of every page. "inline" is the
   * same chat, grounded on one document, laid into that document's page:
   * always open, no launcher, and it receives the page's "Ask about this".
   */
  variant?: "floating" | "inline";
  /** The document an inline chat answers from. */
  document?: { id: string; title: string };
}) {
  const inline = variant === "inline";
  const pathname = usePathname();
  // A document page carries its own inline chat for that document, so the
  // floating helper stands aside there instead of opening a second copy of
  // the same thread.
  const hidden =
    !inline &&
    (hiddenOnPaths.some((path) => pathname.startsWith(path)) ||
      getDocumentIdFromPath(pathname) !== null);
  const documentId = inline ? (groundedDocument?.id ?? null) : null;
  const { requireAuth, promptSignIn } = useSignInPrompt();
  const { applyUsage } = useUsage();

  const [openState, setOpen] = useState(false);
  const open = inline || openState;
  const [expanded, setExpanded] = useState(false);
  const [messages, setMessages] = useState<WidgetMessage[]>([]);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [documentTitle, setDocumentTitle] = useState<string | null>(
    groundedDocument?.title ?? null,
  );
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
        setDocumentTitle(payload?.documentTitle ?? groundedDocument?.title ?? null);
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
  }, [open, documentId, groundedDocument?.title]);

  useEffect(() => {
    const textarea = inputRef.current;

    // An inline chat is on screen from the start; taking focus on load would
    // pull the reader away from the document. It takes focus only when a
    // selection is handed to it.
    if (inline && selectionPromptTick === 0) {
      return;
    }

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
  }, [open, expanded, selectionPromptTick, inline]);

  const openWithSelection = useCallback((selectedText: string) => {
    setOpen(true);
    setInput(buildSelectionPrompt(selectedText));
    setSelectionPromptTick((tick) => tick + 1);
  }, []);

  useRegisterAskWidgetHandler(hidden ? null : openWithSelection);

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
    if (!open || inline) {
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
  }, [open, expanded, inline]);

  const send = useCallback(async (override?: string) => {
    const messageResult = validateStudyPartnerMessage(override ?? input);

    if (!messageResult.ok || sending) {
      if (!messageResult.ok && messageResult.reason === "too-large") {
        setError(messageResult.message);
      }

      return;
    }

    const trimmed = messageResult.message;

    // Covers the quick-ask buttons too, since they route through here.
    if (!requireAuth()) {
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
        } else if (event.type === "quiz_pending") {
          setMessages((previous) =>
            previous.map((existing) =>
              existing.id === assistantId
                ? { ...existing, quizPending: true }
                : existing,
            ),
          );
        } else if (event.type === "quiz_created") {
          setMessages((previous) =>
            previous.map((existing) =>
              existing.id === assistantId
                ? { ...existing, quiz: event.quiz, quizPending: false }
                : existing,
            ),
          );
        } else if (event.type === "usage") {
          applyUsage(event.usage);
        } else if (event.type === "done") {
          setSessionId(event.sessionId);
          setDocumentTitle(event.documentTitle);
        }
      }
    } catch (streamError) {
      // A session that died while the tab was open reaches here having passed
      // the gate above, so it gets the prompt rather than a red string.
      if (streamError instanceof StudyPartnerAuthError) {
        promptSignIn("Your session ended. Sign in again to keep chatting.");
      } else if (streamError instanceof StudyPartnerLimitError) {
        setError(streamError.message);

        if (streamError.usage) {
          applyUsage(streamError.usage);
        }
      } else {
        setError(
          streamError instanceof Error
            ? streamError.message
            : "That didn't go through. Try again in a moment.",
        );
      }

      setMessages((previous) =>
        previous.filter((existing) => existing.id !== userId && existing.id !== assistantId),
      );
      setInput(trimmed);
    } finally {
      setSending(false);
    }
  }, [
    input,
    sending,
    sessionId,
    documentId,
    requireAuth,
    promptSignIn,
    applyUsage,
  ]);

  if (hidden) {
    return null;
  }

  if (!open) {
    return (
      <div className="fixed bottom-5 right-5 z-40 flex items-end gap-2">
        <span className="mb-3 hidden rounded-panel rounded-br-sm border border-border-strong bg-surface px-3 py-1.5 text-ui text-muted sm:block">
          Hello!
        </span>
        <button
          type="button"
          onClick={() => setOpen(true)}
          aria-label="Open the study helper"
          className="rounded-full border border-border-strong bg-surface p-1.5 transition-colors hover:border-border-stronger focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <Mascot className="size-14" />
        </button>
      </div>
    );
  }

  const quickAsks = documentTitle ? documentQuickAsks : generalQuickAsks;

  const thread = (
    <div
      ref={scrollRef}
      className="study-partner-scrollbar flex-1 space-y-4 overflow-y-auto px-4 py-4"
    >
      {loadingThread ? (
        <div className="flex h-full items-center justify-center">
          <TypingIndicator />
        </div>
      ) : null}

      {messages.length === 0 && !loadingThread ? (
        /* min-h-full rather than h-full: centring inside a fixed height
           pushes the top of an overgrown block out of reach, whereas a
           minimum lets the box grow and the panel scroll instead. */
        <div className="mx-auto flex min-h-full w-full max-w-xs flex-col items-center justify-center px-2 text-center">
          {inline ? null : <Mascot className="size-12 opacity-70" />}
          <p className="mt-3 text-balance text-sm font-medium text-foreground">
            {documentTitle
              ? `Ask me anything about ${documentTitle}.`
              : "What can I help you study?"}
          </p>

          <div className="mt-4 grid w-full gap-1">
            {quickAsks.map((ask) => (
              <button
                key={ask}
                type="button"
                onClick={() => void send(ask)}
                className="rounded-control border border-border-strong px-3 py-2 text-left text-meta leading-5 text-muted transition-colors hover:border-border-stronger hover:bg-surface hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                {ask}
              </button>
            ))}
          </div>

          <p className="mt-4 text-[11px] leading-5 text-muted">
            Chats disappear after 24 hours and are deleted during routine cleanup.
          </p>
        </div>
      ) : null}

      {messages.map((message) =>
        message.role === "USER" ? (
          <div key={message.id} className="flex justify-end">
            <p className="max-w-[85%] whitespace-pre-wrap rounded-card bg-surface-2 px-3.5 py-2 text-ui leading-6 text-foreground">
              {message.content}
            </p>
          </div>
        ) : (
          <div key={message.id} className="text-ui leading-6 text-body">
            <p className="mb-1.5 flex items-center gap-1.5">
              {inline ? null : <Mascot className="size-4 shrink-0" />}
              <span className="text-label font-medium text-faint">
                Thales
              </span>
            </p>
            {message.content ? (
              <>
                <AskAboutSelection onAsk={askAboutReply}>
                  <StudyPartnerMarkdown content={message.content} />
                </AskAboutSelection>
                {message.quiz ? (
                  <QuizActionCard quiz={message.quiz} compact />
                ) : null}
                <ReplyProviderBadge
                  provider={message.provider}
                  model={message.model}
                  degradedGrounding={message.degradedGrounding}
                  preferredProvider={preferredProvider}
                />
              </>
            ) : (
              <TypingIndicator
                {...(message.quizPending
                  ? { label: "Creating your quiz..." }
                  : {})}
              />
            )}
          </div>
        ),
      )}

      {error ? (
        <p
          role="alert"
          className="rounded-control border border-warning/45 px-3 py-2 text-meta leading-5 text-warning"
        >
          {error}
        </p>
      ) : null}
    </div>
  );

  const composer = (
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
        maxLength={maxStudyPartnerMessageCharacters}
        value={input}
        onChange={(event) => setInput(event.target.value)}
        onInput={(event) => resizeWidgetTextarea(event.currentTarget)}
        onKeyDown={(event) => {
          if (event.key === "Enter" && !event.shiftKey) {
            event.preventDefault();
            void send();
          }
        }}
        placeholder={inline ? "Ask about this document…" : documentTitle ? "Ask about this page" : "Ask anything"}
        aria-label="Message Thales"
        className="max-h-28 flex-1 resize-none rounded-control border border-border-strong bg-surface px-3 py-2 text-ui text-foreground outline-none placeholder:text-faint focus:border-border-stronger focus:ring-2 focus:ring-ring"
      />
      <button
        type="submit"
        disabled={sending || !input.trim()}
        aria-label={sending ? "Sending" : "Send message"}
        className="grid size-9 shrink-0 place-items-center rounded-control bg-primary text-on-primary transition-[background-color,opacity] hover:bg-primary-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-40"
      >
        <SendIcon className="size-4" />
      </button>
    </form>
  );

  if (inline) {
    return (
      <section
        aria-labelledby="document-chat-title"
        className="flex min-h-[420px] flex-1 flex-col overflow-hidden"
      >
        <div className="flex items-center justify-between gap-3 px-5 pt-[18px] pb-2">
          <h2
            id="document-chat-title"
            className="min-w-0 truncate text-meta font-medium text-faint"
          >
            Ask about {groundedDocument?.title ?? documentTitle}
          </h2>
          {/* Stated rather than implied: this chat reads the document, and
              nothing else. It is a fact, not a control. */}
          <span className="flex shrink-0 items-center gap-1.5 text-label text-muted">
            <span aria-hidden="true" className="size-1.5 rounded-full bg-foreground" />
            Uses this document
          </span>
        </div>
        {thread}
        {composer}
      </section>
    );
  }

  return (
    <div
      role="dialog"
      aria-label="Study helper"
      className={[
        "fixed bottom-5 right-5 z-40 flex flex-col overflow-hidden rounded-card border border-border-strong bg-background shadow-[var(--shadow)]",
        expanded
          ? "h-[min(78vh,760px)] w-[min(880px,calc(100vw-2.5rem))]"
          : "h-[min(70vh,520px)] w-[min(380px,calc(100vw-2.5rem))]",
      ].join(" ")}
    >
      <header className="border-b border-border/70 px-4 py-3">
        <div className="flex items-center gap-3">
          <Mascot className="size-8 shrink-0" />
          <div className="min-w-0 flex-1">
            <p className="text-sm font-semibold text-foreground">Thales</p>
            <p className="text-xs text-muted">
              {documentTitle
                ? "Answering from this page"
                : "Ask me anything about your studies"}
            </p>
          </div>
          <button
            type="button"
            onClick={() => setExpanded((value) => !value)}
            aria-label={expanded ? "Shrink the helper" : "Expand the helper"}
            className="rounded-full p-2 text-muted transition-colors hover:bg-surface-strong hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            {expanded ? <CollapseIcon className="size-4" /> : <ExpandIcon className="size-4" />}
          </button>
          <button
            type="button"
            onClick={() => setOpen(false)}
            aria-label="Close the helper"
            className="rounded-full p-2 text-muted transition-colors hover:bg-surface-strong hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <CloseIcon className="size-4" />
          </button>
        </div>

        {/* The helper is grounded in whatever page it was opened on, so the
            document is stated rather than implied. It is a fact, not a
            control: detaching happens by leaving the page. */}
        {documentTitle ? (
          <p className="mt-2.5 flex items-center gap-2 rounded-control border border-border-strong bg-surface px-2.5 py-1.5 text-meta text-muted">
            <DocumentIcon className="size-3.5 shrink-0" />
            <span className="truncate" title={documentTitle}>
              {documentTitle}
            </span>
          </p>
        ) : null}
      </header>

      {thread}
      {composer}
    </div>
  );
}
