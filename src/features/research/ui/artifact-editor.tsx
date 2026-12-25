"use client";

import { useActionState, useState, type ReactNode } from "react";
import {
  updateArtifactAction,
  type EditArtifactFormState,
} from "@/src/features/research/actions/synthesis";
import { writtenByLine } from "@/src/features/research/domain/written-by";
import { WrittenBy } from "@/src/features/research/ui/written-by";
import { Button } from "@/src/ui/button";
import { Textarea } from "@/src/ui/textarea";
import { useOpenUntilSaved } from "@/src/ui/hooks/use-open-until-saved";

// Correcting a generated artifact by hand.
//
// Free — no provider, no meter — for the reason summary-editor.tsx gives:
// regenerating rewrites all three artifacts and spends a generation, while
// this fixes the sentence that is wrong. That trade is the whole reason
// `editedAt` exists, and why a regeneration clears it: the marker saying a
// human corrected the text must not survive the text it described.
//
// The editor is JSON rather than a per-field form, deliberately. The three
// artifacts have three different shapes, a shape-aware editor for each would
// be three surfaces to keep in step with the model's schema, and the students
// who reach for this are correcting a claim's wording — which is legible in
// the JSON. The action re-reads the result through the domain reader, so a
// malformed edit is refused rather than stored.

export function ArtifactEditor({
  projectId,
  artifactId,
  content,
  editedAt,
  provider,
  wasBackup,
  children,
}: {
  projectId: string;
  artifactId: string;
  content: unknown;
  editedAt: Date | null;
  provider: string | null;
  wasBackup: boolean | null;
  /** The rendered artifact, shown when the editor is closed. */
  children: ReactNode;
}) {
  const [state, formAction, pending] = useActionState<
    EditArtifactFormState,
    FormData
  >(updateArtifactAction, {});
  const [editing, setEditing] = useOpenUntilSaved(state);
  const [draft, setDraft] = useState(() => JSON.stringify(content, null, 2));

  if (editing) {
    return (
      <form action={formAction} className="space-y-3">
        <input type="hidden" name="artifactId" value={artifactId} />
        <input type="hidden" name="projectId" value={projectId} />

        {state.message ? (
          <p className="rounded-panel border border-warning/45 px-4 py-3 text-ui text-warning">
            {state.message}
          </p>
        ) : null}

        <label className="block space-y-2">
          <span className="text-label font-medium text-faint">
            Correct this analysis
          </span>
          <Textarea
            name="content"
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            rows={18}
            spellCheck={false}
            className="font-mono text-meta leading-6"
          />
        </label>

        <p className="text-meta leading-5 text-muted">
          Source ids on a claim are the ones the validator resolved. Removing
          them all turns a finding into an unanchored interpretation, which is
          what it would be.
        </p>

        <div className="flex flex-wrap gap-3">
          <Button type="submit" size="sm" disabled={pending}>
            {pending ? "Saving..." : "Save correction"}
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => setEditing(false)}
            disabled={pending}
          >
            Cancel
          </Button>
        </div>
      </form>
    );
  }

  return (
    <div className="space-y-3">
      {children}

      <WrittenBy provider={provider} wasBackup={wasBackup} edited={editedAt !== null} />

      <div className="flex flex-wrap items-center gap-3">
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={() => setEditing(true)}
        >
          Correct this
        </Button>
        {editedAt ? (
          <span className="text-meta font-medium text-muted">
            {/* The line above already says who edited it, when it names the AI. */}
            {writtenByLine({ provider })
              ? "Regenerating replaces your version."
              : "Corrected by you — regenerating replaces your version."}
          </span>
        ) : null}
      </div>
    </div>
  );
}
