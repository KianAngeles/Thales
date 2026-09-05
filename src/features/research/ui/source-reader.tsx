"use client";

import { useState } from "react";
import { PdfSelectableViewer } from "@/src/features/documents/ui/pdf-selectable-viewer-lazy";
import { NoteComposer } from "@/src/features/research/ui/note-composer";

// The PDF, with "Save as note" on a selection.
//
// A thin client wrapper, and it has to be one: the page rendering it is a
// Server Component, and `secondaryAction` carries a function. This is where
// the quote becomes a note — the same widget, the same gesture, one extra
// pill.

export function SourceReader({
  projectId,
  sourceId,
  fileUrl,
  title,
  askAboutSelection,
}: {
  projectId: string;
  sourceId: string;
  fileUrl: string;
  title: string;
  askAboutSelection: boolean;
}) {
  const [quote, setQuote] = useState<string | null>(null);

  return (
    <>
      <PdfSelectableViewer
        fileUrl={fileUrl}
        title={title}
        askAboutSelection={askAboutSelection}
        secondaryAction={{ label: "Save as note", onSelect: setQuote }}
      />

      <NoteComposer
        projectId={projectId}
        sourceId={sourceId}
        open={quote !== null}
        quote={quote ?? undefined}
        onClose={() => setQuote(null)}
      />
    </>
  );
}
