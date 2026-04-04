"use client";

import { useMemo } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { StudyPartnerComposer } from "@/app/_components/study-partner/study-partner-composer";
import { StudyPartnerMessageThread } from "@/app/_components/study-partner/study-partner-message-thread";
import { Badge } from "@/app/_components/ui/badge";
import type {
  StudyPartnerAttachmentOption,
  StudyPartnerSessionSnapshot,
} from "@/app/_lib/study-partner";

const dateFormatter = new Intl.DateTimeFormat("en-US", {
  dateStyle: "medium",
});

function formatDisplayDate(value: Date | string) {
  return dateFormatter.format(typeof value === "string" ? new Date(value) : value);
}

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

  const newChatActive = !requestedSessionId && !requestedDocumentId;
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

  function openNewChat() {
    if (newChatActive) {
      return;
    }

    window.history.pushState(null, "", "/study-partner");
  }

  function openSession(sessionId: string) {
    if (requestedSessionId === sessionId) {
      return;
    }

    window.history.pushState(null, "", `/study-partner?session=${sessionId}`);
  }

  return (
    <div className="grid min-h-[calc(100vh-10rem)] gap-4 xl:grid-cols-[320px_minmax(0,1fr)]">
      <aside className="study-partner-rail flex min-h-[calc(100vh-10rem)] flex-col overflow-hidden rounded-[34px] border border-border/60 p-4 shadow-[var(--shadow)] backdrop-blur-2xl lg:p-5">
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border/50 pb-4">
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-[0.22em] text-muted">
              Study Partner
            </p>
            <h1 className="mt-3 font-serif text-3xl text-foreground">
              Chat workspace
            </h1>
            <p className="mt-3 max-w-xs text-sm leading-7 text-muted">
              Persistent general and document-attached chats live together here,
              with the mode always explicit.
            </p>
          </div>
          <button
            type="button"
            onClick={openNewChat}
            className={[
              "inline-flex h-11 items-center justify-center rounded-full border px-5 text-sm font-semibold",
              newChatActive
                ? "border-primary/30 bg-primary/12 text-primary"
                : "border-border/70 bg-background/75 text-foreground hover:bg-surface-strong",
            ].join(" ")}
          >
            New chat
          </button>
        </div>

        <div className="mt-4 rounded-[28px] border border-border/60 bg-background/55 px-4 py-4">
          <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-muted">
            Modes
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            <Badge tone="primary">General study mode</Badge>
            <Badge tone="success">Document-attached mode</Badge>
          </div>
          <p className="mt-3 text-sm leading-7 text-muted">
            Stay broad by default. Attach one document only when you want the
            reply grounded in a specific source.
          </p>
        </div>

        <div className="study-partner-scrollbar mt-4 flex-1 overflow-y-auto pr-1">
          {sessions.length === 0 ? (
            <div className="rounded-[28px] border border-dashed border-border/70 bg-background/55 px-4 py-5 text-sm leading-7 text-muted">
              No saved conversations yet. Start a general chat or attach one of
              your documents to begin a grounded study thread.
            </div>
          ) : (
            <div className="grid gap-2">
              {sessions.map((session) => {
                const latestMessage = session.messages.at(-1);
                const active = activeSession?.id === session.id;

                return (
                  <button
                    key={session.id}
                    type="button"
                    onClick={() => openSession(session.id)}
                    className={[
                      "rounded-[26px] border px-4 py-4 text-left transition-transform",
                      active
                        ? "border-primary/30 bg-primary/12 shadow-[0_18px_42px_rgba(0,0,0,0.12)]"
                        : "border-border/60 bg-background/58 hover:-translate-y-0.5 hover:border-primary/15 hover:bg-surface-strong/75",
                    ].join(" ")}
                  >
                    <div className="flex items-start gap-3">
                      <div
                        className={[
                          "mt-1 h-2.5 w-2.5 rounded-full",
                          session.document ? "bg-success" : "bg-primary",
                        ].join(" ")}
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-start justify-between gap-3">
                          <p className="line-clamp-1 text-sm font-semibold text-foreground">
                            {session.title}
                          </p>
                          <span className="shrink-0 text-[11px] uppercase tracking-[0.16em] text-muted">
                            {formatDisplayDate(session.updatedAt)}
                          </span>
                        </div>
                        <p className="mt-2 text-[11px] font-semibold uppercase tracking-[0.18em] text-muted">
                          {session.document ? "Document-attached" : "General"}
                        </p>
                        <p className="mt-2 line-clamp-2 text-sm leading-6 text-muted">
                          {session.document
                            ? `Attached to ${session.document.title}`
                            : latestMessage?.content ??
                              "General study conversation with no document attached."}
                        </p>
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        <div className="mt-4 rounded-[28px] border border-border/60 bg-background/55 px-4 py-4">
          <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-muted">
            Source tools
          </p>
          <p className="mt-3 text-sm leading-7 text-muted">
            Need to switch into a source-first workflow before chatting?
          </p>
          <Link
            href="/documents"
            className="mt-4 inline-flex h-11 items-center justify-center rounded-full border border-border/70 bg-surface px-5 text-sm font-semibold text-foreground hover:bg-surface-strong"
          >
            Browse documents
          </Link>
        </div>
      </aside>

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
    </div>
  );
}
