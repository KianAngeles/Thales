"use client";

import Link from "next/link";
import { useActionState, useId, useRef, useState } from "react";
import type { SVGProps } from "react";
import {
  CitationStyle,
  ResearchLevel,
  ResearchPaperType,
  ResearchTemplate,
} from "@prisma/client";
import {
  deleteResearchProjectAction,
  renameResearchProjectAction,
  setResearchProjectArchivedAction,
  type ResearchProjectFormState,
} from "@/src/features/research/actions/projects";
import { DELETE_PROJECT_PHRASE } from "@/src/features/research/domain/library";
import { RESEARCH_TITLE_MAX_LENGTH } from "@/src/features/research/domain/limits";
import { getNextStep, getPhase } from "@/src/features/research/domain/phases";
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

const paperTypeLabels: Record<ResearchPaperType, string> = {
  [ResearchPaperType.THESIS]: "Thesis",
  [ResearchPaperType.CAPSTONE]: "Capstone",
  [ResearchPaperType.TERM_PAPER]: "Term paper",
  [ResearchPaperType.RESEARCH_PROPOSAL]: "Research proposal",
};

const levelLabels: Record<ResearchLevel, string> = {
  [ResearchLevel.SENIOR_HIGH]: "Senior high",
  [ResearchLevel.UNDERGRADUATE]: "Undergraduate",
  [ResearchLevel.GRADUATE]: "Graduate",
};

const templateLabels: Record<ResearchTemplate, string> = {
  [ResearchTemplate.IMRAD]: "IMRaD",
  [ResearchTemplate.FIVE_CHAPTER]: "Five chapter",
  [ResearchTemplate.PROPOSAL]: "Proposal",
};

const citationStyleLabels: Record<CitationStyle, string> = {
  [CitationStyle.APA7]: "APA 7",
  [CitationStyle.MLA9]: "MLA 9",
  [CitationStyle.IEEE]: "IEEE",
  [CitationStyle.CHICAGO]: "Chicago",
};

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
            className="mb-1.5 block text-sm font-semibold text-foreground"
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
            <p className="mt-1.5 text-sm text-error">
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

        <p className="rounded-2xl border border-border bg-background/60 px-4 py-3 text-sm leading-6 text-foreground">
          {project.title}
        </p>

        <div>
          <label
            htmlFor={inputId}
            className="mb-1.5 block text-sm font-semibold text-foreground"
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
          <p role="status" className="text-sm text-error">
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

export function ProjectCard({ project }: { project: ResearchProjectListItem }) {
  const [renaming, setRenaming] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const archived = project.archivedAt !== null;
  const phase = getPhase(project.phase);

  // The archive form lives out here rather than inside the menu panel: the
  // panel unmounts the moment an item is clicked, so a form inside it would be
  // gone before it could be submitted.
  const archiveFormRef = useRef<HTMLFormElement>(null);
  const [, archiveAction] = useActionState(
    setResearchProjectArchivedAction,
    initialState,
  );

  const meta = [
    paperTypeLabels[project.paperType],
    levelLabels[project.level],
    project.field,
    templateLabels[project.template],
    citationStyleLabels[project.citationStyle],
  ].filter((entry): entry is string => Boolean(entry));

  return (
    <li
      className={[
        "group relative rounded-[24px] border bg-surface transition",
        archived
          ? "border-dashed border-border"
          : "border-border hover:border-primary/30 hover:bg-surface-strong/70",
      ].join(" ")}
    >
      <div className="flex items-start justify-between gap-4 px-5 py-4">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <Badge size="sm" tone={archived ? "neutral" : "primary"}>
              {phase.label}
            </Badge>
            {archived ? (
              <Badge size="sm" tone="warning">
                Archived
              </Badge>
            ) : null}
          </div>

          <h3 className="mt-2.5 text-lg leading-7 text-foreground">
            {/* Stretched link: the whole row is the target. The action column
                sits above it so its controls stay clickable. */}
            <Link
              href={`/research/${project.id}`}
              className="after:absolute after:inset-0 after:rounded-[24px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <span className="line-clamp-2">{project.title}</span>
            </Link>
          </h3>

          <p className="mt-2 text-sm leading-6 text-muted">
            {getNextStep(project)}
          </p>

          <p className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted">
            {meta.map((entry, index) => (
              <span key={entry} className="flex items-center gap-2">
                {index > 0 ? (
                  <span aria-hidden className="text-muted/50">
                    ·
                  </span>
                ) : null}
                {entry}
              </span>
            ))}
          </p>
        </div>

        <div className="relative z-10 flex shrink-0 items-center gap-3">
          <span className="hidden text-xs text-muted sm:inline">
            {dateFormatter.format(project.updatedAt)}
          </span>
          <Menu
            triggerLabel={`Actions for ${project.title}`}
            triggerClassName="flex size-9 items-center justify-center rounded-full border border-transparent text-muted transition-colors hover:border-border hover:bg-surface-strong hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            trigger={<MoreIcon className="size-5" />}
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
