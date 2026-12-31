"use client";

import { useEffect, useRef } from "react";
import { AskAboutSelection } from "@/src/features/study-partner/ui/widget/ask-about-selection";
import { AttachmentCard } from "@/src/features/study-partner/ui/attachment-card";
import { CopyMessageButton } from "@/src/features/study-partner/ui/copy-message-button";
import { QuizActionCard } from "@/src/features/study-partner/ui/quiz-action-card";
import {
  QuizOfferAction,
  QuizOfferText,
  useMadeQuizzes,
} from "@/src/features/study-partner/ui/quiz-offer-action";
import {
  DegradedGroundingNote,
  ReplyProviderBadge,
  ReplyProviderLabel,
} from "@/src/features/study-partner/ui/reply-provider-badge";
import { ReportReplyLink } from "@/src/features/study-partner/ui/report-reply-link";
import { Badge } from "@/src/ui/badge";
import { pagesInText, removeUncheckedPages } from "@/src/lib/ai/unchecked-pages";
import type { PreferredProvider } from "@/src/features/settings/domain/defaults";
import type { QuizChatAction } from "@/src/features/study-partner/domain/quiz-chat-action";
import type {
  ClosedQuizOffer,
  QuizOffer,
} from "@/src/features/study-partner/domain/quiz-offer";

import { StudyPartnerMarkdown } from "@/src/features/study-partner/ui/study-partner-markdown";
export { StudyPartnerMarkdown };

