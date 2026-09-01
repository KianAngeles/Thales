"use client";

import { createContext, useContext } from "react";
import type { DocumentView } from "@/src/features/documents/domain/document-view";

// Which panel the workspace is showing, readable from anywhere inside it.
//
// Context rather than props because most of the things that switch tabs are
// rendered by the *server* page — the header's "Edit notes", Overview's "Open
// summary →", the sidebar's next-action button — and a server component cannot
// hand a callback across the boundary. Passing the panels in as ReactNode puts
// them inside this provider's tree, so a small client leaf among them can still
// reach the setter.

type DocumentViewValue = {
  view: DocumentView;
  setView: (view: DocumentView) => void;
};

const DocumentViewContext = createContext<DocumentViewValue | null>(null);

export const DocumentViewProvider = DocumentViewContext.Provider;

export function useDocumentView() {
  const value = useContext(DocumentViewContext);

  if (!value) {
    throw new Error("useDocumentView must be used inside the document workspace.");
  }

  return value;
}
