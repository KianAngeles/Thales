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
import { PrivateDetailsNote } from "@/src/features/documents/ui/private-details-note";
import { UploadStatus, uploadStepText, usePdfUpload } from "@/src/features/documents/ui/upload-progress";
import { AttachmentCard } from "@/src/features/study-partner/ui/attachment-card";
import {
  CheckIcon,
  PlusIcon,
  SpinnerIcon,
  UploadIcon,
} from "@/src/features/study-partner/ui/icons";
import { ChatMessagePriceLine } from "@/src/features/usage/ui/chat-message-price-line";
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
  "flex w-full items-center gap-2.5 rounded-row px-2.5 py-2 text-left text-ui text-foreground transition-colors hover:bg-surface-2 focus-visible:outline-none focus-visible:bg-surface-2 disabled:cursor-not-allowed disabled:opacity-60";

/** The arrow on the send button, the same one the research composers use. */
function ArrowUpIcon(props: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" {...props}>
      <path d="M12 19V5M5 12l7-7 7 7" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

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
   * its header and prompts follow it too.
   */
  groundedDocumentId?: string;
  groundedDocumentTitle?: string;
  /**
   * Whether to visibly show the attachment chip. Also parent-owned: it is
   * cleared on send, while the grounding deliberately persists.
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
  /** The most the next message can cost. Null: not known yet. Left out: no line. */
  messagePrice?: number | null;
  /** Said in that line instead, when the document is too long for any message. */
  tooLong?: string | null;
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
  messagePrice,
  tooLong,
  ref,
}: StudyPartnerComposerProps) {
  const [state, formAction, pending] = useActionState<
    StudyPartnerFormState,
    FormData
  >(sendStudyPartnerMessageAction, {});
  const {
    state: uploadState,
    submit: submitUpload,
    pending: uploading,
    step: uploadStep,
  } = usePdfUpload<ComposerUploadState>(uploadPdfForComposerAction, {});

  const [open, setOpen] = useState(false);
  // The last upload's result, once the student has moved on from it.
  const [passedUpload, setPassedUpload] = useState<ComposerUploadState | null>(null);
  const [droppedWhileUploading, setDroppedWhileUploading] = useState(false);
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

  function sendChosenFile() {
    const input = fileInputRef.current;

    setDroppedWhileUploading(false);
    setUploadingFileName(input?.files?.[0]?.name ?? null);
    uploadFormRef.current?.requestSubmit();
    // The form was read just now. Emptied, the picker reports the same file
    // when it is chosen again after a failure.
    if (input) {
      input.value = "";
    }
  }

  useImperativeHandle(ref, () => ({
    submitFile(file: File) {
      // One at a time, so the card keeps showing the file being sent.
      if (uploading) {
        setDroppedWhileUploading(true);
        return;
      }
      if (!fileInputRef.current || !uploadFormRef.current) {
        return;
      }

      const dataTransfer = new DataTransfer();
      dataTransfer.items.add(file);
      fileInputRef.current.files = dataTransfer.files;
      sendChosenFile();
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

  // A suggested prompt and the header act without going through this form.
  const [seenSending, setSeenSending] = useState(sending);
  const [seenDocumentId, setSeenDocumentId] = useState(groundedDocumentId);
  if (sending !== seenSending || groundedDocumentId !== seenDocumentId) {
    setSeenSending(sending);
    setSeenDocumentId(groundedDocumentId);
    if (sending || groundedDocumentId !== seenDocumentId) setPassedUpload(uploadState);
  }

  const uploadMessage = uploading
    ? droppedWhileUploading ? "Wait for this upload to finish, then add the next PDF." : null
    : uploadState !== passedUpload ? uploadState.message : null;
  const justAttached = attachmentChipVisible && uploadState.document?.id === groundedDocumentId;

  function selectDocument(id: string, title: string) {
    setPassedUpload(uploadState);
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

    setPassedUpload(uploadState);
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
      <div ref={containerRef} className="relative mx-auto w-full max-w-[700px]">
        {sendError ? (
          <div
            role="alert"
            className="mb-3 rounded-panel border border-warning/45 px-3.5 py-2.5 text-ui text-warning"
          >
            {sendError}
          </div>
        ) : null}

        {/* Out here and not in the menu, because a dropped PDF uploads with the
            menu closed. */}
        {uploadMessage ? (
          <div
            role="alert"
            className="mb-3 rounded-panel border border-warning/45 px-3.5 py-2.5 text-ui text-warning"
          >
            {uploadMessage}
          </div>
        ) : null}
        <UploadStatus step={uploadStep} end={justAttached ? "PDF attached." : ""} />

        {allowDocumentSelection && open ? (
          <div className="study-context-swap absolute bottom-full left-0 z-20 mb-2 w-[min(20rem,calc(100vw-2.5rem))] rounded-panel border border-border-strong bg-surface p-1 shadow-[var(--shadow)]">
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
                  className="px-2.5 pb-1 pt-1.5 text-label font-medium text-faint"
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
                  <span className="flex size-4 shrink-0 items-center justify-center text-foreground">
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
                    <span className="flex size-4 shrink-0 items-center justify-center text-foreground">
                      {groundedDocumentId === document.id ? (
                        <CheckIcon className="size-4" />
                      ) : null}
                    </span>
                    <span className="truncate">{document.title}</span>
                  </button>
                ))}
              </div>

              <div role="separator" className="my-1 border-t border-border" />

              <button
                type="button"
                role="menuitem"
                disabled={uploading}
                aria-describedby="study-partner-private-details"
                onClick={() => fileInputRef.current?.click()}
                className={menuItemClassName}
              >
                {uploading ? (
                  <SpinnerIcon className="size-4 shrink-0 animate-spin" />
                ) : (
                  <UploadIcon className="size-4 shrink-0" />
                )}
                {uploadStep ? uploadStepText(uploadStep) : uploading ? "Uploading..." : "Upload a new PDF"}
              </button>
            </div>
            <PrivateDetailsNote id="study-partner-private-details" className="px-2.5 pb-1.5 pt-1" />
          </div>
        ) : null}

        <div className="flex flex-col gap-2 rounded-card border border-border-stronger bg-surface py-2.5 pl-3.5 pr-2.5 transition-colors focus-within:border-faint">
          {allowDocumentSelection && attachmentCardTitle ? (
            <AttachmentCard
              title={attachmentCardTitle}
              loading={uploading}
              step={uploadStep}
              onRemove={uploading ? undefined : () => selectDocument("", "")}
            />
          ) : null}

          <form onSubmit={handleSendSubmit} className="flex flex-col gap-2">
            <Textarea
              ref={textareaRef}
              id="study-partner-message-input"
              name="message"
              maxLength={maxStudyPartnerMessageCharacters}
              rows={2}
              placeholder={placeholder}
              aria-describedby={messagePrice ? "study-partner-message-price" : undefined}
              onKeyDown={handleTextareaKeyDown}
              onInput={handleTextareaInput}
              className="resize-none bg-transparent p-0 text-reading text-foreground placeholder:text-faint"
              style={{ minHeight: 0, border: "none", boxShadow: "none", outline: "none", padding: 0, background: "transparent" }}
              required
            />

            <div className="flex items-center gap-1.5">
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
                      : "Add a file or document"
                  }
                  onClick={() => setOpen((value) => !value)}
                  className={[
                    "flex size-[30px] shrink-0 items-center justify-center rounded-control border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    open || groundedDocumentId
                      ? "border-border-stronger bg-surface-2 text-foreground"
                      : "border-border-strong text-muted hover:bg-surface-2 hover:text-foreground",
                  ].join(" ")}
                >
                  <PlusIcon className="size-3.5 shrink-0" />
                </button>
              ) : null}

              <span className="hidden truncate text-meta text-faint sm:inline">
                Enter to send · Shift+Enter for a new line
              </span>

              <button
                type="submit"
                disabled={sending || !hasDraft}
                aria-label={sending ? "Sending message" : "Send message"}
                className="ml-auto flex size-8 shrink-0 items-center justify-center rounded-control bg-primary text-on-primary transition-[background-color,opacity] hover:bg-primary-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-40"
              >
                {sending ? (
                  <SpinnerIcon className="size-4 animate-spin" />
                ) : (
                  <ArrowUpIcon className="size-[15px]" />
                )}
              </button>
            </div>
          </form>
        </div>

        {messagePrice === undefined ? null : (
          <ChatMessagePriceLine id="study-partner-message-price" credits={messagePrice} tooLong={tooLong} className="mt-1.5" />
        )}

        {allowDocumentSelection ? (
          <form ref={uploadFormRef} onSubmit={submitUpload} className="hidden">
            <input
              ref={fileInputRef}
              type="file"
              name="file"
              accept="application/pdf,.pdf"
              onChange={sendChosenFile}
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
        <label className="grid gap-2 text-ui text-muted">
          <span className="font-semibold text-foreground">Optional document attachment</span>
          <select
            name="documentId"
            defaultValue={selectedDocumentId ?? ""}
            className="h-12 rounded-card border border-border bg-surface px-4 text-ui text-foreground outline-none focus:border-primary focus:ring-4 focus:ring-ring"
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
        <div className="rounded-panel border border-warning/45 px-4 py-3 text-ui text-warning">
          {state.message}
        </div>
      ) : null}

      <label className="grid gap-2 text-ui text-muted">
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
        <p className="text-label text-faint">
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
