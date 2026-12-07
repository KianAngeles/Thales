"use client";

import { useRef, useState } from "react";
import { StudyPartnerMarkdown } from "@/src/features/study-partner/ui/study-partner-markdown";
import { NoteComposer } from "@/src/features/research/ui/note-composer";
import { Button } from "@/src/ui/button";

// A source whose full text came as text (Europe PMC), not as a PDF file. The
// same reading surface as the PDF viewer, minus pages: sections are numbered
// ("§2.1") so a card's anchors point somewhere visible. Markdown only, never
// HTML, and "Save as note" takes whatever is selected inside the text.

export function SourceTextReader({ projectId, sourceId, text }: { projectId: string; sourceId: string; text: string }) {
  const region = useRef<HTMLDivElement>(null);
  const [quote, setQuote] = useState<string | null>(null);
  const [hint, setHint] = useState(false);

  function saveSelection() {
    const selection = window.getSelection();
    const node = selection?.anchorNode;
    const selected = selection?.toString().trim() ?? "";
    if (!selected || !node || !region.current?.contains(node)) {
      setHint(true);
      return;
    }
    setHint(false);
    setQuote(selected.slice(0, 2000));
  }

  return (
    <div className="flex min-w-0 flex-col">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-2">
        <p className="text-meta text-muted">Full text</p>
        <Button type="button" variant="ghost" size="sm" className="min-h-11" onClick={saveSelection}>Save selection as note</Button>
      </div>
      {hint ? <p role="status" className="px-4 pt-2 text-meta text-muted">Select a passage in the text first.</p> : null}
      <div ref={region} tabIndex={0} role="region" aria-label="Full text of this source"
        className="max-h-[75vh] min-w-0 overflow-y-auto wrap-anywhere px-4 py-4 text-ui leading-7 text-body focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
        <StudyPartnerMarkdown content={text} skipHtml />
      </div>
      <NoteComposer projectId={projectId} sourceId={sourceId} open={quote !== null} quote={quote ?? undefined} onClose={() => setQuote(null)} />
    </div>
  );
}
