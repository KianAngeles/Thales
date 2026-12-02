"use client";

import { useCallback, type ReactNode } from "react";
import {
  DocumentsUploadHandlerProvider,
  useDocumentsFormOpenerRef,
  useDocumentsUploadHandlerRef,
} from "@/src/features/documents/ui/documents-upload-context";
import { FileDropOverlay } from "@/src/ui/file-drop-overlay";
import { useFileDragAndDrop } from "@/src/ui/hooks/use-file-drag-and-drop";

function DocumentsDropZoneSurface({ children }: { children: ReactNode }) {
  const submitFileRef = useDocumentsUploadHandlerRef();
  const openFormRef = useDocumentsFormOpenerRef();

  const handleDropFiles = useCallback(
    (files: File[]) => {
      // The add-document form holds one PDF at a time, so the rest of a
      // multi-file drop is not silently queued somewhere the user cannot see
      // it. The research source dialog is the surface that takes a batch.
      openFormRef?.current?.();
      submitFileRef?.current?.(files[0]);
    },
    [openFormRef, submitFileRef],
  );

  const { isDraggingOver, dragHandlers } = useFileDragAndDrop({
    onDropFiles: handleDropFiles,
  });

  return (
    <div {...dragHandlers} className="documents-drop-zone">
      {children}
      <FileDropOverlay
        active={isDraggingOver}
        title="Drop your PDF to add it"
        description="Release to attach it. You'll still confirm before it uploads. Scanned PDFs with no text layer can only be read by Gemini."
      />
    </div>
  );
}

export function DocumentsDropZone({ children }: { children: ReactNode }) {
  return (
    <DocumentsUploadHandlerProvider>
      <DocumentsDropZoneSurface>{children}</DocumentsDropZoneSurface>
    </DocumentsUploadHandlerProvider>
  );
}
