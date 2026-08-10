"use client";

import Link from "next/link";
import { useEffect, useRef } from "react";
import type { ComponentPropsWithoutRef } from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { AskAboutSelection } from "@/app/_components/chat-widget/ask-about-selection";
import { AttachmentCard } from "@/app/_components/study-partner/attachment-card";
import { CopyMessageButton } from "@/app/_components/study-partner/copy-message-button";
import { ReplyProviderBadge } from "@/app/_components/study-partner/reply-provider-badge";
import { Badge } from "@/app/_components/ui/badge";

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
      return (
        <Link
          href={href!}
          className="font-medium text-primary underline underline-offset-2 hover:text-primary-strong"
        >
          {children}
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

function TypingIndicator() {
  return (
    <div className="mt-3 flex items-center gap-1.5" aria-label="Thales is typing">
      <span
        className="size-1.5 animate-bounce rounded-full bg-muted"
        style={{ animationDelay: "0ms" }}
      />
      <span
        className="size-1.5 animate-bounce rounded-full bg-muted"
        style={{ animationDelay: "120ms" }}
      />
      <span
        className="size-1.5 animate-bounce rounded-full bg-muted"
        style={{ animationDelay: "240ms" }}
      />
    </div>
  );
}

const dateFormatter = new Intl.DateTimeFormat("en-US", {
  dateStyle: "medium",
  timeStyle: "short",
});

type StudyPartnerMessageThreadProps = {
  modeLabel: string;
  modeTone?: "primary" | "success" | "neutral";
  attachedDocumentTitle?: string | null;
  emptyTitle: string;
  emptyDescription: string;
  variant?: "default" | "immersive";
  /** Selecting a phrase in an assistant reply surfaces "Ask about this". */
  onAskAboutSelection?: (selectedText: string) => void;
  messages: Array<{
    id: string;
    role: "USER" | "ASSISTANT";
    content: string;
    createdAt: Date | string;
    attachedDocumentTitle?: string | null;
    model?: string | null;
    provider?: string | null;
    degradedGrounding?: boolean;
  }>;
};

function formatTimestamp(value: Date | string) {
  return dateFormatter.format(typeof value === "string" ? new Date(value) : value);
}

export function StudyPartnerMessageThread({
  modeLabel,
  modeTone = "primary",
  attachedDocumentTitle,
  emptyTitle,
  emptyDescription,
  variant = "default",
  onAskAboutSelection,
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
        className="study-partner-scrollbar flex h-full min-h-0 flex-col overflow-y-auto"
      >
        {messages.length === 0 ? (
          <div className="flex flex-1 flex-col items-center justify-center px-6 py-10 text-center">
            <p className="text-xs font-semibold uppercase tracking-[0.22em] text-muted">
              Thales
            </p>
            <h2 className="mt-4 max-w-2xl text-balance font-serif text-4xl leading-tight text-foreground lg:text-5xl">
              {emptyTitle}
            </h2>
          </div>
        ) : (
          <div className="mx-auto flex w-full max-w-3xl flex-col gap-7 px-1 pb-4 pt-2">
            {messages.map((message) => {
              const assistant = message.role === "ASSISTANT";

              if (assistant) {
                return (
                  <div key={message.id}>
                    <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-primary">
                      Thales
                    </p>
                    {message.content ? (
                      <>
                        <div className="mt-3 text-[15px] leading-8 text-foreground">
                          {onAskAboutSelection ? (
                            <AskAboutSelection onAsk={onAskAboutSelection}>
                              <StudyPartnerMarkdown content={message.content} />
                            </AskAboutSelection>
                          ) : (
                            <StudyPartnerMarkdown content={message.content} />
                          )}
                        </div>
                        <ReplyProviderBadge
                          provider={message.provider}
                          model={message.model}
                          degradedGrounding={message.degradedGrounding}
                        />
                        <CopyMessageButton content={message.content} />
                      </>
                    ) : (
                      <TypingIndicator />
                    )}
                  </div>
                );
              }

              return (
                <div key={message.id} className="flex flex-col items-end gap-2">
                  {message.attachedDocumentTitle ? (
                    <AttachmentCard title={message.attachedDocumentTitle} />
                  ) : null}
                  <div className="max-w-[80%] whitespace-pre-wrap rounded-[22px] bg-primary/12 px-5 py-3 text-sm leading-7 text-foreground">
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
                    <ReplyProviderBadge
                      provider={message.provider}
                      model={message.model}
                      degradedGrounding={message.degradedGrounding}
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
