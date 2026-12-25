"use client";

import { useEffect, useRef, useState } from "react";
import { Document, Page, pdfjs } from "react-pdf";
import "react-pdf/dist/Page/AnnotationLayer.css";
import "react-pdf/dist/Page/TextLayer.css";
import { AskAboutSelection } from "@/src/features/study-partner/ui/widget/ask-about-selection";
import { matchQuote } from "@/src/features/research/domain/match-quote";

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
  /**
   * Opens at this page (1-based) rather than the first. The Research panel
   * passes a finding's page; the document detail page passes nothing.
   */
  initialPage?: number;
  /** A quote to mark on `initialPage`'s text layer, when all of it is there. */
  highlight?: string;
  /** The quote could not be marked: not on that page, or no such page. */
  onHighlightMissed?: () => void;
  /** The PDF would not load, so a caller holding its text can show that. */
  onLoadError?: () => void;
};

const PAGE_GAP_PX = 16;

/**
 * Marks the text-layer spans covering `quote` on one rendered page: whole
 * spans, and only when the whole quote is there. False means nothing marked.
 */
function markQuote(page: HTMLElement, quote: string): boolean {
  for (const marked of page.querySelectorAll("[data-quote-highlight]")) {
    marked.removeAttribute("data-quote-highlight");
  }

  // Leaf spans only: pdf.js wraps runs of them in marked-content spans.
  const spans = Array.from(page.querySelectorAll<HTMLSpanElement>(".textLayer span"))
    .filter((span) => !span.querySelector("span"));
  const match = matchQuote(spans.map((span) => span.textContent ?? ""), quote);

  if (!match) {
    return false;
  }

  for (const span of spans.slice(match.start.piece, match.end.piece + 1)) {
    span.setAttribute("data-quote-highlight", "");
  }

  return true;
}

export function PdfSelectableViewer({
  fileUrl,
  title,
  askAboutSelection,
  secondaryAction,
  initialPage,
  highlight,
  onHighlightMissed,
  onLoadError,
}: PdfSelectableViewerProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const targetPageRef = useRef<HTMLDivElement>(null);
  // Every page before the target changes where the target sits once it
  // renders, so the scroll waits for all of them — and happens once, so a
  // later re-render (a resize) never pulls the reader back.
  const renderedPages = useRef(new Set<number>());
  const scrolled = useRef(false);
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

  function pageRendered(pageNumber: number) {
    if (!initialPage || scrolled.current) {
      return;
    }

    renderedPages.current.add(pageNumber);

    for (let page = 1; page <= initialPage; page += 1) {
      if (!renderedPages.current.has(page)) {
        return;
      }
    }

    const container = containerRef.current;
    const target = targetPageRef.current;

    if (container && target) {
      scrolled.current = true;
      // Within this scroll box only: scrollIntoView would also move whatever
      // scrolls around the viewer (the page, the Research panel).
      container.scrollTop +=
        target.getBoundingClientRect().top - container.getBoundingClientRect().top - PAGE_GAP_PX;
    }
  }

  function textLayerRendered() {
    const page = targetPageRef.current;

    if (highlight && page && !markQuote(page, highlight)) {
      onHighlightMissed?.();
    }
  }

  return (
    <div
      ref={containerRef}
      // min-w-0 + overflow-x-hidden + scrollbar-gutter:stable: belt and
      // suspenders against the same feedback loop noted above — these stop
      // this box's own size from being nudged by its rendered content
      // (flex min-content sizing, a toggling scrollbar) even though the
      // resize-event measurement in the effect above is what actually
      // prevents it now.
      className="study-partner-scrollbar h-[75vh] w-full min-w-0 overflow-x-hidden overflow-y-auto bg-surface [scrollbar-gutter:stable]"
    >
      {loadError ? (
        <div className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center text-ui text-muted">
          <p>{loadError}</p>
          <a
            href={fileUrl}
            target="_blank"
            rel="noreferrer"
            className="font-semibold text-foreground"
          >
            Open it in a new tab instead
          </a>
        </div>
      ) : (
        <AskAboutSelection enabled={askAboutSelection} secondaryAction={secondaryAction}>
          <Document
            file={fileUrl}
            onLoadSuccess={(document) => {
              setNumPages(document.numPages);

              if (highlight && initialPage && (initialPage < 1 || initialPage > document.numPages)) {
                onHighlightMissed?.();
              }
            }}
            onLoadError={() => {
              setLoadError("This PDF is temporarily unavailable.");
              onLoadError?.();
            }}
            loading={
              <div className="flex h-[75vh] items-center justify-center text-ui text-muted">
                Loading {title}…
              </div>
            }
            className="flex flex-col items-center gap-4 px-4 py-4"
          >
            {pageWidth > 0 && numPages
              ? Array.from({ length: numPages }, (_, index) => {
                  const pageNumber = index + 1;

                  return (
                    <Page
                      key={index}
                      pageNumber={pageNumber}
                      width={pageWidth}
                      className="overflow-hidden rounded-control border border-border"
                      // Without `initialPage` (the document detail page) none
                      // of these are passed, and the pages render as before.
                      {...(initialPage ? { onRenderSuccess: () => pageRendered(pageNumber) } : {})}
                      {...(initialPage === pageNumber
                        ? {
                            inputRef: targetPageRef,
                            onRenderTextLayerSuccess: textLayerRendered,
                            onRenderTextLayerError: () => {
                              if (highlight) onHighlightMissed?.();
                            },
                          }
                        : {})}
                    />
                  );
                })
              : null}
          </Document>
        </AskAboutSelection>
      )}
    </div>
  );
}
