"use client";

import { unstable_rethrow } from "next/navigation";
import { useEffect, useRef, useState, useTransition, type DragEvent } from "react";
import { sendPdf, type UploadStep } from "@/src/features/documents/ui/send-pdf";
import { UploadBar, UploadStatus, uploadStepText } from "@/src/features/documents/ui/upload-progress";
import { attachScholarPdfAction } from "@/src/features/research/actions/scholar";
import { UPLOAD_INTERRUPTED_MESSAGE } from "@/src/lib/storage/pdf-rules";
import { Button } from "@/src/ui/button";

// "Add PDF" on a chat card row: a picker, plus the whole row as a drop target.
// Shared by the results card and the section card. The upload is the same path
// as uploading on the source: the file goes to storage, then the action checks
// the project and the file and links it to this source.

export type RowUpload = { busy: boolean; error: string | null; step?: UploadStep; saved?: boolean };

type UploadResult = { saved: true; textExtracted: boolean } | { saved: false; error: string };

const FAILED = "The PDF could not be attached. Try again.";

async function uploadSourcePdf(
  projectId: string, sourceId: string, file: File,
  options: { onStep: (step: UploadStep) => void; signal: AbortSignal },
): Promise<UploadResult> {
  const sent = await sendPdf(file, options);
  if ("message" in sent) return { saved: false, error: sent.message };
  const form = new FormData();
  form.set("projectId", projectId);
  form.set("sourceId", sourceId);
  form.set("uploadId", sent.uploadId);
  try {
    const result = await attachScholarPdfAction({}, form);
    return result.saved ? { saved: true, textExtracted: result.textExtracted !== false } : { saved: false, error: result.message ?? FAILED };
  } catch (error) {
    unstable_rethrow(error);
    return { saved: false, error: UPLOAD_INTERRUPTED_MESSAGE };
  }
}

/**
 * The uploads of a card's rows, by row. Two rows can upload at once; one row
 * can't twice. Leaving the page stops them. `onSaved` may give back a note to
 * show under the row.
 */
export function useRowPdfUploads(
  projectId: string,
  onSaved: (key: string, textExtracted: boolean) => string | null,
) {
  const [uploads, setUploads] = useState<ReadonlyMap<string, RowUpload>>(new Map());
  // Read synchronously, so two quick drops on one row send one upload.
  const sending = useRef(new Map<string, AbortController>());
  const [, startRedirect] = useTransition();

  useEffect(() => {
    const running = sending.current;
    return () => running.forEach((controller) => controller.abort());
  }, []);

  async function upload(key: string, sourceId: string, file: File) {
    if (sending.current.has(key)) return;
    const controller = new AbortController();
    const { signal } = controller;
    sending.current.set(key, controller);
    const set = (next: RowUpload) => setUploads((current) => new Map(current).set(key, next));
    set({ busy: true, error: null });
    try {
      const result = await uploadSourcePdf(projectId, sourceId, file, {
        onStep: (step) => set({ busy: true, error: null, step }), signal,
      });
      if (signal.aborted) return;
      const error = result.saved ? onSaved(key, result.textExtracted) : result.error;
      set({ busy: false, error, saved: !error });
    } catch (error) {
      // A redirect to sign in. Only a throw in a transition reaches the page.
      startRedirect(() => { throw error; });
    } finally {
      sending.current.delete(key);
    }
  }

  return { uploads, upload };
}

/** The button, its hidden picker, the drop hint, and the row's upload error. */
export function AddPdfButton({ title, describedBy, upload, disabled, onFile }: {
  title: string;
  /** The card's private details note, shown once for all its rows. */
  describedBy: string;
  upload: RowUpload | undefined; disabled: boolean; onFile: (file: File) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const text = upload?.step ? uploadStepText(upload.step) : upload?.busy ? "Adding PDF…" : "Add PDF";
  return (
    <>
      <Button type="button" variant="secondary" size="sm" className="min-h-11 tabular-nums" aria-label={text + ": " + title} aria-describedby={describedBy}
        disabled={disabled || upload?.busy} aria-busy={upload?.busy || undefined} onClick={() => input.current?.click()}>
        {text}
      </Button>
      {upload?.step ? <UploadBar step={upload.step} label={"PDF upload: " + title} className="w-24" /> : null}
      <UploadStatus step={upload?.step} end={upload?.saved ? "PDF attached." : ""} />
      <input ref={input} type="file" accept="application/pdf,.pdf" hidden aria-label={"Choose a PDF for " + title}
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file) onFile(file);
        }} />
      <span className="hidden text-meta text-faint sm:inline">or drop a PDF on this row</span>
      {upload?.error ? <p role="alert" className="basis-full text-meta text-warning">{upload.error}</p> : null}
    </>
  );
}

/** Rows as drop targets: which row a file is over, and the handlers for one row. */
export function useRowPdfDrop() {
  const [dropTarget, setDropTarget] = useState<string | null>(null);
  function dropProps(key: string, onFile: (file: File) => void) {
    return {
      "data-testid": "pdf-drop-" + key,
      onDragOver: (event: DragEvent) => {
        if (!event.dataTransfer?.types?.includes("Files")) return;
        event.preventDefault();
        if (dropTarget !== key) setDropTarget(key);
      },
      onDragLeave: (event: DragEvent) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDropTarget(null);
      },
      onDrop: (event: DragEvent) => {
        event.preventDefault();
        setDropTarget(null);
        const file = event.dataTransfer?.files?.[0];
        if (file) onFile(file);
      },
    };
  }
  return { dropTarget, dropProps };
}

/** The highlight on a row while a file is over it. */
export const DROP_TARGET_CLASS = " bg-surface-raised outline-2 -outline-offset-2 outline-dashed outline-ring";
