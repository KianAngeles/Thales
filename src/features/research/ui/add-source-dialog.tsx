"use client";

import { useActionState, useRef, useState } from "react";
import {
  addUploadedSourceAction,
  type SourceFormState,
} from "@/src/features/research/actions/sources";
import { ManualSourceForm } from "@/src/features/research/ui/manual-source-form";
import { Button } from "@/src/ui/button";
import { Dialog } from "@/src/ui/dialog";
import { Spinner } from "@/src/ui/spinner";
import { Segmented } from "@/src/ui/segmented";

// The three ways in, one of which is not built yet.
//
// The search stub is disabled and says so rather than being hidden. §5 asks
// for it visible: a student deciding whether to type forty citations by hand
// deserves to know that finding them is coming, and a feature that appears
// later with no warning reads as a tool that keeps changing shape.

type Route = "upload" | "manual";

export function AddSourceDialog({
  projectId,
  atCap,
  sourceCount,
  maxSources,
}: {
  projectId: string;
  atCap: boolean;
  sourceCount: number;
  maxSources: number;
}) {
  const [open, setOpen] = useState(false);
  const [route, setRoute] = useState<Route>("upload");

  return (
    <>
      <Button
        type="button"
        size="sm"
        onClick={() => setOpen(true)}
        disabled={atCap}
        title={
          atCap
            ? `This project already has ${maxSources} sources, which is the limit.`
            : undefined
        }
      >
        Add a source
      </Button>

      {atCap ? (
        <p className="w-full text-sm leading-6 text-warning">
          {`${sourceCount} of ${maxSources} sources — this project is full. Remove one before adding another.`}
        </p>
      ) : null}

      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        title="Add a source"
        size="lg"
      >
        <div className="flex flex-wrap items-center gap-3">
          <Segmented
            label="How to add this source"
            value={route}
            onChange={setRoute}
            options={[
              { value: "upload", label: "Upload a PDF" },
              { value: "manual", label: "Enter it by hand" },
            ]}
          />
          {/* Outside the Segmented rather than a disabled option inside it:
              that control is a radiogroup with roving focus, and a member
              that cannot be chosen would be a stop on the arrow-key path to
              nowhere. §5 asks for it visible and greyed out, which is what a
              disabled button already is. */}
          <Button type="button" variant="secondary" size="sm" disabled>
            Search — coming soon
          </Button>
        </div>

        <div className="mt-5">
          {route === "upload" ? (
            <UploadSourceForm
              projectId={projectId}
              onSaved={() => setOpen(false)}
            />
          ) : null}

          {route === "manual" ? (
            <ManualSourceForm
              projectId={projectId}
              onSaved={() => setOpen(false)}
            />
          ) : null}

          <p className="mt-5 text-xs leading-5 text-muted">
            Searching Crossref and OpenAlex by title or DOI is coming later.
            Until then, upload the PDF or enter the citation by hand.
          </p>
        </div>
      </Dialog>
    </>
  );
}

function UploadSourceForm({
  projectId,
  onSaved,
}: {
  projectId: string;
  onSaved: () => void;
}) {
  const [state, formAction, pending] = useActionState<SourceFormState, FormData>(
    addUploadedSourceAction,
    {},
  );
  const [fileName, setFileName] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [seenState, setSeenState] = useState(state);

  if (state !== seenState) {
    setSeenState(state);

    if (state.saved) {
      onSaved();
    }
  }

  return (
    <form action={formAction} className="space-y-4">
      <input type="hidden" name="projectId" value={projectId} />

      <label className="block space-y-2">
        <span className="text-xs font-semibold uppercase tracking-[0.16em] text-muted">
          The PDF
        </span>
        <input
          ref={inputRef}
          type="file"
          name="file"
          accept="application/pdf"
          required
          onChange={(event) =>
            setFileName(event.target.files?.[0]?.name ?? null)
          }
          className="block w-full rounded-2xl border border-border bg-surface px-4 py-3 text-sm text-foreground file:mr-4 file:rounded-full file:border-0 file:bg-primary file:px-4 file:py-1.5 file:text-sm file:font-semibold file:text-on-primary"
        />
      </label>

      {fileName ? (
        <p className="text-sm text-muted">{`Selected: ${fileName}`}</p>
      ) : null}

      {/* A duplicate is reported here rather than as an error: the PDF is
          already in the project, which is information, not a failure. */}
      {state.message ? (
        <p className="rounded-2xl border border-warning/20 bg-warning/10 px-4 py-3 text-sm leading-6 text-warning">
          {state.message}
        </p>
      ) : null}

      <p className="text-xs leading-5 text-muted">
        The citation is filled in automatically where it can be, and shows as
        unconfirmed until you check it. A scanned PDF is still added — you can
        cite it, but nothing here can read it.
      </p>

      <Button type="submit" disabled={pending}>
        {pending ? <Spinner className="size-4 animate-spin" /> : null}
        {pending ? "Uploading..." : "Add source"}
      </Button>
    </form>
  );
}
