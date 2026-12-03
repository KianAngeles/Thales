"use client";

import { useActionState, useCallback, useRef } from "react";
import {
  uploadPdfDocumentAction,
  type UploadDocumentFormState,
} from "@/src/features/documents/actions/uploads";
import { useRegisterDocumentsUploadHandler } from "@/src/features/documents/ui/documents-upload-context";
import { Button } from "@/src/ui/button";
import { Input } from "@/src/ui/input";
import type { CollectionSummary } from "@/src/features/documents/domain/types";

export function UploadPdfForm({
  collections,
}: {
  collections: CollectionSummary[];
}) {
  const [state, formAction, pending] = useActionState<
    UploadDocumentFormState,
    FormData
  >(uploadPdfDocumentAction, {});

  const formRef = useRef<HTMLFormElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const attachFile = useCallback((file: File) => {
    if (!fileInputRef.current) {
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
    <form ref={formRef} action={formAction} className="space-y-4">
      {state.message ? (
        <div className="rounded-panel border border-warning/45 px-4 py-3 text-ui text-warning">
          {state.message}
        </div>
      ) : null}

      <label className="block space-y-2">
        <span className="text-ui font-semibold text-foreground">
          Document title
        </span>
        <Input
          name="title"
          placeholder="Optional. Defaults to the PDF filename."
          maxLength={120}
        />
        {state.fieldErrors?.title ? (
          <span className="text-ui text-warning">{state.fieldErrors.title}</span>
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
          className="h-auto px-3 py-3 file:mr-4 file:rounded-full file:border file:border-border file:bg-surface-2 file:px-4 file:py-2 file:text-ui file:font-semibold file:text-foreground"
        />
        {state.fieldErrors?.file ? (
          <span className="text-ui text-warning">{state.fieldErrors.file}</span>
        ) : null}
      </label>

      <p className="text-ui leading-6 text-muted">
        Up to 20 MB. Text is read from the PDF as it uploads so you can search
        it, summarize it, and ask questions about it.
      </p>

      <Button type="submit" size="lg" className="w-full" disabled={pending}>
        {pending ? "Uploading PDF..." : "Upload PDF"}
      </Button>
    </form>
  );
}
