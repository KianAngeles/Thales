"use client";

import { useEffect, useRef, useState } from "react";
import { Document, Page, pdfjs } from "react-pdf";
import "react-pdf/dist/Page/AnnotationLayer.css";
import "react-pdf/dist/Page/TextLayer.css";
import { AskAboutSelection } from "@/src/features/study-partner/ui/widget/ask-about-selection";

// Copied into /public at the pdfjs-dist version react-pdf currently pins
// (see package.json) rather than resolved via a bundler asset import —
// Turbopack's handling of `new URL(..., import.meta.url)` for a nested
// dependency's worker file is unproven here, and a plain static path has
// nothing to prove.
pdfjs.GlobalWorkerOptions.workerSrc = "/pdf.worker.min.mjs";

type PdfSelectableViewerProps = {
  fileUrl: string;
  title: string;
  /** The student's "Ask about a selection" setting. */
  askAboutSelection: boolean;
  /**
   * A second thing to offer for a selected phrase, forwarded straight to
   * AskAboutSelection. The Research source reader passes "Save as note";
   * the document detail page passes nothing and is unchanged.
   */
  secondaryAction?: {
    label: string;
    onSelect: (selectedText: string) => void;
  };
};

const PAGE_GAP_PX = 16;

export function PdfSelectableViewer({
  fileUrl,
  title,
  askAboutSelection,
  secondaryAction,
}: PdfSelectableViewerProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [pageWidth, setPageWidth] = useState(0);
  const [numPages, setNumPages] = useState<number | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    // Deliberately not a ResizeObserver on containerRef: that container
    // also holds the rendered page, so a Page rendered at the observed
    // width can itself nudge the container wider (a flex ancestor further
    // up sizing to the page's min-content), which the observer picks up
    // and feeds back into an even wider pageWidth — a real, confirmed
    // infinite loop, not a hypothetical one. `resize` only fires for
    // actual viewport changes, which the page's own content can't cause,
    // so measuring here instead structurally can't feed back on itself.
    function measure() {
      const width = containerRef.current?.clientWidth;

      if (width) {
        setPageWidth(Math.floor(width) - PAGE_GAP_PX * 2);
      }
    }

    measure();
    window.addEventListener("resize", measure);

    return () => window.removeEventListener("resize", measure);
  }, []);

  return (
    <div
      ref={containerRef}
      // min-w-0 + overflow-x-hidden + scrollbar-gutter:stable: belt and
      // suspenders against the same feedback loop noted above — these stop
      // this box's own size from being nudged by its rendered content
      // (flex min-content sizing, a toggling scrollbar) even though the
      // resize-event measurement in the effect above is what actually
      // prevents it now.
      className="study-partner-scrollbar h-[75vh] w-full min-w-0 overflow-x-hidden overflow-y-auto bg-background/40 [scrollbar-gutter:stable]"
    >
      {loadError ? (
        <div className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center text-sm text-muted">
          <p>{loadError}</p>
          <a
            href={fileUrl}
            target="_blank"
            rel="noreferrer"
            className="font-semibold text-primary"
          >
            Open it in a new tab instead
          </a>
        </div>
      ) : (
        <AskAboutSelection enabled={askAboutSelection} secondaryAction={secondaryAction}>
          <Document
            file={fileUrl}
            onLoadSuccess={(document) => setNumPages(document.numPages)}
            onLoadError={() => setLoadError("This PDF is temporarily unavailable.")}
            loading={
              <div className="flex h-[75vh] items-center justify-center text-sm text-muted">
                Loading {title}…
              </div>
            }
            className="flex flex-col items-center gap-4 px-4 py-4"
          >
            {pageWidth > 0 && numPages
              ? Array.from({ length: numPages }, (_, index) => (
                  <Page
                    key={index}
                    pageNumber={index + 1}
                    width={pageWidth}
                    className="overflow-hidden rounded-xl border border-border shadow-sm"
                  />
                ))
              : null}
          </Document>
        </AskAboutSelection>
      )}
    </div>
  );
}
