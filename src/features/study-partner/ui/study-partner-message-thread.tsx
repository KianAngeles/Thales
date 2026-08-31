"use client";

import Link from "next/link";
import { useEffect, useRef } from "react";
import type { ComponentPropsWithoutRef } from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { AskAboutSelection } from "@/src/features/study-partner/ui/widget/ask-about-selection";
import { Mascot } from "@/src/features/study-partner/ui/widget/mascot";
import { AttachmentCard } from "@/src/features/study-partner/ui/attachment-card";
import { ArrowUpRightIcon } from "@/src/features/study-partner/ui/icons";
import { CopyMessageButton } from "@/src/features/study-partner/ui/copy-message-button";
import { QuizActionCard } from "@/src/features/study-partner/ui/quiz-action-card";
import { ReplyProviderBadge } from "@/src/features/study-partner/ui/reply-provider-badge";
import { Badge } from "@/src/ui/badge";
import type { PreferredProvider } from "@/src/features/settings/domain/defaults";
import type { QuizChatAction } from "@/src/features/study-partner/domain/quiz-chat-action";

const markdownComponents: Components = {
  p: ({ children }) => <p className="mb-4 last:mb-0">{children}</p>,
  strong: ({ children }) => (
    <strong className="font-semibold text-foreground">{children}</strong>
  ),
  em: ({ children }) => <em className="italic">{children}</em>,
  h1: ({ children }) => (
    <h3 className="mb-2 mt-5 font-serif text-xl font-semibold text-foreground first:mt-0">
      {children}
    </h3>
  ),
  h2: ({ children }) => (
    <h3 className="mb-2 mt-5 font-serif text-lg font-semibold text-foreground first:mt-0">
      {children}
    </h3>
  ),
  h3: ({ children }) => (
    <h4 className="mb-2 mt-4 font-serif text-base font-semibold text-foreground first:mt-0">
      {children}
    </h4>
  ),
  h4: ({ children }) => (
    <h4 className="mb-2 mt-4 text-sm font-semibold uppercase tracking-[0.08em] text-foreground first:mt-0">
      {children}
    </h4>
  ),
  ul: ({ children }) => (
    <ul className="mb-4 ml-5 list-disc space-y-1.5 marker:text-muted last:mb-0">
      {children}
    </ul>
  ),
  ol: ({ children }) => (
    <ol className="mb-4 ml-5 list-decimal space-y-1.5 marker:text-muted last:mb-0">
      {children}
    </ol>
  ),
  li: ({ children }) => <li className="pl-1">{children}</li>,
  a: ({ children, href }) => {
    // Links into the app stay in this tab and route client-side; only
    // genuinely external links open a new one.
    const isInternal = href?.startsWith("/") ?? false;

    if (isInternal) {
      // A pointer to somewhere in the app is a thing to go and do, not a
      // citation — and the model can only reach routes the navigation
      // context listed, so this never dresses up an invented destination.
      return (
        <Link
          href={href!}
          className="mx-0.5 inline-flex items-center gap-1 rounded-lg bg-primary/10 px-2 py-0.5 font-medium text-primary transition-colors hover:bg-primary/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          {children}
          <ArrowUpRightIcon className="size-3 shrink-0" />
        </Link>
      );
    }

    return (
      <a
        href={href}
        target="_blank"
        rel="noreferrer"
        className="font-medium text-primary underline underline-offset-2 hover:text-primary-strong"
      >
        {children}
      </a>
    );
  },
  blockquote: ({ children }) => (
    <blockquote className="mb-4 border-l-2 border-border pl-4 italic text-muted last:mb-0">
      {children}
    </blockquote>
  ),
  hr: () => <hr className="my-5 border-border/60" />,
  pre: ({ children }) => (
    <pre className="mb-4 overflow-x-auto rounded-2xl bg-surface-strong p-4 font-mono text-[0.85em] leading-6 text-foreground last:mb-0">
      {children}
    </pre>
  ),
  code: ({ className, children }: ComponentPropsWithoutRef<"code">) => {
    if (className?.includes("language-")) {
      return <code className={className}>{children}</code>;
    }

    return (
      <code className="rounded bg-surface-strong px-1.5 py-0.5 font-mono text-[0.85em] text-foreground">
        {children}
      </code>
    );
  },
  table: ({ children }) => (
    <div className="mb-4 overflow-x-auto last:mb-0">
      <table className="w-full border-collapse text-left">{children}</table>
    </div>
  ),
  th: ({ children }) => (
    <th className="border-b border-border px-3 py-2 text-xs font-semibold uppercase tracking-[0.08em] text-muted">
      {children}
    </th>
  ),
  td: ({ children }) => (
    <td className="border-b border-border/60 px-3 py-2 align-top">{children}</td>
  ),
};

