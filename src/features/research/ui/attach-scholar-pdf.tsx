"use client";

import { useId, useRef } from "react";
import { PrivateDetailsNote } from "@/src/features/documents/ui/private-details-note";
import { UploadProgress, usePdfUpload } from "@/src/features/documents/ui/upload-progress";
import { attachScholarPdfAction } from "@/src/features/research/actions/scholar";
import { Button } from "@/src/ui/button";
import { Input } from "@/src/ui/input";

export function AttachScholarPdf({ projectId, sourceId, expanded }: {
  projectId: string; sourceId: string; expanded: boolean;
}) {
  const form = useRef<HTMLFormElement>(null);
  const privateNoteId = useId();
  const { state, submit, pending, step } = usePdfUpload<Awaited<ReturnType<typeof attachScholarPdfAction>>>(
    async (previous, fields) => {
      const result = await attachScholarPdfAction(previous, fields);
      // Only a refused file stays chosen, to try again.
      if (result.saved) form.current?.reset();
      return result;
    },
    {},
  );
  return (
    <details open={expanded || undefined} className="space-y-3">
      <summary className="cursor-pointer font-semibold text-foreground">Upload a PDF to this source</summary>
      <form ref={form} onSubmit={submit} className="space-y-3">
        <input type="hidden" name="projectId" value={projectId} />
        <input type="hidden" name="sourceId" value={sourceId} />
        <label className="block space-y-2 text-ui">
          <span>Select a PDF</span>
          <Input name="file" type="file" accept="application/pdf,.pdf" required disabled={pending}
            aria-describedby={privateNoteId} className="h-auto py-2" />
        </label>
        <PrivateDetailsNote id={privateNoteId} />
        <UploadProgress step={step} />
        <Button type="submit" size="sm" disabled={pending}>{pending ? "Attaching…" : "Attach PDF"}</Button>
        {!pending && state.message ? <p role={state.saved ? "status" : "alert"} className="text-ui">{state.message}</p> : null}
      </form>
    </details>
  );
}
