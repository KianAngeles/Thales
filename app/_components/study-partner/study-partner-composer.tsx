"use client";

import { useActionState, useEffect, useImperativeHandle, useRef, useState } from "react";
import type { Ref, SVGProps } from "react";
import {
  sendStudyPartnerMessageAction,
  type StudyPartnerFormState,
} from "@/app/_actions/study-partner";
import {
  uploadPdfForComposerAction,
  type ComposerUploadState,
} from "@/app/_actions/uploads";
import { Button } from "@/app/_components/ui/button";
import { Textarea } from "@/app/_components/ui/textarea";

function PlusIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" {...props}>
      <path
        d="M12 5v14M5 12h14"
        stroke="currentColor"
        strokeWidth="1.7"
        strokeLinecap="round"
      />
    </svg>
  );
}

function UploadIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" {...props}>
      <path
        d="M12 15V4M8 8l4-4 4 4M5 15v3a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-3"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function SendIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" {...props}>
      <path
        d="M5 12h14M13 6l6 6-6 6"
        stroke="currentColor"
        strokeWidth="1.7"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function SpinnerIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" {...props}>
      <circle cx="12" cy="12" r="9" stroke="currentColor" strokeWidth="2" strokeOpacity="0.25" />
      <path d="M21 12a9 9 0 0 0-9-9" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}

function AttachmentChipIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" {...props}>
      <path
        d="M7 3.5h6.5L18 8v12a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V4.5A1 1 0 0 1 7 3.5Z"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
      <path d="M13.5 3.5V8H18" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />
    </svg>
  );
}

function XIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" {...props}>
      <path d="M6 6l12 12M18 6L6 18" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
    </svg>
  );
}

const TEXTAREA_MAX_HEIGHT = 200;