export function StudyPartnerMarkdown({ content }: { content: string }) {
  return (
    <ReactMarkdown remarkPlugins={[remarkGfm]} components={markdownComponents}>
      {content}
    </ReactMarkdown>
  );
}

export function TypingIndicator({
  className = "",
  label,
}: {
  className?: string;
  /**
   * What is being waited for, when it is not just a reply. Generating a
   * quiz takes long enough that three anonymous dots read as a hang.
   */
  label?: string;
}) {
  return (
    <div
      className={`flex items-center gap-2.5 ${className}`}
      role="status"
      aria-label={label ?? "Thales is replying"}
    >
      <span
        className="study-typing-dot size-1.5 rounded-full bg-primary/70"
        style={{ animationDelay: "0ms" }}
      />
      <span
        className="study-typing-dot size-1.5 rounded-full bg-primary/70"
        style={{ animationDelay: "180ms" }}
      />
      <span
        className="study-typing-dot size-1.5 rounded-full bg-primary/70"
        style={{ animationDelay: "360ms" }}
      />
      {label ? (
        <span className="text-xs font-medium text-muted">{label}</span>
      ) : null}
    </div>
  );
}

/** The "Thales said this" mark, so a reply is never an anonymous block. */
function AssistantByline() {
  return (
    <p className="flex items-center gap-2">
      <Mascot className="size-[18px] shrink-0" />
      <span className="text-[11px] font-semibold uppercase tracking-[0.18em] text-primary">
        Thales
      </span>
    </p>
  );
}

const dateFormatter = new Intl.DateTimeFormat("en-US", {
  dateStyle: "medium",
  timeStyle: "short",
});

type StudyPartnerMessageThreadProps = {
  /**
   * Mode/empty-state chrome for the "default" variant only. The immersive
   * variant is always rendered under StudyContextHeader, which states the
   * same thing once, at the top of the surface, instead of repeating it
   * above every thread.
   */
  modeLabel?: string;
  modeTone?: "primary" | "success" | "neutral";
  attachedDocumentTitle?: string | null;
  emptyTitle?: string;
  emptyDescription?: string;
  variant?: "default" | "immersive";
  /**
   * Selecting a phrase in an assistant reply surfaces "Ask about this".
   * Omitted entirely when the student has turned that shortcut off.
   */
  onAskAboutSelection?: (selectedText: string) => void;
  /** Which model was asked for, so a reply can say whether it obliged. */
  preferredProvider?: PreferredProvider;
  messages: Array<{
    id: string;
    role: "USER" | "ASSISTANT";
    content: string;
    createdAt: Date | string;
    attachedDocumentTitle?: string | null;
    model?: string | null;
    provider?: string | null;
    degradedGrounding?: boolean;
    /** A quiz this reply created, rebuilt from the saved row on reload. */
    quiz?: QuizChatAction | null;
    /** That quiz is still being generated. */
    quizPending?: boolean;
  }>;
};

function formatTimestamp(value: Date | string) {
  return dateFormatter.format(typeof value === "string" ? new Date(value) : value);
}

