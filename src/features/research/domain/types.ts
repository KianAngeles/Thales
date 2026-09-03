import type {
  CitationStyle,
  ResearchLevel,
  ResearchPaperType,
  ResearchPhase,
  ResearchTemplate,
} from "@prisma/client";

// The shapes the Research UI consumes.
//
// This is what lets `ui/` stay off `server/`: a component needs the shape of
// what a query returns, and without it the import would have to reach into the
// module holding the database connection. Types only — `import type` on the
// Prisma enums keeps the client bundle free of the runtime import.

/**
 * One row in the project library.
 *
 * Deliberately not the whole model. The R1 question columns are large and
 * unread by the list, and `Json` fields cannot cross to a client component
 * without a parse anyway.
 */
export type ResearchProjectListItem = {
  id: string;
  title: string;
  field: string | null;
  paperType: ResearchPaperType;
  level: ResearchLevel;
  template: ResearchTemplate;
  citationStyle: CitationStyle;
  phase: ResearchPhase;
  archivedAt: Date | null;
  updatedAt: Date;
};

/**
 * The project behind the workspace shell.
 *
 * Identical to the list item in R0 — the phase tabs need nothing the library
 * does not already show. It is a separate name rather than an alias because
 * R1 onwards adds the saved question to this one and not to the list.
 */
export type ResearchProjectDetail = ResearchProjectListItem & {
  createdAt: Date;
};

/** What the dashboard card renders: one project and the line under it. */
export type ResearchDashboardCard = {
  id: string;
  title: string;
  phase: ResearchPhase;
  nextStep: string;
  updatedAt: Date;
};
