"use client";

import { useCallback, type ReactNode } from "react";
import {
  DocumentsUploadHandlerProvider,
  useDocumentsUploadHandlerRef,
} from "@/app/_components/documents/documents-upload-context";
import { FileDropOverlay } from "@/app/_components/ui/file-drop-overlay";
import { useFileDragAndDrop } from "@/app/_lib/hooks/use-file-drag-and-drop";

function DocumentsDropZoneSurface({ children }: { children: ReactNode }) {
  const handlerRef = useDocumentsUploadHandlerRef();

  const handleDropFile = useCallback(
    (file: File) => {
      handlerRef?.current?.(file);
    },
    [handlerRef],
  );

  const { isDraggingOver, dragHandlers } = useFileDragAndDrop({
    onDropFile: handleDropFile,
  });

  return (
    <div {...dragHandlers} className="documents-drop-zone">
      {children}
      <FileDropOverlay
        active={isDraggingOver}
        title="Drop your PDF to attach it"
        description="Release to add it to the upload form. You'll still confirm the upload."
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
