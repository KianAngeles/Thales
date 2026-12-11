"use client";

import { useState } from "react";
import { PdfSelectableViewer } from "@/src/features/documents/ui/pdf-selectable-viewer-lazy";
import { NoteComposer } from "@/src/features/research/ui/note-composer";

// The PDF, with "Save as note" on a selection.
//
// A thin client wrapper, and it has to be one: the page rendering it is a
// Server Component, and `secondaryAction` carries a function. This is where
// the quote becomes a note — the same widget, the same gesture, one extra
// pill. The Research panel also opens it at a finding's page.

export function SourceReader({
  projectId,
  sourceId,
  fileUrl,
  title,
  askAboutSelection,
  initialPage,
  highlight,
  onHighlightMissed,
  onLoadError,
}: {
  projectId: string;
  sourceId: string;
  fileUrl: string;
  title: string;
  askAboutSelection: boolean;
  initialPage?: number;
  highlight?: string;
  onHighlightMissed?: () => void;
  onLoadError?: () => void;
}) {
  const [quote, setQuote] = useState<string | null>(null);

  return (
    <>
      <PdfSelectableViewer
        fileUrl={fileUrl}
        title={title}
        askAboutSelection={askAboutSelection}
        secondaryAction={{ label: "Save as note", onSelect: setQuote }}
        initialPage={initialPage}
        highlight={highlight}
        onHighlightMissed={onHighlightMissed}
        onLoadError={onLoadError}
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
