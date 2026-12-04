"use client";

import Link from "next/link";
import { useActionState, useId, useRef, useState } from "react";
import type { SVGProps } from "react";
import {
  deleteResearchProjectAction,
  renameResearchProjectAction,
  setResearchProjectArchivedAction,
  type ResearchProjectFormState,
} from "@/src/features/research/actions/projects";
import { getProjectMeta } from "@/src/features/research/domain/labels";
import { DELETE_PROJECT_PHRASE } from "@/src/features/research/domain/library";
import { RESEARCH_TITLE_MAX_LENGTH } from "@/src/features/research/domain/limits";
import { getPhase } from "@/src/features/research/domain/phases";
import type { ResearchProjectListItem } from "@/src/features/research/domain/types";
import { phraseMatches } from "@/src/features/settings/domain/data-privacy";
import { Badge } from "@/src/ui/badge";
import { Button } from "@/src/ui/button";
import { Dialog } from "@/src/ui/dialog";
import { Input } from "@/src/ui/input";
import { Menu, MenuItem, MenuSeparator } from "@/src/ui/menu";

// One row per project, answering "where is this and what do I do next?".
//
// The next-step line is the row's reason to exist: a list of titles and dates
// is a file browser, and a student coming back to a thesis after a fortnight
// needs the sentence rather than the timestamp.

const dateFormatter = new Intl.DateTimeFormat("en-US", { dateStyle: "medium" });

const initialState: ResearchProjectFormState = {};

function MoreIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" {...props}>
      <circle cx="12" cy="5" r="1.6" fill="currentColor" />
      <circle cx="12" cy="12" r="1.6" fill="currentColor" />
      <circle cx="12" cy="19" r="1.6" fill="currentColor" />
    </svg>
  );
}

