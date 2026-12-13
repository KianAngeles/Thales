"use client";

import { useEffect, useId, useMemo, useState } from "react";
import {
  listLibraryForProjectAction, type LibraryAddState, type LibraryPickerItem,
} from "@/src/features/research/actions/library-sources";
import { Button } from "@/src/ui/button";
import { Spinner } from "@/src/ui/spinner";

// The Sources-tab picker: any uploaded Library PDF, added on purpose and free.

const dateFormat = new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeZone: "UTC" });

export function AddFromLibrary({ projectId, state, formAction, pending }: {
  projectId: string;
  state: LibraryAddState;
  formAction: (payload: FormData) => void;
  pending: boolean;
}) {
  const searchId = useId();
  const [items, setItems] = useState<LibraryPickerItem[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());

  // Re-read after each submission, so rows just added show as In project.
  useEffect(() => {
    let current = true;
    listLibraryForProjectAction(projectId).then(
      (list) => { if (current) { setItems(list); setFailed(false); } },
      () => { if (current) setFailed(true); },
    );
    return () => { current = false; };
  }, [projectId, state]);

  const shown = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return (items ?? []).filter((item) => item.title.toLowerCase().includes(needle));
  }, [items, query]);

  const chosen = [...selected].filter((id) => items?.some((item) => item.id === id && item.state === "addable"));

  function toggle(id: string, on: boolean) {
    setSelected((current) => {
      const next = new Set(current);
      if (on) next.add(id); else next.delete(id);
      return next;
    });
  }

  return (
    <form action={formAction} className="space-y-4">
      <input type="hidden" name="projectId" value={projectId} />
      {chosen.map((id) => <input key={id} type="hidden" name="documentId" value={id} />)}

      <div className="space-y-1.5">
        <label htmlFor={searchId} className="block text-label font-medium text-faint">Search your Library</label>
        <input
          id={searchId} type="search" value={query} onChange={(event) => setQuery(event.target.value)}
          className="h-10 w-full rounded-control border border-border bg-surface px-3 text-ui text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        />
      </div>

      {failed ? (
        <p className="text-ui leading-6 text-warning">Your Library could not be loaded. Close this and try again.</p>
      ) : items === null ? (
        <p className="flex items-center gap-2 text-ui text-muted"><Spinner className="size-4 animate-spin" />Loading your Library...</p>
      ) : items.length === 0 ? (
        <p className="text-ui leading-6 text-muted">Nothing in your Library to add yet. Upload a PDF on the Documents page.</p>
      ) : shown.length === 0 ? (
        <p className="text-ui leading-6 text-muted">No document in your Library matches that title.</p>
      ) : (
        <ul className="max-h-72 divide-y divide-border overflow-y-auto rounded-panel border border-border">
          {shown.map((item) => {
            const locked = item.state !== "addable";
            return (
              <li key={item.id} className="px-3.5">
                <label className="flex min-h-11 min-w-0 cursor-pointer items-start gap-3 py-2.5 has-disabled:cursor-default">
                  <input
                    type="checkbox" className="mt-0.5 size-4 shrink-0 accent-primary"
                    checked={!locked && selected.has(item.id)} disabled={locked}
                    onChange={(event) => toggle(item.id, event.target.checked)}
                  />
                  <span className="flex min-w-0 flex-col gap-0.5">
                    <span className="truncate text-ui font-medium text-foreground">{item.title}</span>
                    <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-meta text-muted">
                      <span>{`Added to your Library ${dateFormat.format(new Date(item.createdAt))}`}</span>
                      {item.looksLikePaper ? <span className="font-medium text-foreground">Looks like a paper</span> : null}
                      {item.state === "still-reading" ? <span className="font-medium text-foreground">Still being read</span> : null}
                      {item.state === "in-project" ? <span className="font-medium text-foreground">In project</span> : null}
                    </span>
                  </span>
                </label>
              </li>
            );
          })}
        </ul>
      )}

      {state.message ? (
        <p aria-live="polite" className="rounded-panel border border-border px-4 py-3 text-ui leading-6 text-foreground">{state.message}</p>
      ) : null}

      <Button type="submit" disabled={pending || chosen.length === 0}>
        {pending ? <Spinner className="size-4 animate-spin" /> : null}
        {pending ? "Adding..." : chosen.length > 1 ? `Add ${chosen.length} sources` : "Add source"}
      </Button>
    </form>
  );
}
