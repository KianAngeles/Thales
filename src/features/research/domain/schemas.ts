import {
  CitationStyle,
  ResearchLevel,
  ResearchPaperType,
  ResearchTemplate,
} from "@prisma/client";
import { z } from "zod";

import {
  RESEARCH_FIELD_MAX_LENGTH,
  RESEARCH_TITLE_MAX_LENGTH,
} from "@/src/features/research/domain/limits";

// What the project forms accept, declared once so the dialog and the action
// validate against the same definition rather than two copies that drift.
//
// Client-safe: these describe a shape, not a secret. The action still re-parses
// on the server — a Server Action is reachable by a direct POST without ever
// rendering the form.

/**
 * Whitespace is collapsed before length is checked, matching
 * `normalizeDisplayName`. A title pasted out of a Word document arrives full of
 * double spaces and a trailing newline, and none of that is the student's
 * intent.
 */
function collapseWhitespace(value: string) {
  return value.replace(/\s+/g, " ").trim();
}

const title = z
  .string()
  .transform(collapseWhitespace)
  .pipe(
    z
      .string()
      .min(1, "Give the project a title.")
      .max(
        RESEARCH_TITLE_MAX_LENGTH,
        `Keep the title under ${RESEARCH_TITLE_MAX_LENGTH} characters.`,
      ),
  );

/**
 * Optional, and empty means absent rather than "". The column is nullable, and
 * an empty string there would read as a field of study that is genuinely blank
 * instead of one never given.
 */
const field = z
  .string()
  .max(
    RESEARCH_FIELD_MAX_LENGTH,
    `Keep the field of study under ${RESEARCH_FIELD_MAX_LENGTH} characters.`,
  )
  .optional()
  .transform((value) => {
    const collapsed = collapseWhitespace(value ?? "");

    return collapsed.length > 0 ? collapsed : null;
  });

/**
 * A project id as it arrives from a form — a cuid, but validated only for
 * presence. Ownership is what actually decides whether the id is usable, and
 * that is resolved server-side against the caller; a shape check here would
 * imply a guarantee this layer cannot make.
 */
const projectId = z.string().min(1, "Pick a project.");

/**
 * The create dialog. Every choice but the title carries the same default the
 * database column does, so a direct POST with only a title still produces a
 * coherent project rather than a validation error.
 *
 * `citationStyle` is seeded from `UserPreference.researchCitationStyle` by the
 * dialog; the default here is the fallback for a request that skipped it.
 */
export const createProjectSchema = z.object({
  title,
  field,
  paperType: z.enum(ResearchPaperType).default(ResearchPaperType.THESIS),
  level: z.enum(ResearchLevel).default(ResearchLevel.UNDERGRADUATE),
  template: z.enum(ResearchTemplate).default(ResearchTemplate.IMRAD),
  citationStyle: z.enum(CitationStyle).default(CitationStyle.APA7),
});

export const renameProjectSchema = z.object({
  projectId,
  title,
});

/**
 * Archive and unarchive share one schema and one action.
 *
 * `archived` is required rather than a toggle the server infers: a resubmitted
 * form or a double-tap would otherwise flip a project back out of the archive
 * without anyone asking it to.
 */
export const archiveProjectSchema = z.object({
  projectId,
  archived: z.boolean(),
});

export const deleteProjectSchema = z.object({
  projectId,
});

export type CreateProjectInput = z.infer<typeof createProjectSchema>;
export type RenameProjectInput = z.infer<typeof renameProjectSchema>;
export type ArchiveProjectInput = z.infer<typeof archiveProjectSchema>;
export type DeleteProjectInput = z.infer<typeof deleteProjectSchema>;
