"use client";

import { useMemo } from "react";
import { useSearchParams } from "next/navigation";
import { StudyPartnerComposer } from "@/app/_components/study-partner/study-partner-composer";
import { StudyPartnerMessageThread } from "@/app/_components/study-partner/study-partner-message-thread";
import { Badge } from "@/app/_components/ui/badge";
import type {
  StudyPartnerAttachmentOption,
  StudyPartnerSessionSnapshot,
} from "@/app/_lib/study-partner";

type StudyPartnerWorkspaceProps = {
  sessions: StudyPartnerSessionSnapshot[];
  attachmentOptions: StudyPartnerAttachmentOption[];
};

export function StudyPartnerWorkspace({
  sessions,
  attachmentOptions,
}: StudyPartnerWorkspaceProps) {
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

  const selectedAttachment =
    attachmentOptions.find((document) => document.id === activeSession?.documentId) ??
    attachmentOptions.find((document) => document.id === requestedDocumentId) ??
    null;

  const chatTitle = activeSession
    ? activeSession.title
    : selectedAttachment
      ? `New chat with ${selectedAttachment.title}`
      : "A dedicated workspace for steady study conversations";

  const chatDescription = activeSession
    ? activeSession.document
      ? "This conversation is explicitly grounded in the attached document. Switch attachments only when you want the next message to change context."
      : "Continue the current general study conversation or attach a document before your next message when you want a grounded reply."
    : selectedAttachment
      ? "The next message will start a new conversation with this document attached as explicit source context."
      : "Start in general study mode for broad help, or attach a document when you want the reply grounded in one source.";

  return (
    <div className="study-partner-stage flex min-h-[calc(100vh-10rem)] flex-col overflow-hidden rounded-[38px] border border-border/60 shadow-[var(--shadow)] backdrop-blur-2xl">
        <header className="border-b border-border/50 px-5 py-5 lg:px-8 lg:py-6">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-[0.22em] text-muted">
                {activeSession?.document
                  ? "Document-attached mode"
                  : "General study mode"}
              </p>
              <h2 className="mt-4 max-w-4xl font-serif text-3xl leading-tight text-foreground lg:text-4xl">
                {chatTitle}
              </h2>
              <p className="mt-4 max-w-3xl text-sm leading-8 text-muted lg:text-base">
                {chatDescription}
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <Badge tone={activeSession?.document ? "success" : "primary"}>
                {activeSession?.document
                  ? "Document-attached mode"
                  : "General study mode"}
              </Badge>
              {selectedAttachment ? (
                <Badge tone="neutral">{selectedAttachment.title}</Badge>
              ) : null}
            </div>
          </div>
        </header>

        <div className="flex min-h-0 flex-1 flex-col px-4 pb-4 pt-4 lg:px-8 lg:pb-8 lg:pt-6">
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
              emptyTitle={
                selectedAttachment
                  ? `What do you want to understand about ${selectedAttachment.title}?`
                  : "What do you want to study today?"
              }
              emptyDescription={
                selectedAttachment
                  ? "The next message will create a new conversation with this document attached as explicit source context."
                  : "Ask for explanations, comparisons, study plans, or broader exam help without attaching a document."
              }
              messages={
                activeSession
                  ? activeSession.messages.map((message) => ({
                      ...message,
                      role: message.role,
                    }))
                  : []
              }
            />
          </div>

          <div className="mt-5 lg:mt-6">
            <StudyPartnerComposer
              key={requestedSessionId ?? `new:${requestedDocumentId ?? "general"}`}
              variant="immersive"
              sessionId={activeSession?.id}
              returnTo="study-partner"
              allowDocumentSelection
              selectedDocumentId={selectedAttachment?.id}
              attachmentOptions={attachmentOptions.map((document) => ({
                id: document.id,
                title: document.title,
              }))}
              placeholder={
                selectedAttachment
                  ? `Ask about ${selectedAttachment.title} or continue the grounded conversation.`
                  : "Ask a general study question or attach a document for grounded help."
              }
            />
          </div>
        </div>
      </div>
  );
}

