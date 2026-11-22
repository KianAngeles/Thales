"use client";

import { useActionState } from "react";
import { attachScholarPdfAction } from "@/src/features/research/actions/scholar";
import { Button } from "@/src/ui/button";
import { Input } from "@/src/ui/input";

export function AttachScholarPdf({ projectId, sourceId, expanded }: {
  projectId: string; sourceId: string; expanded: boolean;
}) {
  const [state, submit, pending] = useActionState(attachScholarPdfAction, {});
  return (
    <details open={expanded || undefined} className="space-y-3">
      <summary className="cursor-pointer font-semibold text-foreground">Upload a PDF to this source</summary>
      <form action={submit} className="space-y-3">
        <input type="hidden" name="projectId" value={projectId} />
        <input type="hidden" name="sourceId" value={sourceId} />
        <label className="block space-y-2 text-sm">
          <span>Select a PDF</span>
          <Input name="file" type="file" accept="application/pdf,.pdf" required className="h-auto py-2" />
        </label>
        <Button type="submit" size="sm" disabled={pending}>{pending ? "Attaching…" : "Attach PDF"}</Button>
        {state.message ? <p role={state.saved ? "status" : "alert"} className="text-sm">{state.message}</p> : null}
      </form>
    </details>
  );
}