export function TypingIndicator({ className = "" }: { className?: string }) {
  return (
    <div
      className={`flex items-center gap-2.5 ${className}`}
      role="status"
      aria-label="Thales is replying"
    >
      <span
        className="study-typing-dot size-1.5 rounded-full bg-faint"
        style={{ animationDelay: "0ms" }}
      />
      <span
        className="study-typing-dot size-1.5 rounded-full bg-faint"
        style={{ animationDelay: "180ms" }}
      />
      <span
        className="study-typing-dot size-1.5 rounded-full bg-faint"
        style={{ animationDelay: "360ms" }}
      />
    </div>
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
  /** The last reply is still arriving. */
  streaming?: boolean;
  messages: Array<{
    id: string;
    /** The id a new reply was saved with, when `id` is only temporary. */
    savedId?: string;
    role: "USER" | "ASSISTANT";
    content: string;
    createdAt: Date | string;
    attachedDocumentTitle?: string | null;
    model?: string | null;
    provider?: string | null;
    degradedGrounding?: boolean;
    /** A quiz this reply created, rebuilt from the saved row on reload. */
    quiz?: QuizChatAction | null;
    /** A quiz this reply offers to make, or why it no longer can. */
    quizOffer?: QuizOffer | ClosedQuizOffer | null;
  }>;
};

function ReplyText({ message }: { message: StudyPartnerMessageThreadProps["messages"][number] }) {
  return message.quizOffer ? (
    <QuizOfferText content={message.content} />
  ) : (
    <StudyPartnerMarkdown content={message.content} />
  );
}

/** A reply as it is shown and copied: without the pages nobody checked. */
export function shownReply<Message extends { content: string; quiz?: unknown; quizOffer?: unknown }>(
  message: Message,
  previous: { role: string; content: string } | undefined,
  streaming: boolean,
): Message {
  // A quiz's sentence is the app's own words.
  if (message.quiz || message.quizOffer) return message;
  const asked = previous?.role === "USER" ? pagesInText(previous.content) : [];
  return { ...message, content: removeUncheckedPages(message.content, asked, { streaming }) };
}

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
  streaming = false,
  messages: savedMessages,
}: StudyPartnerMessageThreadProps) {
  const made = useMadeQuizzes(savedMessages);
  const messages = made.map((message, index) => message.role === "USER"
    ? message
    : shownReply(message, made[index - 1], streaming && index === made.length - 1));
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

    const isNewMessage = made.length > previousMessageCountRef.current;
    previousMessageCountRef.current = made.length;

    if (isNewMessage) {
      isPinnedToBottomRef.current = true;
    }

    if (isPinnedToBottomRef.current) {
      container.scrollTop = container.scrollHeight;
    }
  }, [made, variant]);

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
            <h2 className="max-w-xl text-balance text-title font-semibold text-foreground">
              {emptyTitle}
            </h2>
            <p className="mt-2 max-w-md text-ui text-muted">{emptyDescription}</p>
          </div>
        ) : (
          <div className="mx-auto flex w-full max-w-[700px] flex-col gap-[22px] pb-4 pt-7">
            {messages.map((message, index) => {
              const assistant = message.role === "ASSISTANT";

              if (assistant) {
                return (
                  <article
                    key={message.id}
                    aria-label="Reply from Thales"
                    className="min-w-0 text-reading text-body"
                  >
                    {/* By the text that arrived: a reply left with nothing to show is not still coming. */}
                    {made[index].content && (message.content || !(streaming && index === made.length - 1)) ? (
                      <>
                        {onAskAboutSelection ? (
                          <AskAboutSelection onAsk={onAskAboutSelection}>
                            <ReplyText message={message} />
                          </AskAboutSelection>
                        ) : (
                          <ReplyText message={message} />
                        )}
                        {message.quiz ? (
                          <QuizActionCard quiz={message.quiz} />
                        ) : null}
                        {message.quizOffer ? (
                          <QuizOfferAction offer={message.quizOffer} />
                        ) : null}
                        <div className="mt-2 flex min-w-0 items-center gap-2">
                          {message.provider ? (
                            <>
                              <ReplyProviderLabel
                                provider={message.provider}
                                model={message.model}
                                preferredProvider={preferredProvider}
                              />
                              <span aria-hidden="true" className="text-disabled">
                                ·
                              </span>
                            </>
                          ) : null}
                          <CopyMessageButton content={message.content} />
                          <ReportReplyLink message={message} />
                        </div>
                        <div className="empty:hidden mt-2">
                          <DegradedGroundingNote
                            provider={message.provider}
                            degradedGrounding={message.degradedGrounding}
                            preferredProvider={preferredProvider}
                          />
                        </div>
                      </>
                    ) : (
                      <TypingIndicator className="py-1" />
                    )}
                  </article>
                );
              }

              return (
                <div key={message.id} className="flex flex-col items-end gap-2">
                  {message.attachedDocumentTitle ? (
                    <AttachmentCard title={message.attachedDocumentTitle} />
                  ) : null}
                  <div className="max-w-[85%] whitespace-pre-wrap break-words rounded-card border border-border-strong bg-surface-2 px-3.5 py-2.5 text-reading text-foreground sm:max-w-[75%]">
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
        <div className="rounded-card border border-dashed border-border-stronger px-5 py-6">
          <p className="text-title font-semibold text-foreground">{emptyTitle}</p>
          <p className="mt-2 text-ui text-muted">{emptyDescription}</p>
        </div>
      ) : (
        <div className="grid gap-3">
          {messages.map((message) => {
            const assistant = message.role === "ASSISTANT";

            return (
              <div
                key={message.id}
                className={[
                  "rounded-card border px-5 py-4",
                  assistant
                    ? "border-border"
                    : "border-border-strong bg-surface-2",
                ].join(" ")}
              >
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <p
                    className={[
                      "text-meta font-medium",
                      assistant ? "text-foreground" : "text-muted",
                    ].join(" ")}
                  >
                    {assistant ? "Thales" : "You"}
                  </p>
                  <p className="font-mono text-label text-faint">
                    {formatTimestamp(message.createdAt)}
                  </p>
                </div>
                {!assistant && message.attachedDocumentTitle ? (
                  <div className="mt-3">
                    <AttachmentCard title={message.attachedDocumentTitle} />
                  </div>
                ) : null}
                <div className="mt-3 text-ui leading-7 text-foreground">
                  {assistant ? (
                    <ReplyText message={message} />
                  ) : (
                    <div className="whitespace-pre-wrap">{message.content}</div>
                  )}
                </div>
                {assistant ? (
                  <>
                    {message.quiz ? <QuizActionCard quiz={message.quiz} /> : null}
                    {message.quizOffer ? <QuizOfferAction offer={message.quizOffer} /> : null}
                    <ReplyProviderBadge
                      provider={message.provider}
                      model={message.model}
                      degradedGrounding={message.degradedGrounding}
                      preferredProvider={preferredProvider}
                    />
                    <div className="flex items-center gap-2">
                      <CopyMessageButton content={message.content} />
                      <ReportReplyLink message={message} />
                    </div>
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
