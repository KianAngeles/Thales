"use client";

import { useActionState, useCallback, useState } from "react";
import {
  confirmSourceMetadataAction,
  type SourceFormState,
} from "@/src/features/research/actions/sources";
import {
  MAX_SOURCE_AUTHORS,
  SOURCE_ABSTRACT_MAX_LENGTH,
  SOURCE_FIELD_MAX_LENGTH,
  SOURCE_TITLE_MAX_LENGTH,
} from "@/src/features/research/domain/limits";
import type { SourceAuthor } from "@/src/features/research/domain/source-fields";
import { UnverifiedMetadataBadge } from "@/src/features/research/ui/access-badge";
import { FillDetailsWithAi } from "@/src/features/research/ui/fill-details-with-ai";
import { Badge } from "@/src/ui/badge";
import { Button } from "@/src/ui/button";
import { Input } from "@/src/ui/input";
import { Textarea } from "@/src/ui/textarea";
import { useOpenUntilSaved } from "@/src/ui/hooks/use-open-until-saved";

// Checking the citation, which is the only thing that confirms it.
//
// Until this existed the row could say "Unconfirmed citation" with no way to
// do anything about it — the badge asserted a state and implied an action that
// was not there. Everything the machine filled in is editable here, because
// the point is not to approve what it guessed but to correct it: a wrong
// auto-filled citation is worse than a blank one, and this is where a student
// finds out which they have.
//
// The abstract sits in this form for a reason beyond completeness. `access` is
// derived from what is stored, and a source with an abstract is
// `ABSTRACT_ONLY` — citable *and* screenable — rather than `METADATA_ONLY`.
// Nothing else in the app writes that column, so this box is what makes the
// middle tier reachable at all.

function FieldLabel({ children }: { children: React.ReactNode }) {
  return (
    <span className="text-label font-medium text-faint">
      {children}
    </span>
  );
}

export type SourceMetadata = {
  title: string;
  authors: SourceAuthor[];
  year: number | null;
  publication: string | null;
  doi: string | null;
  url: string | null;
  publisher: string | null;
  volume: string | null;
  issue: string | null;
  pages: string | null;
  abstract: string | null;
  metadataVerified: boolean;
};

