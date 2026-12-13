"use client";

import { useId, useState } from "react";
import type { FindingLocation, FindingReader } from "@/src/features/research/domain/finding-location";
import { SourceReader } from "@/src/features/research/ui/source-reader";
import { SourceTextReader } from "@/src/features/research/ui/source-text-reader";

// A source opened at one finding, in the Research panel beside the chat: the
// PDF at the finding's page with its quote marked, or the text at its section.
// When the quote can't be marked it says what to look for rather than guess,
// and a PDF that won't render falls back to its text at the same place.

function pagesLabel(text: string, page: number): string {
  return new RegExp("^## Page " + (page + 1) + "$", "m").test(text)
    ? `Extracted text, PDF pages ${page}–${page + 1}`
    : `Extracted text, PDF page ${page}`;
}

export function ContextSourceReader({ projectId, sourceId, title, askAboutSelection, location, reader }: {
  projectId: string;
  sourceId: string;
  title: string;
  askAboutSelection: boolean;
  location: FindingLocation;
  reader: NonNullable<FindingReader>;
}) {
  const headingId = useId();
  const [missed, setMissed] = useState(false);
  const [pdfFailed, setPdfFailed] = useState(false);
  const { pdfPage, section, quote } = location;
  const markMissed = () => setMissed(true);
  // A section-only location in a PDF has no page to open or mark on.
  const lookFor = missed || (reader.kind === "pdf" && pdfPage === null);

  const textReader = (text: string, label?: string) => (
    <SourceTextReader projectId={projectId} sourceId={sourceId} text={text} label={label}
      scrollToSection={pdfPage !== null ? `Page ${pdfPage}` : (section ?? undefined)}
      highlight={quote} onHighlightMissed={markMissed} />
  );

  return (
    <section id="source-reader" aria-labelledby={headingId} className="scroll-mt-14 space-y-2 border-t border-border pt-3">
      <h3 id={headingId} className="text-label font-medium text-faint">
        {pdfPage !== null ? `PDF, page ${pdfPage}` : (section ?? location.label)}
      </h3>
      {lookFor ? <p className="wrap-anywhere text-meta text-muted">{`Look for: "${quote}"`}</p> : null}
      <div className="min-w-0 overflow-hidden rounded-panel border border-border">
        {reader.kind === "text" ? textReader(reader.text)
          : pdfFailed && reader.fallbackText && pdfPage !== null
            ? textReader(reader.fallbackText, pagesLabel(reader.fallbackText, pdfPage))
            : (
              <SourceReader projectId={projectId} sourceId={sourceId} fileUrl={reader.fileUrl} title={title}
                askAboutSelection={askAboutSelection}
                initialPage={pdfPage ?? undefined} highlight={quote} onHighlightMissed={markMissed}
                onLoadError={() => {
                  // The text reader reports its own miss, if it has one.
                  if (reader.fallbackText) {
                    setMissed(false);
                    setPdfFailed(true);
                  }
                }} />
            )}
      </div>
    </section>
  );
}
