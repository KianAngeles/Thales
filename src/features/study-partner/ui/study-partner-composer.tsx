"use client";

import type { DocumentOrigin } from "@prisma/client";

import { useActionState, useEffect, useImperativeHandle, useRef, useState } from "react";
import type { Ref } from "react";
import {
  sendStudyPartnerMessageAction,
  type StudyPartnerFormState,
} from "@/src/features/study-partner/actions/study-partner";
import {
  uploadPdfForComposerAction,
  type ComposerUploadState,
} from "@/src/features/documents/actions/uploads";
import { AttachmentCard } from "@/src/features/study-partner/ui/attachment-card";
import {
  CheckIcon,
  PlusIcon,
  SendIcon,
  SpinnerIcon,
  UploadIcon,
} from "@/src/features/study-partner/ui/icons";
import { Button } from "@/src/ui/button";
import { Textarea } from "@/src/ui/textarea";
import { maxStudyPartnerMessageCharacters } from "@/src/features/study-partner/domain/message";

const TEXTAREA_MAX_HEIGHT = 200;

function resizeTextarea(textarea: HTMLTextAreaElement) {
  textarea.style.height = "0px";
  const nextHeight = Math.min(textarea.scrollHeight, TEXTAREA_MAX_HEIGHT);
  textarea.style.height = `${nextHeight}px`;
  textarea.style.overflowY =
    textarea.scrollHeight > TEXTAREA_MAX_HEIGHT ? "auto" : "hidden";
}

const menuItemClassName =
  "flex w-full items-center gap-2.5 rounded-xl px-3 py-2.5 text-left text-sm font-medium text-foreground transition-colors hover:bg-surface-strong focus-visible:outline-none focus-visible:bg-surface-strong disabled:cursor-not-allowed disabled:opacity-60";

export type StudyPartnerComposerHandle = {
  submitFile: (file: File) => void;
  /**
   * Puts a message back in the box. A send that fails before any reply text
   * arrives would otherwise lose what the student typed — the form is reset
   * optimistically on submit, and the failed turn is rolled out of the
   * thread, leaving nowhere for the text to survive.
   */
  restoreDraft: (message: string) => void;
};

