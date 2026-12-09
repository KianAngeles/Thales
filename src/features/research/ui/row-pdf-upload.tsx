"use client";

import { useRef, useState, type DragEvent } from "react";
import { attachScholarPdfAction } from "@/src/features/research/actions/scholar";
import { pdfFileProblem } from "@/src/lib/storage/pdf-rules";
import { Button } from "@/src/ui/button";

// "Add PDF" on a chat card row: a picker, plus the whole row as a drop target.
// Shared by the results card and the section card. The upload is the same path
// as uploading on the source: the action checks the project, the file's type,
// size and content, and links it to this source.

export type RowUpload = { busy: boolean; error: string | null };

export type UploadResult = { saved: true; textExtracted: boolean } | { saved: false; error: string };

const FAILED = "The PDF could not be attached. Try again.";

export async function uploadSourcePdf(projectId: string, sourceId: string, file: File): Promise<UploadResult> {
  const problem = pdfFileProblem(file);
  if (problem) return { saved: false, error: problem };
  const form = new FormData();
  form.set("projectId", projectId);
  form.set("sourceId", sourceId);
  form.set("file", file);
  try {
    const result = await attachScholarPdfAction({}, form);
    return result.saved ? { saved: true, textExtracted: result.textExtracted !== false } : { saved: false, error: result.message ?? FAILED };
  } catch {
    return { saved: false, error: FAILED };
  }
}

/** The button, its hidden picker, the drop hint, and the row's upload error. */
export function AddPdfButton({ title, upload, disabled, onFile }: {
  title: string; upload: RowUpload | undefined; disabled: boolean; onFile: (file: File) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <Button type="button" variant="secondary" size="sm" className="min-h-11" aria-label={"Add PDF: " + title}
        disabled={disabled || upload?.busy} aria-busy={upload?.busy || undefined} onClick={() => input.current?.click()}>
        {upload?.busy ? "Adding PDF…" : "Add PDF"}
      </Button>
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
