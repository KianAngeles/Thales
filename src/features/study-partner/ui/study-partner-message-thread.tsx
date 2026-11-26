"use client";

import { useEffect, useRef } from "react";
import { AskAboutSelection } from "@/src/features/study-partner/ui/widget/ask-about-selection";
import { Mascot } from "@/src/features/study-partner/ui/widget/mascot";
import { AttachmentCard } from "@/src/features/study-partner/ui/attachment-card";
import { CopyMessageButton } from "@/src/features/study-partner/ui/copy-message-button";
import { QuizActionCard } from "@/src/features/study-partner/ui/quiz-action-card";
import { ReplyProviderBadge } from "@/src/features/study-partner/ui/reply-provider-badge";
import { Badge } from "@/src/ui/badge";
import type { PreferredProvider } from "@/src/features/settings/domain/defaults";
import type { QuizChatAction } from "@/src/features/study-partner/domain/quiz-chat-action";

import { StudyPartnerMarkdown } from "@/src/features/study-partner/ui/study-partner-markdown";
export { StudyPartnerMarkdown };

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
