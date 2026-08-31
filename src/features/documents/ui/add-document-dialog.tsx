"use client";

import { useCallback, useEffect, useState } from "react";
import type { SVGProps } from "react";
import { CreateDocumentForm } from "@/src/features/documents/ui/create-document-form";
import { useRegisterDocumentsFormOpener } from "@/src/features/documents/ui/documents-upload-context";
import { UploadPdfForm } from "@/src/features/documents/ui/upload-pdf-form";
import { Button } from "@/src/ui/button";
import { useSignInPrompt } from "@/app/_components/auth/sign-in-prompt";
import type { CollectionSummary } from "@/src/features/documents/server/collections";

function PlusIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" {...props}>
      <path
        d="M12 5v14M5 12h14"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
      />
    </svg>
  );
}

function CloseIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" {...props}>
      <path
        d="m6 6 12 12M18 6 6 18"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
      />
    </svg>
  );
}

type AddDocumentTab = "pdf" | "notes";

const tabs: Array<{ id: AddDocumentTab; label: string }> = [
  { id: "pdf", label: "Upload a PDF" },
  { id: "notes", label: "Write notes" },
];

export function AddDocumentDialog({
  collections,
}: {
  collections: CollectionSummary[];
}) {
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<AddDocumentTab>("pdf");
  const { requireAuth } = useSignInPrompt();

  // A dropped PDF should land in front of the user, on the right tab.
  //
  // Gated here rather than on the form's submit: this is also the drop-target
  // path, and uploads run to 20 MB, so refusing before a file is ever attached
  // beats refusing after it has been sent.
  const openForUpload = useCallback(() => {
    requireAuth(() => {
      setTab("pdf");
      setOpen(true);
    });
  }, [requireAuth]);

  useRegisterDocumentsFormOpener(openForUpload);

  useEffect(() => {
    if (!open) {
      return;
    }

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setOpen(false);
      }
    }

    document.addEventListener("keydown", handleKeyDown);

    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [open]);

  return (
    <>
      <Button onClick={() => requireAuth(() => setOpen(true))} className="gap-2">
        <PlusIcon className="size-4" />
        Add document
      </Button>

      {/*
        Kept mounted while closed so the upload form stays registered as the
        drop target — unmounting it would break drag and drop on this page.
      */}
      <div
        className={open ? "fixed inset-0 z-50 flex items-start justify-center overflow-y-auto p-4 sm:p-8" : "hidden"}
        role="dialog"
        aria-modal="true"
        aria-label="Add a document"
      >
        <button
          type="button"
          aria-label="Close"
          tabIndex={-1}
          onClick={() => setOpen(false)}
          className="fixed inset-0 cursor-default bg-foreground/25 backdrop-blur-sm"
        />

        <div className="relative my-auto w-full max-w-lg rounded-[28px] border border-border bg-surface p-6 shadow-[var(--shadow)]">
          <div className="flex items-start justify-between gap-4">
            <div>
              <h2 className="font-serif text-2xl text-foreground">Add a document</h2>
              <p className="mt-1.5 text-sm leading-6 text-muted">
                Upload a PDF or paste your own notes. Either way you can summarize
                it, turn it into flashcards, and quiz yourself on it.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setOpen(false)}
              aria-label="Close"
              className="-mr-1 -mt-1 rounded-full p-2 text-muted hover:bg-surface-strong hover:text-foreground"
            >
              <CloseIcon className="size-4" />
            </button>
          </div>

          <div
            role="tablist"
            aria-label="Document source"
            className="mt-5 flex gap-1 rounded-full border border-border bg-background/70 p-1"
          >
            {tabs.map((entry) => (
              <button
                key={entry.id}
                type="button"
                role="tab"
                aria-selected={tab === entry.id}
                onClick={() => setTab(entry.id)}
                className={[
                  "flex-1 rounded-full px-4 py-2 text-sm font-semibold",
                  tab === entry.id
                    ? "bg-surface text-foreground shadow-[0_1px_3px_rgba(0,0,0,0.06)]"
                    : "text-muted hover:text-foreground",
                ].join(" ")}
              >
                {entry.label}
              </button>
            ))}
          </div>

          {/* Both forms stay mounted so switching tabs never discards typing. */}
          <div className="mt-5">
            <div hidden={tab !== "pdf"}>
              <UploadPdfForm collections={collections} />
            </div>
            <div hidden={tab !== "notes"}>
              <CreateDocumentForm collections={collections} />
            </div>
          </div>
        </div>
      </div>
    </>
  );
}
