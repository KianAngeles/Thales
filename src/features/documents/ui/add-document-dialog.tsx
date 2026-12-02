"use client";

import { useCallback, useState } from "react";
import type { SVGProps } from "react";
import { CreateDocumentForm } from "@/src/features/documents/ui/create-document-form";
import { useRegisterDocumentsFormOpener } from "@/src/features/documents/ui/documents-upload-context";
import { UploadPdfForm } from "@/src/features/documents/ui/upload-pdf-form";
import { Button } from "@/src/ui/button";
import { Dialog } from "@/src/ui/dialog";
import { tabPanelId, Tabs } from "@/src/ui/tabs";
import { useSignInPrompt } from "@/src/features/auth/ui/sign-in-prompt";
import type { CollectionSummary } from "@/src/features/documents/domain/types";

function UploadIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" {...props}>
      <path
        d="M12 16V4M6 10l6-6 6 6M4 20h16"
        stroke="currentColor"
        strokeWidth="2.2"
        strokeLinecap="round"
        strokeLinejoin="round"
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

  const closeDialog = useCallback(() => setOpen(false), []);

  return (
    <>
      <div className="flex gap-2">
        <Button
          variant="secondary"
          size="sm"
          onClick={() =>
            requireAuth(() => {
              setTab("notes");
              setOpen(true);
            })
          }
        >
          Write notes
        </Button>
        <Button size="sm" onClick={openForUpload}>
          <UploadIcon className="size-3.5" />
          Upload PDF
        </Button>
      </div>

      {/*
        Kept mounted while closed so the upload form stays registered as the
        drop target — unmounting it would break drag and drop on this page.
      */}
      <Dialog
        open={open}
        onClose={closeDialog}
        title="Add a document"
        description="Upload a PDF or paste your own notes. Either way you can summarize it, turn it into flashcards, and quiz yourself on it."
        keepMounted
      >
        <button
          type="button"
          aria-label="Close"
          onClick={closeDialog}
          className="absolute right-5 top-5 rounded-full p-2 text-muted transition hover:bg-surface-strong hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <CloseIcon className="size-4" />
        </button>

        <Tabs
          label="Document source"
          items={tabs.map((entry) => ({
            value: entry.id,
            label: entry.label,
          }))}
          value={tab}
          onChange={setTab}
          idPrefix="add-document-source"
        />

        {/* Both forms stay mounted so switching tabs never discards typing. */}
        <div className="mt-5">
          <div
            id={tabPanelId("add-document-source", "pdf")}
            role="tabpanel"
            aria-labelledby="add-document-source-tab-pdf"
            hidden={tab !== "pdf"}
          >
            <UploadPdfForm collections={collections} />
          </div>
          <div
            id={tabPanelId("add-document-source", "notes")}
            role="tabpanel"
            aria-labelledby="add-document-source-tab-notes"
            hidden={tab !== "notes"}
          >
            <CreateDocumentForm collections={collections} />
          </div>
        </div>
      </Dialog>
    </>
  );
}
