"use client";

import { useActionState } from "react";
import {
  sendStudyPartnerMessageAction,
  type StudyPartnerFormState,
} from "@/app/_actions/study-partner";
import { Button } from "@/app/_components/ui/button";
import { Textarea } from "@/app/_components/ui/textarea";

type StudyPartnerComposerProps = {
  sessionId?: string;
  returnTo: "study-partner" | "document";
  returnDocumentId?: string;
  allowDocumentSelection?: boolean;
  selectedDocumentId?: string;
  variant?: "default" | "immersive";
  attachmentOptions?: Array<{
    id: string;
    title: string;
  }>;
  placeholder?: string;
};

export function StudyPartnerComposer({
  sessionId,
  returnTo,
  returnDocumentId,
  allowDocumentSelection = true,
  selectedDocumentId,
  variant = "default",
  attachmentOptions = [],
  placeholder = "Ask a study question, request an explanation, or continue the conversation.",
}: StudyPartnerComposerProps) {
  const [state, formAction, pending] = useActionState<
    StudyPartnerFormState,
    FormData
  >(sendStudyPartnerMessageAction, {});

  if (variant === "immersive") {
    return (
      <form
        action={formAction}
        className="rounded-[32px] border border-border/60 bg-surface/78 p-4 shadow-[0_20px_60px_rgba(0,0,0,0.16)] backdrop-blur-2xl lg:p-5"
      >
        <input type="hidden" name="sessionId" value={sessionId ?? ""} />
        <input type="hidden" name="returnTo" value={returnTo} />
        <input
          type="hidden"
          name="returnDocumentId"
          value={returnDocumentId ?? ""}
        />

        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-[0.22em] text-muted">
              Conversation context
            </p>
            <p className="mt-2 max-w-2xl text-sm leading-7 text-muted">
              {allowDocumentSelection
                ? "Start in general study mode or attach one document when you want the reply grounded in a specific source."
                : "This thread stays attached to the current document, so replies remain grounded in that source."}
            </p>
          </div>

          {allowDocumentSelection ? (
            <label className="grid min-w-[240px] gap-2 text-sm text-muted">
              <span className="text-[11px] font-semibold uppercase tracking-[0.18em]">
                Attachment
              </span>
              <select
                name="documentId"
                defaultValue={selectedDocumentId ?? ""}
                className="h-12 rounded-full border border-border/70 bg-background/80 px-4 text-sm text-foreground outline-none focus:border-primary focus:ring-4 focus:ring-ring"
              >
                <option value="">No document attached</option>
                {attachmentOptions.map((document) => (
                  <option key={document.id} value={document.id}>
                    {document.title}
                  </option>
                ))}
              </select>
            </label>
          ) : (
            <input type="hidden" name="documentId" value={selectedDocumentId ?? ""} />
          )}
        </div>

        {state.message ? (
          <div className="mt-4 rounded-[24px] border border-error/15 bg-error/10 px-4 py-3 text-sm text-error">
            {state.message}
          </div>
        ) : null}

        <div className="mt-4">
          <Textarea
            name="message"
            rows={4}
            placeholder={placeholder}
            className="min-h-[132px] rounded-[28px] border-border/70 bg-background/78 px-5 py-4 text-[15px] leading-8"
            required
          />
        </div>

        <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
          <p className="text-xs uppercase tracking-[0.16em] text-muted">
            {allowDocumentSelection
              ? "General by default. Attach explicitly when you want grounded help."
              : "Grounded document mode stays explicit in this conversation."}
          </p>
          <Button type="submit" size="lg" disabled={pending}>
            {pending ? "Sending message..." : "Send message"}
          </Button>
        </div>
      </form>
    );
  }

  return (
    <form action={formAction} className="space-y-4">
      <input type="hidden" name="sessionId" value={sessionId ?? ""} />
      <input type="hidden" name="returnTo" value={returnTo} />
      <input type="hidden" name="returnDocumentId" value={returnDocumentId ?? ""} />

      {allowDocumentSelection ? (
        <label className="grid gap-2 text-sm text-muted">
          <span className="font-semibold text-foreground">Optional document attachment</span>
          <select
            name="documentId"
            defaultValue={selectedDocumentId ?? ""}
            className="h-12 rounded-[20px] border border-border bg-surface px-4 text-sm text-foreground outline-none focus:border-primary focus:ring-4 focus:ring-ring"
          >
            <option value="">No document attached</option>
            {attachmentOptions.map((document) => (
              <option key={document.id} value={document.id}>
                {document.title}
              </option>
            ))}
          </select>
        </label>
      ) : (
        <input type="hidden" name="documentId" value={selectedDocumentId ?? ""} />
      )}

      {state.message ? (
        <div className="rounded-2xl border border-error/15 bg-error/10 px-4 py-3 text-sm text-error">
          {state.message}
        </div>
      ) : null}

      <label className="grid gap-2 text-sm text-muted">
        <span className="font-semibold text-foreground">Message</span>
        <Textarea
          name="message"
          rows={6}
          placeholder={placeholder}
          className="min-h-[160px]"
          required
        />
      </label>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-xs uppercase tracking-[0.16em] text-muted">
          {allowDocumentSelection
            ? "General mode by default. Attach a document to ground the reply."
            : "This message will stay attached to the current document."}
        </p>
        <Button type="submit" size="lg" disabled={pending}>
          {pending ? "Sending message..." : "Send message"}
        </Button>
      </div>
    </form>
  );
}
