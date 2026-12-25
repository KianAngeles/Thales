"use client";

import { useEffect, useRef, useState } from "react";
import { StudyPartnerMarkdown } from "@/src/features/study-partner/ui/study-partner-markdown";
import { NoteComposer } from "@/src/features/research/ui/note-composer";
import { normaliseForMatch } from "@/src/features/research/domain/locate-findings";
import { matchQuote } from "@/src/features/research/domain/match-quote";
import { Button } from "@/src/ui/button";

// A source whose full text came as text (Europe PMC), not as a PDF file. The
// same reading surface as the PDF viewer, minus pages: sections are numbered
// ("§2.1") so a card's anchors point somewhere visible. Markdown only, never
// HTML, and "Save as note" takes whatever is selected inside the text.
//
// Opened at a finding, it marks the quote and scrolls to it, or, when the
// quote cannot be found whole, scrolls to the section and says so.

const SCROLL_GAP_PX = 16;
const MARK_CLASS = "rounded-sm bg-foreground/20 text-inherit";

function scrollWithin(region: HTMLElement, target: HTMLElement) {
  region.scrollTop += target.getBoundingClientRect().top - region.getBoundingClientRect().top - SCROLL_GAP_PX;
}

/** Wraps the quote's text in marks, node by node. Null when it is not all there. */
function markQuote(region: HTMLElement, quote: string): HTMLElement[] | null {
  const walker = document.createTreeWalker(region, NodeFilter.SHOW_TEXT);
  const nodes: Text[] = [];
  for (let node = walker.nextNode(); node; node = walker.nextNode()) nodes.push(node as Text);

  const match = matchQuote(nodes.map((node) => node.data), quote);
  if (!match) return null;

  const marks: HTMLElement[] = [];
  for (let index = match.start.piece; index <= match.end.piece; index += 1) {
    const node = nodes[index];
    const start = index === match.start.piece ? match.start.offset : 0;
    const end = index === match.end.piece ? match.end.offset : node.length;
    // The whitespace between block elements is a text node too: not marked.
    if (start >= end || !node.data.slice(start, end).trim()) continue;
    const range = document.createRange();
    range.setStart(node, start);
    range.setEnd(node, end);
    const mark = document.createElement("mark");
    mark.className = MARK_CLASS;
    range.surroundContents(mark);
    marks.push(mark);
  }
  return marks;
}

/** Puts the text back as React rendered it: marks gone, split nodes rejoined. */
function unmark(marks: HTMLElement[]) {
  for (const mark of marks) {
    const parent = mark.parentNode;
    if (!parent) continue;
    while (mark.firstChild) parent.insertBefore(mark.firstChild, mark);
    parent.removeChild(mark);
    parent.normalize();
  }
}

export function SourceTextReader({ projectId, sourceId, text, label = "Full text", scrollToSection, highlight, onHighlightMissed }: {
  projectId: string;
  sourceId: string;
  text: string;
  /** What the bar above the text calls it. */
  label?: string;
  /** A heading to open at, when the quote cannot be marked. */
  scrollToSection?: string;
  /** A quote to mark and scroll to. */
  highlight?: string;
  onHighlightMissed?: () => void;
}) {
  const region = useRef<HTMLDivElement>(null);
  const [quote, setQuote] = useState<string | null>(null);
  const [hint, setHint] = useState(false);
  // Read at the time of the effect, not a reason to run it again.
  const missed = useRef(onHighlightMissed);
  useEffect(() => { missed.current = onHighlightMissed; });

  useEffect(() => {
    const root = region.current;
    if (!root || (!highlight && !scrollToSection)) return;

    const marks = highlight ? markQuote(root, highlight) : null;
    if (marks?.length) {
      scrollWithin(root, marks[0]);
    } else {
      if (highlight) missed.current?.();
      const wanted = scrollToSection ? normaliseForMatch(scrollToSection) : "";
      const heading = wanted
        ? Array.from(root.querySelectorAll<HTMLElement>("h1, h2, h3, h4, h5, h6"))
          .find((element) => normaliseForMatch(element.textContent ?? "") === wanted)
        : undefined;
      if (heading) scrollWithin(root, heading);
    }

    return () => { if (marks) unmark(marks); };
  }, [text, highlight, scrollToSection]);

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
        <p className="text-meta text-muted">{label}</p>
        <Button type="button" variant="ghost" size="sm" className="min-h-11" onClick={saveSelection}>Save selection as note</Button>
      </div>
      {hint ? <p role="status" className="px-4 pt-2 text-meta text-muted">Select a passage in the text first.</p> : null}
      <div ref={region} tabIndex={0} role="region" aria-label="Full text of this source"
        className="max-h-[75vh] min-w-0 overflow-y-auto wrap-anywhere px-4 py-4 text-ui leading-7 text-body focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
        {/* Keyed on the text: marks split React's text nodes, so new text
            gets a fresh tree rather than an update into split nodes. */}
        <StudyPartnerMarkdown key={text} content={text} skipHtml />
      </div>
      <NoteComposer projectId={projectId} sourceId={sourceId} open={quote !== null} quote={quote ?? undefined} onClose={() => setQuote(null)} />
    </div>
  );
}
