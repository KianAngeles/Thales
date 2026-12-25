"use client";

import { useState } from "react";
import {
  diagramAsText,
  diagramBoxes,
  type FrameworkDiagram,
} from "@/src/features/research/domain/framework-diagram";
import { ArrowRightIcon } from "@/src/ui/icons";
import { Button } from "@/src/ui/button";

// The Conceptual Framework diagram, drawn from structured output (piece 2b).
//
// Plain bordered boxes in reading order with arrows between them — Input →
// Process → Output, or independent → dependent (→ moderating). It is the AI's,
// so it sits in the AI column under the same "AI" labelling, and the student
// can copy it as text to rebuild in their own document. The boxes are an
// ordered list, so a screen reader hears the same content in the same order;
// the arrows are decoration.

export function FrameworkDiagramView({ diagram }: { diagram: FrameworkDiagram }) {
  const [copied, setCopied] = useState(false);
  const boxes = diagramBoxes(diagram);

  async function copy() {
    try {
      await navigator.clipboard.writeText(diagramAsText(diagram));
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }

  return (
    <figure aria-labelledby="framework-diagram-label" className="mx-5 mt-[18px] space-y-3 rounded-panel border border-dashed border-border-stronger px-4 py-3.5">
      <figcaption className="flex items-center justify-between gap-3">
        <span id="framework-diagram-label" className="text-meta font-medium text-faint">AI diagram</span>
        <Button type="button" size="sm" variant="ghost" onClick={copy}>
          {copied ? "Copied" : "Copy as text"}
        </Button>
      </figcaption>
      <ol className="flex flex-col items-stretch gap-2 @xl:flex-row @xl:items-center">
        {boxes.map((box, index) => (
          <li key={box.title} className="flex min-w-0 flex-1 flex-col items-stretch gap-2 @xl:flex-row @xl:items-center">
            {index > 0 ? (
              <ArrowRightIcon aria-hidden className="size-4 shrink-0 self-center rotate-90 text-faint @xl:rotate-0" />
            ) : null}
            <div className="min-w-0 flex-1 rounded-control border border-border-strong bg-surface px-3 py-2.5">
              <h5 className="text-label font-medium text-faint">{box.title}</h5>
              <ul className="mt-1 space-y-0.5 text-meta text-foreground">
                {box.items.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            </div>
          </li>
        ))}
      </ol>
    </figure>
  );
}
