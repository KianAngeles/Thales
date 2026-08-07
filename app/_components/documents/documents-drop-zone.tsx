"use client";

import { useCallback, type ReactNode } from "react";
import {
  DocumentsUploadHandlerProvider,
  useDocumentsFormOpenerRef,
  useDocumentsUploadHandlerRef,
} from "@/app/_components/documents/documents-upload-context";
import { FileDropOverlay } from "@/app/_components/ui/file-drop-overlay";
import { useFileDragAndDrop } from "@/app/_lib/hooks/use-file-drag-and-drop";

function DocumentsDropZoneSurface({ children }: { children: ReactNode }) {
  const submitFileRef = useDocumentsUploadHandlerRef();
  const openFormRef = useDocumentsFormOpenerRef();

  const handleDropFile = useCallback(
    (file: File) => {
      // Reveal the add-document form first, or the file would be attached
      // to a form the user cannot see.
      openFormRef?.current?.();
      submitFileRef?.current?.(file);
    },
    [openFormRef, submitFileRef],
  );

  const { isDraggingOver, dragHandlers } = useFileDragAndDrop({
    onDropFile: handleDropFile,
  });

  return (
    <div {...dragHandlers} className="documents-drop-zone">
      {children}
      <FileDropOverlay
        active={isDraggingOver}
        title="Drop your PDF to add it"
        description="Release to attach it. You'll still confirm before it uploads."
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
