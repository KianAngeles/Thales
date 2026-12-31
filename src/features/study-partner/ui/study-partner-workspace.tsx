"use client";

import type { AiProvider } from "@prisma/client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { takeComposerHandoff } from "@/src/features/research/ui/composer-handoff";
import { useRouter, useSearchParams } from "next/navigation";
import { useSignInPrompt } from "@/src/features/auth/ui/sign-in-prompt";
import { useUsage } from "@/src/features/usage/ui/usage-context";
import {
  StudyPartnerComposer,
  type StudyPartnerComposerHandle,
} from "@/src/features/study-partner/ui/study-partner-composer";
import { useMadeQuizzes } from "@/src/features/study-partner/ui/quiz-offer-action";
import { recentMessagesChars } from "@/src/features/study-partner/domain/message";
import { chatMessagePrice, tooLongLine } from "@/src/features/usage/domain/chat-message-price";
import { StudyPartnerMessageThread } from "@/src/features/study-partner/ui/study-partner-message-thread";
import {
  StudyContextHeader,
  type StudyContextDocument,
} from "@/src/features/study-partner/ui/study-context-header";
import { StudyIntentPrompts } from "@/src/features/study-partner/ui/study-intent-prompts";
import { PRIVATE_DETAILS_TEXT } from "@/src/features/documents/ui/private-details-note";
import { FileDropOverlay } from "@/src/ui/file-drop-overlay";
import { useFileDragAndDrop } from "@/src/ui/hooks/use-file-drag-and-drop";
import type { PreferredProvider } from "@/src/features/settings/domain/defaults";
import type { QuizChatAction } from "@/src/features/study-partner/domain/quiz-chat-action";
import type {
  ClosedQuizOffer,
  QuizOffer,
} from "@/src/features/study-partner/domain/quiz-offer";
import {
  streamStudyPartnerMessage,
  StudyPartnerAuthError,
  StudyPartnerLimitError,
  type StudyPartnerStreamEvent,
} from "@/src/features/study-partner/ui/stream";
import type {
  StudyPartnerAttachmentOption,
  StudyPartnerSessionSnapshot,
} from "@/src/features/study-partner/domain/types";

function fillComposerPrompt(text: string) {
  const input = document.getElementById("study-partner-message-input");

  if (input instanceof HTMLTextAreaElement) {
    input.value = text;
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.focus();
    input.setSelectionRange(text.length, text.length);
    // The focus transition itself can reset the caret to the start as a
    // side effect that lands after the synchronous call above — reassert
    // once the browser settles so a multi-line prefill hands off with the
    // cursor ready to type, not stuck at position 0.
    requestAnimationFrame(() => {
      input.setSelectionRange(text.length, text.length);
    });
  }
}

function openAttachmentMenu() {
  const trigger = document.getElementById("study-partner-attach-trigger");

  if (trigger instanceof HTMLButtonElement) {
    trigger.click();
  }
}

const MAX_QUOTED_REPLY_SELECTION_CHARS = 500;

function buildReplySelectionPrompt(selectedText: string) {
  const trimmed = selectedText.trim().replace(/\s+/g, " ");
  const quoted =
    trimmed.length > MAX_QUOTED_REPLY_SELECTION_CHARS
      ? `${trimmed.slice(0, MAX_QUOTED_REPLY_SELECTION_CHARS)}…`
      : trimmed;

  return `About this part of the reply:\n"${quoted}"\n\n`;
}

type LocalMessage = {
  id: string;
  /** The id the reply was saved with. `id` stays, so the reply isn't drawn anew. */
  savedId?: string;
  role: "USER" | "ASSISTANT";
  content: string;
  createdAt: Date | string;
  attachedDocumentTitle?: string | null;
  model?: string | null;
  provider?: string | null;
  degradedGrounding?: boolean;
  quiz?: QuizChatAction | null;
  quizOffer?: QuizOffer | ClosedQuizOffer | null;
  /** Part of a turn that broke off, so it may not be in the saved chat. */
  brokenOff?: boolean;
};

