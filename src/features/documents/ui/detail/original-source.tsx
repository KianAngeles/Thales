"use client";

import { useState, type ReactNode } from "react";
import { buttonVariants } from "@/src/ui/button";

/**
 * The Original tab for an uploaded PDF: the text that was extracted from it,
 * or the PDF itself, plus a way out to the file in a new tab.
 *
 * Both views arrive rendered from the server. The PDF one mounts only once
 * it is first shown, because the viewer sizes its pages from its container
 * and a hidden container measures zero.
 */
export function OriginalSource({
  label,
  fileUrl,
  text,
  pdf,
  initialMode,
}: {
  /** "file.pdf · 2.4 MB · added Aug 4", in mono above the page. */
  label: string;
  fileUrl: string;
  /** Null when no text could be extracted; the tab then opens on the PDF. */
  text: ReactNode | null;
  pdf: ReactNode;
  initialMode: "text" | "pdf";
}) {
  const [mode, setMode] = useState<"text" | "pdf">(text ? initialMode : "pdf");
  const [pdfOpened, setPdfOpened] = useState(mode === "pdf");

  function show(next: "text" | "pdf") {
    setMode(next);
    if (next === "pdf") {
      setPdfOpened(true);
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="min-w-0 truncate font-mono text-label text-faint">{label}</span>
        <div className="flex gap-1.5">
          {text ? (
            <div role="group" aria-label="Show the original as" className="flex gap-1.5">
              {(["text", "pdf"] as const).map((option) => (
                <button
                  key={option}
                  type="button"
                  aria-pressed={mode === option}
                  onClick={() => show(option)}
                  className={[
                    "h-[26px] rounded-row border px-2.5 text-meta focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    mode === option
                      ? "border-border-stronger bg-active text-foreground"
                      : "border-border-strong text-muted hover:text-foreground",
                  ].join(" ")}
                >
                  {option === "text" ? "Text" : "PDF"}
                </button>
              ))}
            </div>
          ) : null}
          <a
            href={fileUrl}
            target="_blank"
            rel="noreferrer"
            className={buttonVariants({ variant: "secondary", size: "sm", className: "h-[26px] px-2.5 text-meta font-normal text-muted" })}
          >
            Open PDF
          </a>
        </div>
      </div>

      {text ? <div hidden={mode !== "text"}>{text}</div> : null}
      <div hidden={mode !== "pdf"}>{pdfOpened ? pdf : null}</div>
    </div>
  );
}
