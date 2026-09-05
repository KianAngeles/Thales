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
 * Was identical to the list item in R0, and is not any more: R1 added the
 * saved question and its four Json columns here and not to the list, which is
 * exactly why it was a separate name rather than an alias.
 */
export type ResearchProjectDetail = ResearchProjectListItem & {
  createdAt: Date;
  /** What the student asked the coach about. Null until they ask. */
  topic: string | null;
  researchQuestion: string | null;
  /**
   * The four Json columns, typed as `unknown` on purpose.
   *
   * Prisma types them as `JsonValue`, but nothing has validated their shape 
   * — a Json column has no schema behind it. `unknown` forces every reader
   * through `domain/project-fields.ts`, which is where the malformed cases
   * are handled once instead of at each call site.
   */
  subQuestions: unknown;
  scope: unknown;
  variables: unknown;
  hypotheses: unknown;
  questionEditedAt: Date | null;
  /**
   * The last coach run and when it happened, kept so a reload does not spend
   * another generation. `unknown` for the same reason as the four above.
   */
  coachOutput: unknown;
  coachGeneratedAt: Date | null;
};

/** What the dashboard card renders: one project and the line under it. */
export type ResearchDashboardCard = {
  id: string;
  title: string;
  phase: ResearchPhase;
  nextStep: string;
  updatedAt: Date;
};
