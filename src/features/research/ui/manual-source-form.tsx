"use client";

import { useState } from "react";
import type { SourceFormState } from "@/src/features/research/actions/sources";
import {
  MAX_SOURCE_AUTHORS,
  SOURCE_FIELD_MAX_LENGTH,
  SOURCE_TITLE_MAX_LENGTH,
} from "@/src/features/research/domain/limits";
import type { SourceAuthor } from "@/src/features/research/domain/source-fields";
import { Button } from "@/src/ui/button";
import { Input } from "@/src/ui/input";

// A book, a website, an interview — equally first-class with an upload, and
// with no PDF behind it.
//
// Only the title is required. A source someone read but cannot fully cite yet
// is still a source, and the row renders it as unconfirmed rather than the
// form refusing it.

function FieldLabel({ children }: { children: React.ReactNode }) {
  return (
    <span className="text-xs font-semibold uppercase tracking-[0.16em] text-muted">
      {children}
    </span>
  );
}

export function ManualSourceForm({
  projectId,
  state,
  formAction,
  pending,
  initialIdentifier,
}: {
  projectId: string;
  /**
   * The save action, owned by the dialog above.
   *
   * It closes itself with useOpenUntilSaved, which needs the action state to
   * outlive this form. Calling a parent-supplied onSaved during render was
   * the first version, and it set a parent state mid-child-render — the exact
   * thing that hook exists to avoid.
   */
  state: SourceFormState;
  formAction: (payload: FormData) => void;
  pending: boolean;
  initialIdentifier?: string;
}) {
  const [authors, setAuthors] = useState<SourceAuthor[]>([
    { family: "", given: "" },
  ]);

  return (
    <form action={formAction} className="space-y-5">
      <input type="hidden" name="projectId" value={projectId} />
      <input type="hidden" name="authors" value={JSON.stringify(authors)} />

      {state.message ? (
        <p className="rounded-2xl border border-error/15 bg-error/10 px-4 py-3 text-sm text-error">
          {state.message}
        </p>
      ) : null}

      <label className="block space-y-2">
        <FieldLabel>Title</FieldLabel>
        <Input
          name="title"
          required
          maxLength={SOURCE_TITLE_MAX_LENGTH}
          placeholder="Teacher workload and burnout in public secondary schools"
        />
        {state.fieldErrors?.title ? (
          <span className="text-sm text-error">{state.fieldErrors.title}</span>
        ) : null}
      </label>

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
        <label className="block space-y-2">
          <FieldLabel>Year</FieldLabel>
          <Input name="year" inputMode="numeric" placeholder="2019" />
          {state.fieldErrors?.year ? (
            <span className="text-sm text-error">{state.fieldErrors.year}</span>
          ) : null}
        </label>
        <label className="block space-y-2">
          <FieldLabel>Journal or publisher</FieldLabel>
          <Input name="publication" maxLength={SOURCE_FIELD_MAX_LENGTH} />
        </label>
        <label className="block space-y-2">
          <FieldLabel>DOI</FieldLabel>
          <Input name="doi" defaultValue={initialIdentifier?.startsWith("10.") ? initialIdentifier : undefined} maxLength={SOURCE_FIELD_MAX_LENGTH} placeholder="10.1234/…" />
        </label>
        <label className="block space-y-2">
          <FieldLabel>URL</FieldLabel>
          <Input name="url" defaultValue={initialIdentifier && !initialIdentifier.startsWith("10.") ? "https://arxiv.org/abs/" + initialIdentifier : undefined} maxLength={SOURCE_FIELD_MAX_LENGTH} />
        </label>
      </div>

      <p className="text-xs leading-5 text-muted">
        Only the title is required. Anything you leave blank shows as an
        unconfirmed citation until you fill it in.
      </p>

      <Button type="submit" disabled={pending}>
        {pending ? "Adding..." : "Add source"}
      </Button>
    </form>
  );
}