function RenameDialog({
  project,
  open,
  onClose,
}: {
  project: ResearchProjectListItem;
  open: boolean;
  onClose: () => void;
}) {
  const inputId = useId();
  const [state, formAction, pending] = useActionState(
    renameResearchProjectAction,
    initialState,
  );

  return (
    <Dialog open={open} onClose={onClose} title="Rename project">
      <form action={formAction} className="space-y-4">
        <input type="hidden" name="projectId" value={project.id} />
        <div>
          <label
            htmlFor={inputId}
            className="mb-1.5 block text-ui font-medium text-foreground"
          >
            Title
          </label>
          <Input
            id={inputId}
            name="title"
            required
            defaultValue={project.title}
            maxLength={RESEARCH_TITLE_MAX_LENGTH}
            autoComplete="off"
          />
          {state.fieldErrors?.title ? (
            <p className="mt-1.5 text-meta text-warning">
              {state.fieldErrors.title}
            </p>
          ) : null}
        </div>

        <div className="flex flex-wrap gap-3 pt-1">
          <Button type="submit" disabled={pending}>
            {pending ? "Saving…" : "Save title"}
          </Button>
          <Button
            type="button"
            variant="secondary"
            disabled={pending}
            onClick={onClose}
          >
            Cancel
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

function DeleteDialog({
  project,
  open,
  onClose,
}: {
  project: ResearchProjectListItem;
  open: boolean;
  onClose: () => void;
}) {
  const inputId = useId();
  const [typed, setTyped] = useState("");
  const [state, formAction, pending] = useActionState(
    deleteResearchProjectAction,
    initialState,
  );

  // Literally the function the phrase is compared with in the settings rows,
  // so the button can never enable on something a later comparison rejects.
  const matches = phraseMatches(typed, DELETE_PROJECT_PHRASE);

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Delete this project"
      description="Permanent, and it takes everything the project holds with it. Archiving keeps the work and only removes it from the list."
    >
      <form action={formAction} className="space-y-4">
        <input type="hidden" name="projectId" value={project.id} />

        <p className="rounded-panel border border-border-strong bg-surface px-3.5 py-2.5 text-ui text-foreground">
          {project.title}
        </p>

        <div>
          <label
            htmlFor={inputId}
            className="mb-1.5 block text-ui font-medium text-foreground"
          >
            Type <span className="font-mono">{DELETE_PROJECT_PHRASE}</span> to
            confirm
          </label>
          <Input
            id={inputId}
            value={typed}
            autoComplete="off"
            // A password manager offering to fill a confirmation box is noise,
            // and autocapitalise on a phone would fight the phrase.
            autoCapitalize="none"
            spellCheck={false}
            onChange={(event) => setTyped(event.target.value)}
          />
        </div>

        {state.message ? (
          <p role="status" className="text-meta text-warning">
            {state.message}
          </p>
        ) : null}

        <div className="flex flex-wrap gap-3 pt-1">
          <Button variant="danger" type="submit" disabled={pending || !matches}>
            {pending ? "Deleting…" : "Delete project"}
          </Button>
          <Button
            type="button"
            variant="secondary"
            disabled={pending}
            onClick={onClose}
          >
            Cancel
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

export function ProjectCard({
  project,
  sourceCount,
}: {
  project: ResearchProjectListItem;
  /** Saved sources; left out of the line when the page did not count them. */
  sourceCount?: number;
}) {
  const [renaming, setRenaming] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const archived = project.archivedAt !== null;
  const phase = getPhase(project.phase);

  const archiveFormRef = useRef<HTMLFormElement>(null);
  const [, archiveAction] = useActionState(
    setResearchProjectArchivedAction,
    initialState,
  );

  const facts = [
    phase.label,
    sourceCount === undefined ? null : `${sourceCount} ${sourceCount === 1 ? "source" : "sources"}`,
    ...getProjectMeta(project).slice(0, 2),
  ].filter((entry): entry is string => Boolean(entry));

  return (
    <li className="group relative flex items-center gap-3 border-t border-border px-4 py-3 transition-colors first:border-t-0 hover:bg-surface">
      <div className="min-w-0 flex-1">
        <h3 className="truncate text-ui font-medium text-foreground">
          {/* Stretched link: the whole row is the target. The action column
              sits above it so its controls stay clickable. */}
          <Link
            href={`/research/${project.id}`}
            title={project.title}
            className="after:absolute after:inset-0 focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-inset focus-visible:after:ring-ring"
          >
            {project.title}
          </Link>
        </h3>
        <p className="mt-0.5 truncate text-meta text-faint">{facts.join(" · ")}</p>
      </div>

      {archived ? <Badge size="sm">Archived</Badge> : null}

      <div className="relative z-10 flex shrink-0 items-center gap-2">
        <span className="hidden text-meta text-faint sm:inline">
          Updated {dateFormatter.format(project.updatedAt)}
        </span>
        <Menu
          triggerLabel={`Actions for ${project.title}`}
          triggerClassName="flex size-8 items-center justify-center rounded-control text-muted transition-colors hover:bg-surface-2 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          trigger={<MoreIcon className="size-4" />}
        >
          <MenuItem onSelect={() => setRenaming(true)}>Rename</MenuItem>
          <MenuItem
            onSelect={() => archiveFormRef.current?.requestSubmit()}
          >
            {archived ? "Restore to library" : "Archive"}
          </MenuItem>
          <MenuSeparator />
          <MenuItem tone="danger" onSelect={() => setDeleting(true)}>
            Delete
          </MenuItem>
        </Menu>
      </div>

      <form ref={archiveFormRef} action={archiveAction} className="hidden">
        <input type="hidden" name="projectId" value={project.id} />
        {/* Posted explicitly rather than inferred from stored state, so a
            resubmit cannot flip a project back out of the archive. */}
        <input
          type="hidden"
          name="archived"
          value={archived ? "false" : "true"}
        />
      </form>

      <RenameDialog
        project={project}
        open={renaming}
        onClose={() => setRenaming(false)}
      />
      <DeleteDialog
        project={project}
        open={deleting}
        onClose={() => setDeleting(false)}
      />
    </li>
  );
}