export function StudyPartnerMessageThread({
  modeLabel = "General study mode",
  modeTone = "primary",
  attachedDocumentTitle,
  emptyTitle = "Ask your first question",
  emptyDescription = "Ask for explanations, comparisons, study plans, or broader exam help.",
  variant = "default",
  onAskAboutSelection,
  preferredProvider,
  messages,
}: StudyPartnerMessageThreadProps) {
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const isPinnedToBottomRef = useRef(true);
  const previousMessageCountRef = useRef(messages.length);

  useEffect(() => {
    const container = scrollContainerRef.current;

    if (!container || variant !== "immersive") {
      return;
    }

    function handleScroll() {
      const distanceFromBottom =
        container!.scrollHeight - container!.scrollTop - container!.clientHeight;
      isPinnedToBottomRef.current = distanceFromBottom < 120;
    }

    container.addEventListener("scroll", handleScroll, { passive: true });
    return () => container.removeEventListener("scroll", handleScroll);
  }, [variant]);

  useEffect(() => {
    const container = scrollContainerRef.current;

    if (!container || variant !== "immersive") {
      return;
    }

    const isNewMessage = messages.length > previousMessageCountRef.current;
    previousMessageCountRef.current = messages.length;

    if (isNewMessage) {
      isPinnedToBottomRef.current = true;
    }

    if (isPinnedToBottomRef.current) {
      container.scrollTop = container.scrollHeight;
    }
  }, [messages, variant]);

  if (variant === "immersive") {
    return (
      <div
        ref={scrollContainerRef}
        // role="log" is the transcript semantic: additions are announced as
        // they stream in without re-reading the whole conversation.
        role="log"
        aria-label="Conversation with Thales"
        className="study-partner-scrollbar flex h-full min-h-0 flex-col overflow-y-auto"
      >
        {messages.length === 0 ? (
          <div className="flex flex-1 flex-col items-center justify-center px-6 py-10 text-center">
            <h2 className="max-w-2xl text-balance font-serif text-4xl leading-tight text-foreground lg:text-5xl">
              {emptyTitle}
            </h2>
            <p className="mt-4 max-w-md text-sm leading-7 text-muted">
              {emptyDescription}
            </p>
          </div>
        ) : (
          <div className="mx-auto flex w-full max-w-3xl flex-col gap-8 px-1 pb-4 pt-2">
            {messages.map((message) => {
              const assistant = message.role === "ASSISTANT";

              if (assistant) {
                return (
                  <div key={message.id}>
                    <AssistantByline />
                    {message.content ? (
                      <>
                        {/* Held near 70 characters: the thread column is
                            wider than comfortable reading measure, and prose
                            is the whole point of an assistant reply. */}
                        <div className="mt-3 max-w-[70ch] text-[15px] leading-8 text-foreground">
                          {onAskAboutSelection ? (
                            <AskAboutSelection onAsk={onAskAboutSelection}>
                              <StudyPartnerMarkdown content={message.content} />
                            </AskAboutSelection>
                          ) : (
                            <StudyPartnerMarkdown content={message.content} />
                          )}
                        </div>
                        {message.quiz ? (
                          <QuizActionCard quiz={message.quiz} />
                        ) : null}
                        <ReplyProviderBadge
                          provider={message.provider}
                          model={message.model}
                          degradedGrounding={message.degradedGrounding}
                          preferredProvider={preferredProvider}
                        />
                        <CopyMessageButton content={message.content} />
                      </>
                    ) : (
                      <TypingIndicator
                        className="mt-4"
                        {...(message.quizPending
                          ? { label: "Creating your quiz..." }
                          : {})}
                      />
                    )}
                  </div>
                );
              }

              return (
                <div key={message.id} className="flex flex-col items-end gap-2">
                  {message.attachedDocumentTitle ? (
                    <AttachmentCard title={message.attachedDocumentTitle} />
                  ) : null}
                  <div className="max-w-[85%] whitespace-pre-wrap rounded-[22px] rounded-br-md bg-primary/12 px-4 py-3 text-sm leading-7 text-foreground sm:max-w-[75%] sm:px-5">
                    {message.content}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-center gap-2">
        <Badge tone={modeTone}>{modeLabel}</Badge>
        {attachedDocumentTitle ? (
          <Badge tone="success">{attachedDocumentTitle}</Badge>
        ) : null}
      </div>

      {messages.length === 0 ? (
        <div className="rounded-[24px] border border-dashed border-border bg-background/70 px-5 py-6">
          <p className="text-lg font-semibold text-foreground">{emptyTitle}</p>
          <p className="mt-3 text-sm leading-7 text-muted">{emptyDescription}</p>
        </div>
      ) : (
        <div className="grid gap-3">
          {messages.map((message) => {
            const assistant = message.role === "ASSISTANT";

            return (
              <div
                key={message.id}
                className={[
                  "rounded-[24px] border px-5 py-4",
                  assistant
                    ? "border-primary/15 bg-primary/10"
                    : "border-border bg-background/70",
                ].join(" ")}
              >
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <p
                    className={[
                      "text-xs font-semibold uppercase tracking-[0.18em]",
                      assistant ? "text-primary" : "text-muted",
                    ].join(" ")}
                  >
                    {assistant ? "Thales" : "You"}
                  </p>
                  <p className="text-xs uppercase tracking-[0.14em] text-muted">
                    {formatTimestamp(message.createdAt)}
                  </p>
                </div>
                {!assistant && message.attachedDocumentTitle ? (
                  <div className="mt-3">
                    <AttachmentCard title={message.attachedDocumentTitle} />
                  </div>
                ) : null}
                <div className="mt-3 text-sm leading-7 text-foreground">
                  {assistant ? (
                    <StudyPartnerMarkdown content={message.content} />
                  ) : (
                    <div className="whitespace-pre-wrap">{message.content}</div>
                  )}
                </div>
                {assistant ? (
                  <>
                    {message.quiz ? <QuizActionCard quiz={message.quiz} /> : null}
                    <ReplyProviderBadge
                      provider={message.provider}
                      model={message.model}
                      degradedGrounding={message.degradedGrounding}
                      preferredProvider={preferredProvider}
                    />
                    <CopyMessageButton content={message.content} />
                  </>
                ) : null}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