export type StudyPartnerComposerHandle = {
  submitFile: (file: File) => void;
};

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
  onSendMessage?: (input: { message: string; documentId: string }) => void;
  sending?: boolean;
  sendError?: string | null;
  ref?: Ref<StudyPartnerComposerHandle>;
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
  onSendMessage,
  sending = false,
  sendError = null,
  ref,
}: StudyPartnerComposerProps) {
  const [state, formAction, pending] = useActionState<
    StudyPartnerFormState,
    FormData
  >(sendStudyPartnerMessageAction, {});
  const [uploadState, uploadAction, uploading] = useActionState<
    ComposerUploadState,
    FormData
  >(uploadPdfForComposerAction, {});

  const [open, setOpen] = useState(false);
  const [localOptions, setLocalOptions] = useState(attachmentOptions);
  const [selectedId, setSelectedId] = useState(selectedDocumentId ?? "");

  const containerRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const uploadFormRef = useRef<HTMLFormElement>(null);

  useImperativeHandle(ref, () => ({
    submitFile(file: File) {
      if (!fileInputRef.current || !uploadFormRef.current) {
        return;
      }

      const dataTransfer = new DataTransfer();
      dataTransfer.items.add(file);
      fileInputRef.current.files = dataTransfer.files;
      uploadFormRef.current.requestSubmit();
    },
  }));

  useEffect(() => {
    if (!open) {
      return;
    }

    function handlePointerDown(event: MouseEvent) {
      if (!containerRef.current?.contains(event.target as Node)) {
        setOpen(false);
      }
    }

    document.addEventListener("mousedown", handlePointerDown);

    return () => document.removeEventListener("mousedown", handlePointerDown);
  }, [open]);

  const [handledUploadState, setHandledUploadState] = useState(uploadState);

  if (uploadState !== handledUploadState) {
    setHandledUploadState(uploadState);

    if (uploadState.document) {
      const uploaded = uploadState.document;
      setLocalOptions((previous) => [
        uploaded,
        ...previous.filter((document) => document.id !== uploaded.id),
      ]);
      setSelectedId(uploaded.id);
      setOpen(false);
    }
  }

  function selectDocument(id: string) {
    setSelectedId(id);
    setOpen(false);
  }

  const attachedDocument = selectedId
    ? localOptions.find((document) => document.id === selectedId)
    : undefined;

  function handleSendSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();

    const form = event.currentTarget;
    const formData = new FormData(form);
    const message = String(formData.get("message") ?? "").trim();

    if (!message || sending) {
      return;
    }

    onSendMessage?.({ message, documentId: selectedId });
    form.reset();

    const textarea = form.querySelector<HTMLTextAreaElement>('textarea[name="message"]');

    if (textarea) {
      textarea.style.height = "";
      textarea.style.overflowY = "";
    }
  }

  function handleTextareaKeyDown(event: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      event.currentTarget.form?.requestSubmit();
    }
  }

  function handleTextareaInput(event: React.FormEvent<HTMLTextAreaElement>) {
    const textarea = event.currentTarget;
    textarea.style.height = "0px";
    const nextHeight = Math.min(textarea.scrollHeight, TEXTAREA_MAX_HEIGHT);
    textarea.style.height = `${nextHeight}px`;
    textarea.style.overflowY = textarea.scrollHeight > TEXTAREA_MAX_HEIGHT ? "auto" : "hidden";
  }

  if (variant === "immersive") {
    return (
      <div ref={containerRef} className="relative mx-auto w-full max-w-3xl">
        {sendError ? (
          <div className="mb-3 rounded-2xl border border-error/15 bg-error/10 px-4 py-3 text-sm text-error">
            {sendError}
          </div>
        ) : null}

        {allowDocumentSelection && open ? (
          <div
            role="menu"
            className="absolute bottom-full left-0 z-20 mb-2 w-72 rounded-2xl border border-border/70 bg-surface p-1.5 shadow-[var(--shadow)]"
          >
            <button
              type="button"
              role="menuitem"
              onClick={() => selectDocument("")}
              className="flex w-full items-center rounded-xl px-3 py-2.5 text-left text-sm font-medium text-foreground hover:bg-surface-strong"
            >
              No document attached
            </button>

            {localOptions.length > 0 ? (
              <div className="max-h-40 overflow-y-auto">
                {localOptions.map((document) => (
                  <button
                    key={document.id}
                    type="button"
                    role="menuitem"
                    onClick={() => selectDocument(document.id)}
                    className="flex w-full items-center truncate rounded-xl px-3 py-2.5 text-left text-sm font-medium text-foreground hover:bg-surface-strong"
                  >
                    {document.title}
                  </button>
                ))}
              </div>
            ) : null}

            <div className="my-1 border-t border-border/60" />

            <button
              type="button"
              role="menuitem"
              disabled={uploading}
              onClick={() => fileInputRef.current?.click()}
              className="flex w-full items-center gap-2 rounded-xl px-3 py-2.5 text-left text-sm font-medium text-primary hover:bg-surface-strong disabled:cursor-not-allowed disabled:opacity-60"
            >
              {uploading ? (
                <SpinnerIcon className="size-4 shrink-0 animate-spin" />
              ) : (
                <UploadIcon className="size-4 shrink-0" />
              )}
              {uploading ? "Uploading..." : "Upload a new PDF"}
            </button>

            {uploadState.message ? (
              <p className="px-3 pt-1.5 text-xs leading-5 text-error">{uploadState.message}</p>
            ) : null}
          </div>
        ) : null}

        <form
          onSubmit={handleSendSubmit}
          className="flex items-center gap-1 rounded-full border border-border/60 bg-surface/85 py-1.5 pl-1.5 pr-2 shadow-[0_18px_50px_rgba(0,0,0,0.14)] backdrop-blur-2xl"
        >
          {allowDocumentSelection ? (
            <button
              type="button"
              id="study-partner-attach-trigger"
              aria-haspopup="menu"
              aria-expanded={open}
              onClick={() => setOpen((value) => !value)}
              className="flex size-8 shrink-0 items-center justify-center rounded-full hover:bg-surface-strong"
            >
              <PlusIcon className="size-4 shrink-0 text-muted" />
            </button>
          ) : null}

          {attachedDocument ? (
            <span
              title={attachedDocument.title}
              className="flex max-w-[9rem] shrink-0 items-center gap-1.5 rounded-full bg-primary/10 py-1 pl-2.5 pr-1.5 text-xs font-medium text-primary"
            >
              <AttachmentChipIcon className="size-3.5 shrink-0" />
              <span className="truncate">{attachedDocument.title}</span>
              <button
                type="button"
                onClick={() => selectDocument("")}
                aria-label={`Remove ${attachedDocument.title} attachment`}
                className="flex size-4 shrink-0 items-center justify-center rounded-full text-primary/70 hover:bg-primary/15 hover:text-primary"
              >
                <XIcon className="size-2.5" />
              </button>
            </span>
          ) : null}

          <Textarea
            id="study-partner-message-input"
            name="message"
            rows={1}
            placeholder={placeholder}
            onKeyDown={handleTextareaKeyDown}
            onInput={handleTextareaInput}
            className="flex-1 resize-none bg-transparent px-1.5 py-1.5 text-sm leading-6"
            style={{ minHeight: 0, border: "none", boxShadow: "none", outline: "none" }}
            required
          />

          <button
            type="submit"
            disabled={sending}
            aria-label={sending ? "Sending message" : "Send message"}
            className="flex size-9 shrink-0 items-center justify-center rounded-full bg-primary text-white transition hover:bg-primary-strong disabled:cursor-not-allowed disabled:opacity-55"
          >
            {sending ? (
              <SpinnerIcon className="size-4 animate-spin" />
            ) : (
              <SendIcon className="size-4" />
            )}
          </button>
        </form>

        {allowDocumentSelection ? (
          <form ref={uploadFormRef} action={uploadAction} className="hidden">
            <input
              ref={fileInputRef}
              type="file"
              name="file"
              accept="application/pdf,.pdf"
              onChange={() => uploadFormRef.current?.requestSubmit()}
            />
          </form>
        ) : null}
      </div>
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