export function SourceMetadataForm({
  projectId,
  sourceId,
  metadata,
  canFillWithAi,
}: {
  projectId: string;
  sourceId: string;
  /** Unconfirmed, readable document, no authors, year or DOI: see isEligibleForAiDetails. */
  canFillWithAi: boolean;
  metadata: SourceMetadata;
}) {
  const [state, formAction, pending] = useActionState<SourceFormState, FormData>(
    confirmSourceMetadataAction,
    {},
  );
  const [editing, setEditing] = useOpenUntilSaved(state);
  // A successful fill makes the source ineligible on the refreshed page; the
  // button stays mounted until then so the student still reads what happened.
  const [filledHere, setFilledHere] = useState(false);
  const markFilled = useCallback(() => setFilledHere(true), []);
  const [authors, setAuthors] = useState<SourceAuthor[]>(
    metadata.authors.length > 0 ? metadata.authors : [{ family: "", given: "" }],
  );

  if (!editing) {
    return (
      <div className="space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="text-label font-medium text-faint">
            Citation
          </h3>
          {metadata.metadataVerified ? (
            <Badge size="sm" tone="success">
              Confirmed
            </Badge>
          ) : (
            <UnverifiedMetadataBadge />
          )}
        </div>

        {metadata.metadataVerified ? (
          <p className="text-ui leading-6 text-muted">
            You have checked this citation. Edit it again if something changes.
          </p>
        ) : (
          <p className="text-ui leading-6 text-muted">
            Nobody has checked these details. Whatever could be read off the PDF
            was filled in automatically, and automatic is not the same as right
            — confirm it before it reaches your reference list.
          </p>
        )}

        <Button
          type="button"
          variant={metadata.metadataVerified ? "secondary" : "primary"}
          size="sm"
          onClick={() => setEditing(true)}
        >
          {metadata.metadataVerified ? "Edit citation" : "Check the citation"}
        </Button>

        {canFillWithAi || filledHere ? (
          <FillDetailsWithAi projectId={projectId} sourceIds={[sourceId]} onFilled={markFilled} />
        ) : null}
      </div>
    );
  }

  return (
    <form action={formAction} className="space-y-5">
      <input type="hidden" name="sourceId" value={sourceId} />
      <input type="hidden" name="authors" value={JSON.stringify(authors)} />

      <h3 className="text-label font-medium text-faint">
        Check the citation
      </h3>

      {state.message ? (
        <p className="rounded-panel border border-warning/45 px-4 py-3 text-ui text-warning">
          {state.message}
        </p>
      ) : null}

      <div className="space-y-2">
        <label className="block space-y-2">
          <FieldLabel>Title</FieldLabel>
          <Input
            name="title"
            defaultValue={metadata.title}
            required
            maxLength={SOURCE_TITLE_MAX_LENGTH}
            aria-describedby={state.fieldErrors?.title ? "title-error" : undefined}
          />
        </label>
        {/* Outside the label, not inside it. Anything nested in a <label>
            joins the field accessible name, so an error message there makes a
            screen reader announce the input as "Title Give the source a
            title." — the message belongs in aria-describedby. */}
        {state.fieldErrors?.title ? (
          <p id="title-error" className="text-ui text-warning">
            {state.fieldErrors.title}
          </p>
        ) : null}
      </div>

      <div className="space-y-2">
        <FieldLabel>Authors</FieldLabel>
        {authors.map((author, index) => (
          <div key={index} className="flex flex-wrap gap-2">
            <Input
              value={author.family}
              aria-label={`Author ${index + 1} family name`}
              placeholder="Family name"
              className="min-w-[9rem] flex-1"
              onChange={(event) =>
                setAuthors(
                  authors.map((entry, position) =>
                    position === index
                      ? { ...entry, family: event.target.value }
                      : entry,
                  ),
                )
              }
            />
            <Input
              value={author.given}
              aria-label={`Author ${index + 1} given name`}
              placeholder="Given name"
              className="min-w-[9rem] flex-1"
              onChange={(event) =>
                setAuthors(
                  authors.map((entry, position) =>
                    position === index
                      ? { ...entry, given: event.target.value }
                      : entry,
                  ),
                )
              }
            />
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() =>
                setAuthors(authors.filter((_, position) => position !== index))
              }
            >
              Remove
            </Button>
          </div>
        ))}
        {authors.length < MAX_SOURCE_AUTHORS ? (
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => setAuthors([...authors, { family: "", given: "" }])}
          >
            Add another author
          </Button>
        ) : null}
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-2">
          <label className="block space-y-2">
            <FieldLabel>Year</FieldLabel>
            <Input
              name="year"
              inputMode="numeric"
              defaultValue={metadata.year === null ? "" : String(metadata.year)}
              aria-describedby={state.fieldErrors?.year ? "year-error" : undefined}
            />
          </label>
          {state.fieldErrors?.year ? (
            <p id="year-error" className="text-ui text-warning">
              {state.fieldErrors.year}
            </p>
          ) : null}
        </div>
        <label className="block space-y-2">
          <FieldLabel>Journal or publisher</FieldLabel>
          <Input
            name="publication"
            defaultValue={metadata.publication ?? ""}
            maxLength={SOURCE_FIELD_MAX_LENGTH}
          />
        </label>
        <label className="block space-y-2">
          <FieldLabel>DOI</FieldLabel>
          <Input
            name="doi"
            defaultValue={metadata.doi ?? ""}
            maxLength={SOURCE_FIELD_MAX_LENGTH}
          />
        </label>
        <label className="block space-y-2">
          <FieldLabel>URL</FieldLabel>
          <Input
            name="url"
            defaultValue={metadata.url ?? ""}
            maxLength={SOURCE_FIELD_MAX_LENGTH}
          />
        </label>
        <label className="block space-y-2">
          <FieldLabel>Publisher</FieldLabel>
          <Input
            name="publisher"
            defaultValue={metadata.publisher ?? ""}
            maxLength={SOURCE_FIELD_MAX_LENGTH}
          />
        </label>
        <label className="block space-y-2">
          <FieldLabel>Volume</FieldLabel>
          <Input
            name="volume"
            defaultValue={metadata.volume ?? ""}
            maxLength={SOURCE_FIELD_MAX_LENGTH}
          />
        </label>
        <label className="block space-y-2">
          <FieldLabel>Issue</FieldLabel>
          <Input
            name="issue"
            defaultValue={metadata.issue ?? ""}
            maxLength={SOURCE_FIELD_MAX_LENGTH}
          />
        </label>
        <label className="block space-y-2">
          <FieldLabel>Pages</FieldLabel>
          <Input
            name="pages"
            defaultValue={metadata.pages ?? ""}
            maxLength={SOURCE_FIELD_MAX_LENGTH}
          />
        </label>
      </div>

      <div className="space-y-2">
        <label className="block space-y-2">
          <FieldLabel>Abstract</FieldLabel>
          <Textarea
            name="abstract"
            defaultValue={metadata.abstract ?? ""}
            maxLength={SOURCE_ABSTRACT_MAX_LENGTH}
            rows={5}
            className="min-h-[132px]"
            placeholder="Paste the abstract if you have it."
            aria-describedby="abstract-hint"
          />
        </label>
        <p id="abstract-hint" className="text-meta leading-5 text-muted">
          Pasting the abstract moves this source from “metadata only” to
          “abstract only”: still not analysed, but usable for screening and
          relevance.
        </p>
      </div>

      <div className="flex flex-wrap gap-3">
        <Button type="submit" disabled={pending}>
          {pending ? "Saving..." : "Confirm citation"}
        </Button>
        <Button
          type="button"
          variant="ghost"
          onClick={() => setEditing(false)}
          disabled={pending}
        >
          Cancel
        </Button>
      </div>
    </form>
  );
}
