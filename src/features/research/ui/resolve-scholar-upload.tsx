"use client";

import { useActionState } from "react";
import { resolveScholarUploadAction } from "@/src/features/research/actions/scholar";
import { Button } from "@/src/ui/button";

export function ResolveScholarUpload({ projectId, offer }: {
  projectId: string; offer: { title: string; sourceId: string; documentId: string };
}) {
  const [state, submit, pending] = useActionState(resolveScholarUploadAction, {});
  if (state.saved) return <p role="status" className="text-ui">{state.message}</p>;
  return (
    <form action={submit} className="space-y-2 border-t border-border pt-3">
      <input type="hidden" name="projectId" value={projectId} />
      <input type="hidden" name="sourceId" value={offer.sourceId} />
      <input type="hidden" name="documentId" value={offer.documentId} />
      <p className="text-ui">This PDF appears to match <span className="font-semibold">{offer.title}</span>.</p>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" name="choice" value="attach" size="sm" disabled={pending}>Attach to existing source</Button>
        <Button type="submit" name="choice" value="separate" size="sm" variant="secondary" disabled={pending}>Keep as separate source</Button>
      </div>
      {state.message ? <p role="alert" className="text-ui text-warning">{state.message}</p> : null}
    </form>
  );
}
