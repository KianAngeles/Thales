"use client";

import { useCallback, useMemo, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import type { SVGProps } from "react";
import {
  StudyPartnerComposer,
  type StudyPartnerComposerHandle,
} from "@/app/_components/study-partner/study-partner-composer";
import { StudyPartnerMessageThread } from "@/app/_components/study-partner/study-partner-message-thread";
import { FileDropOverlay } from "@/app/_components/ui/file-drop-overlay";
import { useFileDragAndDrop } from "@/app/_lib/hooks/use-file-drag-and-drop";
import type {
  StudyPartnerAttachmentOption,
  StudyPartnerSessionSnapshot,
} from "@/app/_lib/study-partner";

function AttachIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" {...props}>
      <path
        d="M14.5 8.5 9 14a2.5 2.5 0 1 0 3.5 3.5l6-6a4 4 0 1 0-5.5-5.5L7 12"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function SummarizeIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" {...props}>
      <path
        d="M5 7h14M5 12h10M5 17h7"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
    </svg>
  );
}

function PlanIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" {...props}>
      <rect x="4" y="5" width="16" height="15" rx="2" stroke="currentColor" strokeWidth="1.5" />
      <path d="M4 9.5h16M8 3v4M16 3v4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  );
}

function fillComposerPrompt(text: string) {
  const input = document.getElementById("study-partner-message-input");

  if (input instanceof HTMLTextAreaElement) {
    input.value = text;
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.focus();
    input.setSelectionRange(text.length, text.length);
  }
}

const suggestionRowClassName =
  "flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-sm text-muted hover:bg-surface-strong hover:text-foreground";

type LocalMessage = {
  id: string;
  role: "USER" | "ASSISTANT";
  content: string;
  createdAt: Date | string;
  attachedDocumentTitle?: string | null;
  model?: string | null;
  provider?: string | null;
  degradedGrounding?: boolean;
};

type StreamEvent =
  | { type: "chunk"; text: string }
  | { type: "meta"; provider: string; model: string; degradedGrounding: boolean }
  | { type: "done"; sessionId: string; sessionTitle: string; documentId: string | null; documentTitle: string | null }
  | { type: "error"; message: string };

type StudyPartnerWorkspaceProps = {
  sessions: StudyPartnerSessionSnapshot[];
  attachmentOptions: StudyPartnerAttachmentOption[];
};