type StudyPartnerWorkspaceProps = {
  sessions: StudyPartnerSessionSnapshot[];
  attachmentOptions: StudyPartnerAttachmentOption[];
  /** The student's "Ask about a selection" setting. */
  askAboutSelection: boolean;
  /** Which model they asked for, so a reply can say whether it obliged. */
  preferredProvider: PreferredProvider;
  /** Whose prices a message is estimated at. Null hides the line: signed out, or no AI is set up. */
  messageProvider?: AiProvider | null;
};

export function StudyPartnerWorkspace({
  sessions,
  attachmentOptions,
  askAboutSelection,
  preferredProvider,
  messageProvider = null,
}: StudyPartnerWorkspaceProps) {
  const router = useRouter();
  const searchParams = useSearchParams();

  const requestedSessionId = searchParams.get("session")?.trim() || null;
  const requestedDocumentId = searchParams.get("documentId")?.trim() || null;

  const sessionMap = useMemo(
    () => new Map(sessions.map((session) => [session.id, session])),
    [sessions],
  );

  const activeSession = requestedSessionId
    ? sessionMap.get(requestedSessionId) ?? null
    : null;

  // Intentionally does not fall back to activeSession?.documentId: an
  // attachment is a per-message action, not something a reopened
  // conversation should carry forward into the composer. requestedDocumentId
  // (an explicit ?documentId= navigation, e.g. "ask about this document")
  // is a fresh intent and still pre-fills.
  const selectedAttachment =
    attachmentOptions.find((document) => document.id === requestedDocumentId) ?? null;

  const viewKey = requestedSessionId ?? `new:${requestedDocumentId ?? "general"}`;

  const [trackedViewKey, setTrackedViewKey] = useState(viewKey);
  const [localMessages, setLocalMessages] = useState<LocalMessage[]>(
    () => activeSession?.messages ?? [],
  );
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const { requireAuth, promptSignIn } = useSignInPrompt();
  const { applyUsage, usage } = useUsage();

  // Lives here (not in the composer) because the header and the prompts use
  // it too. It survives the moment a brand-new chat's first message completes
  // and router.replace below gives it its real ?session= id, so follow-up
  // messages ("summarize", "what else does it say") keep using the document
  // without re-attaching.
  const [groundedDocumentId, setGroundedDocumentId] = useState(
    selectedAttachment?.id ?? "",
  );
  const [groundedDocumentTitle, setGroundedDocumentTitle] = useState(
    selectedAttachment?.title ?? "",
  );
  // Separate from the grounding above: grounding persists across sends so
  // follow-ups stay attached, while the visible chip clears on every send.
  const [attachmentChipVisible, setAttachmentChipVisible] = useState(
    Boolean(selectedAttachment),
  );
  // Counts the chats opened on this page. A new chat that gets its real id is
  // still the same one, so this, unlike the address, says which chat the
  // student is in. It is the composer's `key`: a PDF being sent carries on when
  // the first message is answered, and stops when another chat is opened.
  const [conversation, setConversation] = useState(0);
  const [autoAssigned, setAutoAssigned] = useState<{ conversation: number; sessionId: string } | null>(null);

  if (viewKey !== trackedViewKey) {
    setTrackedViewKey(viewKey);
    setLocalMessages(activeSession?.messages ?? []);
    setSendError(null);

    if (requestedSessionId !== autoAssigned?.sessionId || autoAssigned?.conversation !== conversation) {
      // A genuine navigation to a different conversation (or a fresh blank
      // chat) — reset grounding. If both DO match, this viewKey change was
      // just our own router.replace right after creating a new session from
      // the first message, so grounding is deliberately left alone.
      setConversation(conversation + 1);
      setGroundedDocumentId(selectedAttachment?.id ?? "");
      setGroundedDocumentTitle(selectedAttachment?.title ?? "");
      setAttachmentChipVisible(Boolean(selectedAttachment));
    }
  }

  const activeSessionId = activeSession?.id;

  const optionMap = useMemo(
    () => new Map(attachmentOptions.map((option) => [option.id, option])),
    [attachmentOptions],
  );

  function toContextDocument(
    option: StudyPartnerAttachmentOption | undefined | null,
  ): StudyContextDocument | null {
    if (!option) {
      return null;
    }

    return {
      id: option.id,
      title: option.title,
      sourceType: option.sourceType,
      resources: option.resources,
    };
  }

  // What the NEXT message will actually be grounded in — never what the
  // conversation once used. A header that claimed a document the following
  // turn would not read from would be worse than no header at all.
  const contextDocument = toContextDocument(optionMap.get(groundedDocumentId));

  // Shown only as an offer to reattach, and only when it is not already the
  // live context.
  const previousDocument =
    !contextDocument && activeSession?.document
      ? toContextDocument(optionMap.get(activeSession.document.id))
      : null;

  const handleAttachmentChange = useCallback((id: string, title: string) => {
    setGroundedDocumentId(id);
    setGroundedDocumentTitle(title);
    setAttachmentChipVisible(Boolean(id));
  }, []);

  const handleDetach = useCallback(() => {
    handleAttachmentChange("", "");
  }, [handleAttachmentChange]);

  const handleReattach = useCallback(
    (document: StudyContextDocument) => {
      handleAttachmentChange(document.id, document.title);
    },
    [handleAttachmentChange],
  );

  const composerRef = useRef<StudyPartnerComposerHandle>(null);

  // The composer attaches one document at a time, so a multi-file drop takes
  // the first rather than queueing the rest somewhere the user cannot see.
  const handleDropFiles = useCallback((files: File[]) => {
    composerRef.current?.submitFile(files[0]);
  }, []);

  const { isDraggingOver, dragHandlers } = useFileDragAndDrop({
    onDropFiles: handleDropFiles,
  });

  const handleAskAboutReplySelection = useCallback((selectedText: string) => {
    fillComposerPrompt(buildReplySelectionPrompt(selectedText));
  }, []);

  const handleSendMessage = useCallback(
    async ({
      message,
      documentId,
      documentTitle,
    }: {
      message: string;
      documentId: string;
      documentTitle: string | null;
    }) => {
      if (!requireAuth()) {
        return;
      }

      setSendError(null);
      setSending(true);
      // The document stays grounded for follow-ups; only the chip goes away.
      setAttachmentChipVisible(false);

      const userMessageId = `local-user-${Date.now()}`;
      const assistantMessageId = `local-assistant-${Date.now()}`;

      setLocalMessages((previous) => [
        ...previous,
        {
          id: userMessageId,
          role: "USER",
          content: message,
          createdAt: new Date(),
          attachedDocumentTitle: documentTitle,
        },
        { id: assistantMessageId, role: "ASSISTANT", content: "", createdAt: new Date() },
      ]);

      let receivedAnyChunk = false;

      try {
        let doneEvent: Extract<StudyPartnerStreamEvent, { type: "done" }> | null = null;

        for await (const event of streamStudyPartnerMessage({
          message,
          sessionId: activeSessionId ?? "",
          documentId,
        })) {
          if (event.type === "chunk") {
            receivedAnyChunk = true;
            setLocalMessages((previous) =>
              previous.map((existing) =>
                existing.id === assistantMessageId
                  ? { ...existing, content: existing.content + event.text }
                  : existing,
              ),
            );
          } else if (event.type === "meta") {
            // Arrives before the first chunk, so the badge is visible for the
            // whole stream, and again later if another model turns out to be
            // answering.
            setLocalMessages((previous) =>
              previous.map((existing) =>
                existing.id === assistantMessageId
                  ? {
                      ...existing,
                      provider: event.provider,
                      model: event.model,
                      degradedGrounding: event.degradedGrounding,
                    }
                  : existing,
              ),
            );
          } else if (event.type === "quiz_offer") {
            setLocalMessages((previous) =>
              previous.map((existing) =>
                existing.id === assistantMessageId
                  ? { ...existing, quizOffer: event.offer }
                  : existing,
              ),
            );
          } else if (event.type === "usage") {
            // The turn has been charged. Applying it here means the meter
            // moves as the reply lands, with no extra request.
            applyUsage(event.usage);
          } else if (event.type === "done") {
            doneEvent = event;
            setLocalMessages((previous) =>
              previous.map((existing) =>
                existing.id === assistantMessageId
                  ? { ...existing, savedId: event.messageId }
                  : existing,
              ),
            );
          }
        }

        if (doneEvent && !activeSessionId) {
          setAutoAssigned({ conversation, sessionId: doneEvent.sessionId });
          router.replace(`/study-partner?session=${doneEvent.sessionId}`, { scroll: false });
          // replace() only swaps search params, which does not re-run the
          // shared layout that renders the sidebar's chat list. Without this
          // the new conversation stays invisible until a manual reload.
          router.refresh();
        } else {
          router.refresh();
        }
      } catch (error) {
        // Reached when a session expires with the tab open, so it gets the
        // prompt rather than a red string the student cannot act on.
        if (error instanceof StudyPartnerAuthError) {
          promptSignIn("Your session ended. Sign in again to keep chatting.");
        } else if (error instanceof StudyPartnerLimitError) {
          // The composer disables itself at the limit, but a tab left open
          // can cross it between renders, so the refusal still has to be
          // explainable here.
          setSendError(error.message);

          if (error.usage) {
            applyUsage(error.usage);
          }
        } else {
          setSendError(
            error instanceof Error
              ? error.message
              : "Study partner reply failed. Try again in a moment.",
          );
        }

        setLocalMessages((previous) => {
          if (receivedAnyChunk) {
            return previous.map((existing) =>
              existing.id === userMessageId || existing.id === assistantMessageId
                ? { ...existing, brokenOff: true }
                : existing,
            );
          }

          return previous.filter(
            (existing) => existing.id !== userMessageId && existing.id !== assistantMessageId,
          );
        });

        // The failed turn is rolled out of the thread above, so without this
        // the student's typed question is gone with it. A half-streamed reply
        // is kept, so only the fully-failed case is restored.
        if (!receivedAnyChunk) {
          composerRef.current?.restoreDraft(message);
        }
      } finally {
        setSending(false);
      }
    },
    [activeSessionId, conversation, router, requireAuth, promptSignIn, applyUsage],
  );

  const sendPrompt = useCallback(
    (prompt: string) => {
      void handleSendMessage({
        message: prompt,
        documentId: groundedDocumentId,
        documentTitle: groundedDocumentId ? groundedDocumentTitle : null,
      });
    },
    [handleSendMessage, groundedDocumentId, groundedDocumentTitle],
  );

  const launchToken = searchParams.get("launch");
  useEffect(() => {
    if (!launchToken || requestedSessionId || requestedDocumentId) return;

    const timeout = window.setTimeout(() => {
      const message = takeComposerHandoff(launchToken, "/study-partner");
      if (message) {
        void handleSendMessage({ message, documentId: "", documentTitle: null });
      }
    }, 0);
    return () => window.clearTimeout(timeout);
  }, [handleSendMessage, launchToken, requestedDocumentId, requestedSessionId]);

  const hasMessages = localMessages.length > 0;

  // What the next message can cost, with the messages of this visit. A turn
  // that broke off may or may not be in the saved chat, so the dearer counts.
  const thread = useMadeQuizzes(localMessages);
  const attachedSize = groundedDocumentId ? optionMap.get(groundedDocumentId)?.chatSize : null;
  const allowanceCredits = usage?.allowanceCredits;
  const { messagePrice, tooLong } = useMemo(() => {
    if (!messageProvider) return {};
    // A PDF that was just uploaded isn't in the list until the page refreshes.
    if (attachedSize === undefined) return { messagePrice: null };

    const sizes = {
      provider: messageProvider,
      historyChars: Math.max(
        recentMessagesChars(thread),
        recentMessagesChars(thread.filter((message) => !message.brokenOff)),
      ),
      document: attachedSize,
    };

    return { messagePrice: chatMessagePrice(sizes), tooLong: tooLongLine(sizes, allowanceCredits) };
  }, [messageProvider, attachedSize, thread, allowanceCredits]);

  const composer = (
    <StudyPartnerComposer
      key={conversation}
      ref={composerRef}
      variant="immersive"
      returnTo="study-partner"
      allowDocumentSelection
      groundedDocumentId={groundedDocumentId}
      groundedDocumentTitle={groundedDocumentTitle}
      attachmentChipVisible={attachmentChipVisible}
      onAttachmentChange={handleAttachmentChange}
      attachmentOptions={attachmentOptions.map((document) => ({
        id: document.id,
        title: document.title,
        origin: document.origin,
      }))}
      onSendMessage={handleSendMessage}
      sending={sending}
      sendError={sendError}
      messagePrice={messagePrice}
      tooLong={tooLong}
      placeholder={
        contextDocument
          ? "Ask about this document…"
          : hasMessages
            ? "Ask a follow-up…"
            : "Ask anything…"
      }
    />
  );

  return (
    <div {...dragHandlers} className="relative flex min-h-0 flex-1 flex-col">
      <FileDropOverlay
        active={isDraggingOver}
        title="Drop your PDF to attach it"
        description={`Release to attach it to this conversation. ${PRIVATE_DETAILS_TEXT}`}
      />

      <StudyContextHeader
        title={activeSession?.title}
        document={contextDocument}
        previousDocument={previousDocument}
        disabled={sending}
        onDetach={handleDetach}
        onAttach={openAttachmentMenu}
        onReattach={handleReattach}
      />

      {/*
        One column across both states, with the composer pinned to the same
        slot in it. Swapping between two separate layouts would unmount and
        remount the composer the moment a conversation starts — or ends,
        which is what a first message that fails does — taking the restored
        draft with it.

        Empty, the auto margins above and below collapse the free space
        evenly and the whole group reads as one centred block. In
        conversation, the thread takes the space instead and the composer
        settles at the bottom. Auto margins rather than justify-center: a
        centred flex child whose content outgrows a short viewport has its
        top clipped and unreachable.
      */}
      <div
        className={[
          "study-partner-scrollbar flex min-h-0 flex-1 flex-col px-4 lg:px-6",
          hasMessages ? "overflow-hidden" : "overflow-y-auto py-8",
        ].join(" ")}
      >
        <div className={hasMessages ? "min-h-0 flex-1" : "mt-auto"}>
          {hasMessages ? (
            <StudyPartnerMessageThread
              variant="immersive"
              // Not passed at all when the setting is off: the thread already
              // renders the pill only for a caller that hands it a handler.
              onAskAboutSelection={
                askAboutSelection ? handleAskAboutReplySelection : undefined
              }
              preferredProvider={preferredProvider}
              streaming={sending}
              messages={localMessages}
            />
          ) : (
            <div className="mx-auto max-w-[700px] pb-6 text-center">
              <h2 className="text-balance text-title font-semibold text-foreground">
                {contextDocument
                  ? `Ask about ${contextDocument.title}`
                  : "Ask anything you're studying"}
              </h2>
              <p className="mx-auto mt-2 max-w-md text-balance text-ui text-muted">
                {contextDocument
                  ? "Answers come from this document and nothing else."
                  : "Answers come from general knowledge until you attach a document."}
              </p>
            </div>
          )}
        </div>

        <div className={hasMessages ? "pb-5 pt-4" : undefined}>
          {composer}
          <p className="mx-auto mt-1.5 max-w-[700px] text-balance text-center text-label text-faint">
            {contextDocument
              ? `Answers come from ${contextDocument.title}.`
              : "Answers come from general knowledge. Attach a document to get answers grounded in your own material."}
          </p>
        </div>

        <div className={hasMessages ? undefined : "mb-auto"}>
          {hasMessages ? null : (
            <div className="mx-auto mt-8 w-full max-w-[700px] border-t border-border pt-6">
              <StudyIntentPrompts
                mode={contextDocument ? "grounded" : "open"}
                onSend={sendPrompt}
                onPrefill={fillComposerPrompt}
                disabled={sending}
              />
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
