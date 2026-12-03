"use client";

import { useState } from "react";
import type { SVGProps } from "react";
import type { CitationStyle } from "@prisma/client";
import {
  canCreateProject,
  partitionProjects,
  resolveShelf,
} from "@/src/features/research/domain/library";
import type { ProjectShelf } from "@/src/features/research/domain/library";
import { MAX_ACTIVE_RESEARCH_PROJECTS } from "@/src/features/research/domain/limits";
import type { ResearchProjectListItem } from "@/src/features/research/domain/types";
import { CreateProjectDialog } from "@/src/features/research/ui/create-project-dialog";
import { ProjectCard } from "@/src/features/research/ui/project-card";
import { Button } from "@/src/ui/button";
import { EmptyState } from "@/src/ui/empty-state";
import { Segmented } from "@/src/ui/segmented";

// The project library. One list, one primary action, and a filter that only
// appears once there is something behind it.

function BookIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" {...props}>
      <path
        d="M4 5.5A1.5 1.5 0 0 1 5.5 4H10a2 2 0 0 1 2 2v13a2 2 0 0 0-2-2H5.5A1.5 1.5 0 0 1 4 15.5v-10Z"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
      <path
        d="M20 5.5A1.5 1.5 0 0 0 18.5 4H14a2 2 0 0 0-2 2v13a2 2 0 0 1 2-2h4.5a1.5 1.5 0 0 0 1.5-1.5v-10Z"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function ResearchLibrary({
  projects,
  sourceCounts = {},
  defaultCitationStyle,
}: {
  /** Every project the caller owns, archived included, newest first. */
  projects: ResearchProjectListItem[];
  /** Saved sources per open project, when the page has counted them. */
  sourceCounts?: Record<string, number>;
  defaultCitationStyle: CitationStyle;
}) {
  const [shelf, setShelf] = useState<ProjectShelf>("active");
  const [creating, setCreating] = useState(false);

  const { active, archived } = partitionProjects(projects);
  const atCap = !canCreateProject(active.length);
  // Not `shelf`: the filter unmounts when nothing is archived, so unarchiving
  // the last project would strand the view on a shelf it cannot leave.
  const visible = resolveShelf(shelf, archived.length);
  const shown = visible === "archived" ? archived : active;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-4">
        {archived.length > 0 ? (
          <Segmented
            label="Which projects to show"
            value={visible}
            onChange={setShelf}
            options={[
              { value: "active", label: `Active (${active.length})` },
              { value: "archived", label: `Archived (${archived.length})` },
            ]}
          />
        ) : (
          <span />
        )}

        <div className="flex flex-col items-end gap-1.5">
          <Button size="sm" variant="secondary" onClick={() => setCreating(true)} disabled={atCap}>
            New project
          </Button>
          {atCap ? (
            // The disabled button explains itself rather than leaving the
            // student to guess. The server re-checks either way.
            <p className="text-meta text-faint">
              {MAX_ACTIVE_RESEARCH_PROJECTS} projects open. Archive one to start
              another.
            </p>
          ) : null}
        </div>
      </div>

      {shown.length > 0 ? (
        <ul className="overflow-hidden rounded-panel border border-border">
          {shown.map((project) => (
            <ProjectCard key={project.id} project={project} sourceCount={sourceCounts[project.id]} />
          ))}
        </ul>
      ) : visible === "archived" ? (
        <EmptyState
          title="Nothing archived"
          description="Archiving takes a finished paper out of the library without destroying it. Anything you archive shows up here."
        />
      ) : (
        <EmptyState
          icon={<BookIcon className="size-6" />}
          title="No research projects yet"
          description="A research project carries one paper from its question through its sources, synthesis, outline and draft — with every claim tied to a source you added yourself."
          action={
            <Button onClick={() => setCreating(true)}>
              Start your first project
            </Button>
          }
        />
      )}

      {creating ? (
        <CreateProjectDialog
          open
          onClose={() => setCreating(false)}
          defaultCitationStyle={defaultCitationStyle}
        />
      ) : null}
    </div>
  );
}