export function StudyPartnerWorkspace({
  sessions,
  attachmentOptions,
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

  // Lives here (not in the composer) because the composer remounts the
  // instant a brand-new chat's first message completes — router.replace
  // below assigns the session its real ?session= id, which changes the
  // composer's `key`. Grounding state needs to survive that remount so
  // follow-up messages ("summarize", "what else does it say") keep using
  // the document without re-attaching.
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
  const autoAssignedSessionIdRef = useRef<string | null>(null);

  if (viewKey !== trackedViewKey) {
    setTrackedViewKey(viewKey);
    setLocalMessages(activeSession?.messages ?? []);
    setSendError(null);

    if (requestedSessionId !== autoAssignedSessionIdRef.current) {
      // A genuine navigation to a different conversation (or a fresh blank
      // chat) — reset grounding. If requestedSessionId DOES match the ref,
      // this viewKey change was just our own router.replace right after
      // creating a new session from the first message, so grounding is
      // deliberately left alone.
      setGroundedDocumentId(selectedAttachment?.id ?? "");
      setGroundedDocumentTitle(selectedAttachment?.title ?? "");
      setAttachmentChipVisible(Boolean(selectedAttachment));
    }
  }

  const activeSessionId = activeSession?.id;

  const handleAttachmentChange = useCallback((id: string, title: string) => {
    setGroundedDocumentId(id);
    setGroundedDocumentTitle(title);
    setAttachmentChipVisible(Boolean(id));
  }, []);

  const composerRef = useRef<StudyPartnerComposerHandle>(null);

  const handleDropFile = useCallback((file: File) => {
    composerRef.current?.submitFile(file);
  }, []);

  const { isDraggingOver, dragHandlers } = useFileDragAndDrop({
    onDropFile: handleDropFile,
  });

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
        const response = await fetch("/api/study-partner/messages", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            message,
            sessionId: activeSessionId ?? "",
            documentId,
          }),
        });

        if (!response.ok || !response.body) {
          const payload = await response.json().catch(() => null);
          throw new Error(
            payload?.message ?? "Study partner reply failed. Try again in a moment.",
          );
        }

        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";
        let doneEvent: Extract<StreamEvent, { type: "done" }> | null = null;

        while (true) {
          const { done, value } = await reader.read();

          if (done) {
            break;
          }

          buffer += decoder.decode(value, { stream: true });

          let newlineIndex = buffer.indexOf("\n");

          while (newlineIndex !== -1) {
            const line = buffer.slice(0, newlineIndex).trim();
            buffer = buffer.slice(newlineIndex + 1);
            newlineIndex = buffer.indexOf("\n");

            if (!line) {
              continue;
            }

            const event = JSON.parse(line) as StreamEvent;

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
              // Arrives before the first chunk, so the badge is visible for
              // the whole stream rather than appearing once it finishes.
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
            } else if (event.type === "error") {
              throw new Error(event.message);
            } else if (event.type === "done") {
              doneEvent = event;
            }
          }
        }

        if (doneEvent && !activeSessionId) {
          autoAssignedSessionIdRef.current = doneEvent.sessionId;
          router.replace(`/study-partner?session=${doneEvent.sessionId}`, { scroll: false });
          // replace() only swaps search params, which does not re-run the
          // shared layout that renders the sidebar's chat list. Without this
          // the new conversation stays invisible until a manual reload.
          router.refresh();
        } else {
          router.refresh();
        }
      } catch (error) {
        setSendError(
          error instanceof Error
            ? error.message
            : "Study partner reply failed. Try again in a moment.",
        );

        setLocalMessages((previous) => {
          if (receivedAnyChunk) {
            return previous;
          }

          return previous.filter(
            (existing) => existing.id !== userMessageId && existing.id !== assistantMessageId,
          );
        });
      } finally {
        setSending(false);
      }
    },
    [activeSessionId, router],
  );

  const hasMessages = localMessages.length > 0;

  const emptyTitle = selectedAttachment
    ? `What do you want to understand about ${selectedAttachment.title}?`
    : "What do you want to study today?";

  const composer = (
    <StudyPartnerComposer
      key={requestedSessionId ?? `new:${requestedDocumentId ?? "general"}`}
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
      placeholder="Ask anything"
    />
  );

  return (
    <div
      {...dragHandlers}
      className="study-partner-stage flex min-h-0 flex-1 flex-col overflow-hidden rounded-[38px] shadow-[var(--shadow)] backdrop-blur-2xl"
    >
      <FileDropOverlay
        active={isDraggingOver}
        title="Drop your PDF to attach it"
        description="Release to attach it to this conversation."
      />

      {hasMessages ? (
        <div className="flex min-h-0 flex-1 flex-col px-4 pb-4 pt-6 lg:px-8 lg:pb-8 lg:pt-8">
          <div className="min-h-0 flex-1">
            <StudyPartnerMessageThread
              variant="immersive"
              modeLabel={
                activeSession?.document
                  ? "Document-attached mode"
                  : "General study mode"
              }
              modeTone={activeSession?.document ? "success" : "primary"}
              attachedDocumentTitle={
                activeSession?.document?.title ?? selectedAttachment?.title
              }
              emptyTitle={emptyTitle}
              emptyDescription="Ask for explanations, comparisons, study plans, or broader exam help without attaching a document."
              messages={localMessages}
            />
          </div>

          <div className="mt-5 lg:mt-6">{composer}</div>
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col items-center justify-center px-4 pb-10 pt-6 text-center lg:px-8">
          <p className="text-xs font-semibold uppercase tracking-[0.22em] text-muted">
            Thales
          </p>
          <h2 className="mt-4 max-w-2xl text-balance font-serif text-4xl leading-tight text-foreground lg:text-5xl">
            {emptyTitle}
          </h2>

          <div className="mt-8 w-full max-w-xl">{composer}</div>

          <div className="mt-2 flex w-full max-w-xl flex-col items-stretch gap-0.5">
            <button
              type="button"
              onClick={() =>
                (
                  document.getElementById(
                    "study-partner-attach-trigger",
                  ) as HTMLButtonElement | null
                )?.click()
              }
              className={suggestionRowClassName}
            >
              <AttachIcon className="size-4 shrink-0" />
              Attach a document
            </button>
            <button
              type="button"
              onClick={() => fillComposerPrompt("Summarize the key points of ")}
              className={suggestionRowClassName}
            >
              <SummarizeIcon className="size-4 shrink-0" />
              Summarize a topic
            </button>
            <button
              type="button"
              onClick={() => fillComposerPrompt("Help me build a study plan for ")}
              className={suggestionRowClassName}
            >
              <PlanIcon className="size-4 shrink-0" />
              Build a study plan
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
