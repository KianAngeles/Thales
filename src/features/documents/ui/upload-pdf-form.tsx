"use client";

import { useCallback, useId, useRef } from "react";
import {
  uploadPdfDocumentAction,
  type UploadDocumentFormState,
} from "@/src/features/documents/actions/uploads";
import { useRegisterDocumentsUploadHandler } from "@/src/features/documents/ui/documents-upload-context";
import { PrivateDetailsNote } from "@/src/features/documents/ui/private-details-note";
import { UploadProgress, usePdfUpload } from "@/src/features/documents/ui/upload-progress";
import { Button } from "@/src/ui/button";
import { Input } from "@/src/ui/input";
import type { CollectionSummary } from "@/src/features/documents/domain/types";

export function UploadPdfForm({
  collections,
}: {
  collections: CollectionSummary[];
}) {
  const { state, submit, pending, step } = usePdfUpload<UploadDocumentFormState>(
    uploadPdfDocumentAction,
    {},
  );

  const fileInputRef = useRef<HTMLInputElement>(null);
  const privateNoteId = useId();

  const attachFile = useCallback((file: File) => {
    // Off while a file is being sent, so the form keeps showing that file.
    if (!fileInputRef.current || fileInputRef.current.disabled) {
      return;
    }

    const dataTransfer = new DataTransfer();
    dataTransfer.items.add(file);
    fileInputRef.current.files = dataTransfer.files;
    fileInputRef.current.dispatchEvent(new Event("change", { bubbles: true }));
    fileInputRef.current.scrollIntoView({ behavior: "smooth", block: "center" });
  }, []);

  useRegisterDocumentsUploadHandler(attachFile);

  return (
    <form onSubmit={submit} className="space-y-4">
      <label className="block space-y-2">
        <span className="text-ui font-semibold text-foreground">
          Document title
        </span>
        <Input
          name="title"
          placeholder="Optional. Defaults to the PDF filename."
          maxLength={120}
        />
        {!pending && state.fieldErrors?.title ? (
          <span role="alert" className="text-ui text-warning">{state.fieldErrors.title}</span>
        ) : null}
      </label>

      {collections.length > 0 ? (
        <label className="block space-y-2">
          <span className="text-ui font-semibold text-foreground">Collection</span>
          <select
            name="collectionId"
            defaultValue=""
            className="h-12 w-full rounded-panel border border-border bg-surface px-4 text-ui text-foreground outline-none focus:border-primary focus:ring-4 focus:ring-ring"
          >
            <option value="">No collection</option>
            {collections.map((collection) => (
              <option key={collection.id} value={collection.id}>
                {collection.name}
              </option>
            ))}
          </select>
        </label>
      ) : null}

      <label className="block space-y-2">
        <span className="text-ui font-semibold text-foreground">PDF file</span>
        <Input
          ref={fileInputRef}
          name="file"
          type="file"
          accept="application/pdf,.pdf"
          required
          disabled={pending}
          aria-describedby={privateNoteId}
          className="h-auto px-3 py-3 file:mr-4 file:rounded-full file:border file:border-border file:bg-surface-2 file:px-4 file:py-2 file:text-ui file:font-semibold file:text-foreground"
        />
        {!pending && state.fieldErrors?.file ? (
          <span role="alert" className="text-ui text-warning">{state.fieldErrors.file}</span>
        ) : null}
      </label>

      <PrivateDetailsNote id={privateNoteId} />

      <p className="text-ui leading-6 text-muted">
        Up to 20 MB. Text is read from the PDF as it uploads so you can search
        it, summarize it, and ask questions about it.
      </p>

      <div>
        <UploadProgress step={step} message={state.message} />
        <Button type="submit" size="lg" className="w-full" disabled={pending}>
          Upload PDF
        </Button>
      </div>
    </form>
  );
}