type StudyPartnerComposerProps = {
  sessionId?: string;
  returnTo: "study-partner" | "document";
  returnDocumentId?: string;
  allowDocumentSelection?: boolean;
  /** Fixed/uncontrolled attachment — only used by the plain "default" variant. */
  selectedDocumentId?: string;
  /**
   * Controlled grounding document for the "immersive" variant. Lives in the
   * parent (StudyPartnerWorkspace) rather than as local state here because
   * this component remounts when a brand-new chat's first message assigns
   * it a real session id — local state wouldn't survive that.
   */
  groundedDocumentId?: string;
  groundedDocumentTitle?: string;
  /**
   * Whether to visibly show the attachment chip. Also parent-owned, and for
   * the same reason: it is cleared on send, and a remount would otherwise
   * re-derive it as visible from the grounding that deliberately persists.
   */
  attachmentChipVisible?: boolean;
  onAttachmentChange?: (id: string, title: string) => void;
  variant?: "default" | "immersive";
  attachmentOptions?: Array<{
    id: string;
    title: string;
    // The enum rather than the two values that existed when this was
    // written: DocumentOrigin gained RESEARCH_SOURCE, and a hand-copied union
    // turns that into a compile error here rather than a decision. The filter
    // below still keeps LIBRARY alone, so a research source stays out of the
    // picker — which is what decision D1 asks for anyway.
    origin: DocumentOrigin;
  }>;
  placeholder?: string;
  onSendMessage?: (input: {
    message: string;
    documentId: string;
    documentTitle: string | null;
  }) => void;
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
  groundedDocumentId = "",
  groundedDocumentTitle = "",
  attachmentChipVisible = false,
  onAttachmentChange,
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
  const [uploadingFileName, setUploadingFileName] = useState<string | null>(null);
  // Mirrors only whether the box is empty, not its contents: the textarea
  // stays uncontrolled so typing never round-trips through React state.
  const [hasDraft, setHasDraft] = useState(false);

  const pickableOptions = attachmentOptions.filter(
    (document) => document.origin === "LIBRARY",
  );

  const containerRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const uploadFormRef = useRef<HTMLFormElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const attachTriggerRef = useRef<HTMLButtonElement>(null);

  useImperativeHandle(ref, () => ({
    submitFile(file: File) {
      if (!fileInputRef.current || !uploadFormRef.current) {
        return;
      }

      const dataTransfer = new DataTransfer();
      dataTransfer.items.add(file);
      fileInputRef.current.files = dataTransfer.files;
      setUploadingFileName(file.name);
      uploadFormRef.current.requestSubmit();
    },
    restoreDraft(message: string) {
      const textarea = textareaRef.current;

      if (!textarea) {
        return;
      }

      textarea.value = message;
      resizeTextarea(textarea);
      setHasDraft(message.trim().length > 0);
      textarea.focus();
      textarea.setSelectionRange(message.length, message.length);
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

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setOpen(false);
        attachTriggerRef.current?.focus();
      }
    }

    document.addEventListener("mousedown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);

    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [open]);

  useEffect(() => {
    setUploadingFileName(null);

    if (uploadState.document) {
      const uploaded = uploadState.document;
      onAttachmentChange?.(uploaded.id, uploaded.title);
      setOpen(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only re-run when a new upload result arrives, not on every onAttachmentChange identity change
  }, [uploadState]);

  function selectDocument(id: string, title: string) {
    onAttachmentChange?.(id, title);
    setOpen(false);
  }

  const attachmentCardTitle = uploading
    ? uploadingFileName
    : attachmentChipVisible
      ? groundedDocumentTitle
      : undefined;

  function handleSendSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();

    const form = event.currentTarget;
    const formData = new FormData(form);
    const message = String(formData.get("message") ?? "").trim();

    if (!message || sending) {
      return;
    }

    onSendMessage?.({
      message,
      documentId: groundedDocumentId,
      documentTitle: groundedDocumentId ? groundedDocumentTitle : null,
    });
    form.reset();
    setHasDraft(false);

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
    resizeTextarea(textarea);
    setHasDraft(textarea.value.trim().length > 0);
  }

  if (variant === "immersive") {
    return (
      <div ref={containerRef} className="relative mx-auto w-full max-w-3xl">
        {sendError ? (
          <div
            role="alert"
            className="mb-3 rounded-2xl border border-error/25 bg-error/10 px-4 py-3 text-sm leading-6 text-error"
          >
            {sendError}
          </div>
        ) : null}

        {allowDocumentSelection && open ? (
          <div className="study-context-swap absolute bottom-full left-0 z-20 mb-2 w-[min(20rem,calc(100vw-2.5rem))] rounded-2xl border border-border/70 bg-surface p-1.5 shadow-[var(--shadow)]">
            {/* The upload result below is a status message, not a command,
                so the menu role is scoped to the commands themselves rather
                than wrapped around the whole popover. */}
            <div role="menu" aria-label="Ground this conversation in a document">
              {/* The choices are one radio group: exactly one document (or
                  nothing) grounds the conversation. role="group" is one of
                  the few wrappers a menu may contain, so the scroll box and
                  its heading both live inside it. */}
              <div
                role="group"
                aria-labelledby="study-partner-grounding-label"
                className="study-partner-scrollbar max-h-52 overflow-y-auto"
              >
                <p
                  id="study-partner-grounding-label"
                  className="px-3 pb-1.5 pt-1 text-[11px] font-semibold uppercase tracking-[0.18em] text-muted"
                >
                  Ground answers in
                </p>

                <button
                  type="button"
                  role="menuitemradio"
                  aria-checked={!groundedDocumentId}
                  onClick={() => selectDocument("", "")}
                  className={menuItemClassName}
                >
                  <span className="flex size-4 shrink-0 items-center justify-center text-primary">
                    {!groundedDocumentId ? <CheckIcon className="size-4" /> : null}
                  </span>
                  Nothing — general study
                </button>

                {pickableOptions.map((document) => (
                  <button
                    key={document.id}
                    type="button"
                    role="menuitemradio"
                    aria-checked={groundedDocumentId === document.id}
                    onClick={() => selectDocument(document.id, document.title)}
                    title={document.title}
                    className={menuItemClassName}
                  >
                    <span className="flex size-4 shrink-0 items-center justify-center text-primary">
                      {groundedDocumentId === document.id ? (
                        <CheckIcon className="size-4" />
                      ) : null}
                    </span>
                    <span className="truncate">{document.title}</span>
                  </button>
                ))}
              </div>

              <div role="separator" className="my-1 border-t border-border/60" />

              <button
                type="button"
                role="menuitem"
                disabled={uploading}
                onClick={() => fileInputRef.current?.click()}
                className={`${menuItemClassName} text-primary`}
              >
                {uploading ? (
                  <SpinnerIcon className="size-4 shrink-0 animate-spin" />
                ) : (
                  <UploadIcon className="size-4 shrink-0" />
                )}
                {uploading ? "Uploading..." : "Upload a new PDF"}
              </button>
            </div>

            {uploadState.message ? (
              <p
                role="alert"
                className="px-3 pb-1 pt-1.5 text-xs leading-5 text-error"
              >
                {uploadState.message}
              </p>
            ) : null}
          </div>
        ) : null}

        <div className="rounded-[28px] border border-border/60 bg-surface/85 shadow-[0_18px_50px_rgba(0,0,0,0.14)] backdrop-blur-2xl">
          {allowDocumentSelection && attachmentCardTitle ? (
            <div className="px-3 pt-3">
              <AttachmentCard
                title={attachmentCardTitle}
                loading={uploading}
                onRemove={uploading ? undefined : () => selectDocument("", "")}
              />
            </div>
          ) : null}

          <form
            onSubmit={handleSendSubmit}
            className="flex items-end gap-1 py-1.5 pl-1.5 pr-2"
          >
            {allowDocumentSelection ? (
              <button
                ref={attachTriggerRef}
                type="button"
                id="study-partner-attach-trigger"
                aria-haspopup="menu"
                aria-expanded={open}
                aria-label={
                  groundedDocumentTitle
                    ? `Change the attached document (currently ${groundedDocumentTitle})`
                    : "Attach a document"
                }
                onClick={() => setOpen((value) => !value)}
                className={[
                  "flex size-9 shrink-0 items-center justify-center rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  open || groundedDocumentId
                    ? "bg-primary/12 text-primary"
                    : "text-muted hover:bg-surface-strong hover:text-foreground",
                ].join(" ")}
              >
                <PlusIcon className="size-4 shrink-0" />
              </button>
            ) : null}

            <Textarea
              ref={textareaRef}
              id="study-partner-message-input"
              name="message"
              maxLength={maxStudyPartnerMessageCharacters}
              rows={1}
              placeholder={placeholder}
              onKeyDown={handleTextareaKeyDown}
              onInput={handleTextareaInput}
              className="flex-1 resize-none bg-transparent px-1.5 py-2 text-sm leading-6"
              style={{ minHeight: 0, border: "none", boxShadow: "none", outline: "none" }}
              required
            />

            <button
              type="submit"
              disabled={sending || !hasDraft}
              aria-label={sending ? "Sending message" : "Send message"}
              className="flex size-9 shrink-0 items-center justify-center rounded-full bg-primary text-on-primary transition-[background-color,opacity] hover:bg-primary-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-40"
            >
              {sending ? (
                <SpinnerIcon className="size-4 animate-spin" />
              ) : (
                <SendIcon className="size-4" />
              )}
            </button>
          </form>
        </div>

        {allowDocumentSelection ? (
          <form ref={uploadFormRef} action={uploadAction} className="hidden">
            <input
              ref={fileInputRef}
              type="file"
              name="file"
              accept="application/pdf,.pdf"
              onChange={() => {
                setUploadingFileName(fileInputRef.current?.files?.[0]?.name ?? null);
                uploadFormRef.current?.requestSubmit();
              }}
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
            {pickableOptions.map((document) => (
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
          maxLength={maxStudyPartnerMessageCharacters}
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
