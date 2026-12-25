import {
  CitationStyle,
  ResearchLevel,
  ResearchNoteKind,
  ResearchPaperType,
  ResearchSourceState,
  ResearchTemplate,
} from "@prisma/client";
import { z } from "zod";

import {
  BRIEF_TEXT_MAX_LENGTH,
  EXCLUSION_REASON_MAX_LENGTH,
  MAX_BRIEF_LITERATURE_POINTS,
  MAX_SECTION_WORD_TARGET,
  MAX_SOURCE_AUTHORS,
  NOTE_CONTENT_MAX_LENGTH,
  PAGE_REF_MAX_LENGTH,
  RESEARCH_FIELD_MAX_LENGTH,
  SECTION_TITLE_MAX_LENGTH,
  SOURCE_ABSTRACT_MAX_LENGTH,
  RESEARCH_TITLE_MAX_LENGTH,
  SOURCE_FIELD_MAX_LENGTH,
  SOURCE_TITLE_MAX_LENGTH,
  THEME_TAG_MAX_LENGTH,
} from "@/src/features/research/domain/limits";
import { normalizeReferenceDoi } from "@/src/features/research/domain/reference-fields";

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

// --- R2: sources and notes -------------------------------------------------
//
// `access` appears nowhere below, and that is the point. §2 rule 4 of
// grounding-and-citations.md makes the tier derived, and `access-tier.ts` the
// only place it is decided — so the schemas a client posts through cannot name
// it at all. zod strips unknown keys by default, which means a forged
// `access: "FULL_TEXT"` is dropped here rather than rejected loudly; the tests
// assert the field does not survive parsing.

const shortField = z
  .string()
  .transform(collapseWhitespace)
  .pipe(z.string().max(SOURCE_FIELD_MAX_LENGTH))
  .default("");

/** Stored, never fetched in R2. Text, not a URL type: a broken link is data. */
const optionalText = shortField;

const authorSchema = z.object({
  // Defaulted rather than required, so a half-typed row is dropped below
  // instead of failing the whole save — the same choice sub-questions make.
  family: z
    .string()
    .transform(collapseWhitespace)
    .pipe(z.string().max(120))
    .default(""),
  given: z
    .string()
    .transform(collapseWhitespace)
    .pipe(z.string().max(120))
    .default(""),
});

/**
 * A year, or null.
 *
 * Null is a real answer — "n.d." is a legitimate citation and a missing year
 * is information rather than an error. A *wrong* year is not: text that is not
 * a plausible year is rejected instead of being coerced to NaN or to 0.
 */
const yearSchema = z
  .union([z.string(), z.number()])
  .optional()
  .transform((value) => (typeof value === "number" ? String(value) : value ?? ""))
  .transform((value) => value.trim())
  .superRefine((value, ctx) => {
    if (value.length === 0) {
      return;
    }

    if (!/^\d{3,4}$/.test(value)) {
      ctx.addIssue({
        code: "custom",
        message: "Enter a year like 2019, or leave it blank.",
      });
    }
  })
  .transform((value) => (value.length === 0 ? null : Number(value)));

/**
 * Manual entry — a book, a website, an interview. Equally first-class with an
 * upload, and it has no PDF behind it at all.
 *
 * Only the title is required. A source someone read but cannot fully cite yet
 * is still a source; the reference list renders it as unconfirmed rather than
 * the form refusing it.
 */
export const manualSourceSchema = z.object({
  title: z
    .string()
    .transform(collapseWhitespace)
    .pipe(
      z
        .string()
        .min(1, "Give the source a title.")
        .max(
          SOURCE_TITLE_MAX_LENGTH,
          `Keep the title under ${SOURCE_TITLE_MAX_LENGTH} characters.`,
        ),
    ),
  authors: z
    .array(authorSchema)
    .max(MAX_SOURCE_AUTHORS)
    .default([])
    // A given name with no family name cannot be rendered in any citation
    // style, so it is dropped rather than failing the whole save.
    .transform((entries) => entries.filter((entry) => entry.family.length > 0)),
  year: yearSchema,
  publication: optionalText,
  // Stored in the form the "same paper" checks compare. Text that isn't a DOI
  // is kept as typed rather than thrown away.
  doi: optionalText.transform((value) => normalizeReferenceDoi(value) ?? value),
  url: optionalText,
  publisher: optionalText,
  volume: optionalText,
  issue: optionalText,
  pages: optionalText,
  /**
   * The abstract, when the student has one to paste.
   *
   * Not decoration: `access-tier.ts` reads this column, and a source with an
   * abstract is `ABSTRACT_ONLY` rather than `METADATA_ONLY` — citable *and*
   * screenable. Without a way to fill it, that tier was unreachable and the
   * badge could only ever say less than the truth.
   *
   * Trimmed rather than whitespace-collapsed: an abstract has paragraphs, and
   * flattening them would make a pasted one unreadable.
   */
  abstract: z
    .string()
    .transform((value) => value.trim())
    .pipe(z.string().max(SOURCE_ABSTRACT_MAX_LENGTH))
    .default(""),
});

export type ManualSourceInput = z.infer<typeof manualSourceSchema>;

/**
 * Triage: where a source sits in the reading, and how relevant it turned out.
 *
 * Excluding requires a reason. Advisors ask why a paper is not in the review,
 * and the answer should be recorded rather than remembered — which is the only
 * rule in this schema that is about the student's future rather than the
 * data's shape.
 */
export const triageSchema = z
  .object({
    sourceId: z.string().min(1),
    state: z.enum(ResearchSourceState),
    relevance: z
      .union([z.string(), z.number()])
      .optional()
      .transform((value) =>
        value === undefined || value === "" ? null : Number(value),
      )
      .refine(
        (value) =>
          value === null || (Number.isInteger(value) && value >= 0 && value <= 3),
        "Rate relevance from 0 to 3.",
      ),
    exclusionReason: z
      .string()
      .transform(collapseWhitespace)
      .pipe(z.string().max(EXCLUSION_REASON_MAX_LENGTH))
      .default(""),
  })
  .superRefine((value, ctx) => {
    if (
      value.state === ResearchSourceState.EXCLUDED &&
      value.exclusionReason.length === 0
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["exclusionReason"],
        message: "Say why this source is being excluded.",
      });
    }
  });

export type TriageInput = z.infer<typeof triageSchema>;

/**
 * A note.
 *
 * A `QUOTE` must carry a source. Enforced here rather than in the database
 * (data-model.md §6) because it is a UI bug rather than a falsehood taught to
 * a student — but it is the one note rule worth being strict about, since an
 * unattributed quotation sitting in a student's notes is what becomes
 * plagiarism three weeks later.
 */
export const noteSchema = z
  .object({
    kind: z.enum(ResearchNoteKind).default(ResearchNoteKind.IDEA),
    content: z
      .string()
      .transform((value) => value.trim())
      .pipe(
        z
          .string()
          .min(1, "A note needs something in it.")
          .max(
            NOTE_CONTENT_MAX_LENGTH,
            `Keep a note under ${NOTE_CONTENT_MAX_LENGTH} characters.`,
          ),
      ),
    pageRef: z
      .string()
      .transform(collapseWhitespace)
      .pipe(z.string().max(PAGE_REF_MAX_LENGTH))
      .default(""),
    themeTag: z
      .string()
      .transform(collapseWhitespace)
      .pipe(z.string().max(THEME_TAG_MAX_LENGTH))
      .default(""),
    sourceId: z.string().optional(),
  })
  .superRefine((value, ctx) => {
    if (value.kind === ResearchNoteKind.QUOTE && !value.sourceId) {
      ctx.addIssue({
        code: "custom",
        path: ["sourceId"],
        message: "A quote has to say which source it came from.",
      });
    }
  });

export type NoteInput = z.infer<typeof noteSchema>;

// --- R4: the outline -------------------------------------------------------

/**
 * A section heading.
 *
 * Whitespace-collapsed like every other title here: a heading pasted out of a
 * Word document arrives with a trailing newline, and that is not the student's
 * intent.
 */
const sectionTitle = z
  .string()
  .transform(collapseWhitespace)
  .pipe(
    z
      .string()
      .min(1, "Give the section a title.")
      .max(
        SECTION_TITLE_MAX_LENGTH,
        `Keep the title under ${SECTION_TITLE_MAX_LENGTH} characters.`,
      ),
  );

/**
 * A section a student added by hand.
 *
 * `slot` is derived from the title rather than asked for. It is a key, not a
 * label — nothing a student types belongs in it — and deriving it here means the
 * one place that decides what a slot may look like is this schema.
 */
export const createSectionSchema = z.object({
  projectId: z.string().min(1),
  title: sectionTitle,
  wordTarget: z.coerce
    .number()
    .int()
    .min(0)
    .max(MAX_SECTION_WORD_TARGET)
    .nullable()
    .default(null),
});

export type CreateSectionInputShape = z.infer<typeof createSectionSchema>;

/**
 * Adding a part to a chapter: either a template part from the chapter's
 * Add-part menu (`slot`), or a custom part (`title`). The server checks the
 * slot against that chapter's menu; nothing here trusts it.
 */
export const addPartSchema = z.union([
  z.object({
    projectId: z.string().min(1),
    chapterId: z.string().min(1),
    slot: z.string().trim().min(1).max(64),
  }),
  z.object({
    projectId: z.string().min(1),
    chapterId: z.string().min(1),
    title: sectionTitle,
  }),
]);

export const renameSectionSchema = z.object({
  projectId: z.string().min(1),
  sectionId: z.string().min(1),
  title: sectionTitle,
});

export const wordTargetSchema = z.object({
  projectId: z.string().min(1),
  sectionId: z.string().min(1),
  /**
   * An empty field clears the target. `null` and `0` are different answers —
   * "no target" versus "a target of nothing" — and only the first is reachable.
   */
  wordTarget: z
    .union([z.literal(""), z.coerce.number().int().min(1).max(MAX_SECTION_WORD_TARGET)])
    .transform((value) => (value === "" ? null : value)),
});

/**
 * One brief, as a hand edit submits it.
 *
 * **`purpose` and `avoid` are absent on purpose.** They are template constants,
 * not student text, and accepting them here would make the structural half of
 * the brief editable into a field-specific claim that never passed a citation
 * check — the exact separation `domain/outline.ts` exists to hold.
 *
 * `literaturePoints` keeps its `sourceIds` so an edit does not silently strip a
 * claim's anchoring, but `kind` is not accepted: the validator sets that, never
 * the client (§4).
 */
export const editBriefSchema = z.object({
  projectId: z.string().min(1),
  sectionId: z.string().min(1),
  argument: z
    .string()
    .transform((value) => value.trim())
    .pipe(z.string().max(BRIEF_TEXT_MAX_LENGTH))
    .default(""),
  literaturePoints: z
    .array(
      z.object({
        text: z
          .string()
          .transform((value) => value.trim())
          .pipe(z.string().min(1).max(BRIEF_TEXT_MAX_LENGTH)),
        sourceIds: z.array(z.string().min(1)).default([]),
      }),
    )
    .max(MAX_BRIEF_LITERATURE_POINTS)
    .default([]),
});

export type EditBriefInput = z.infer<typeof editBriefSchema>;

export const assignSourceSchema = z.object({
  projectId: z.string().min(1),
  sectionId: z.string().min(1),
  sourceId: z.string().min(1),
  assigned: z.coerce.boolean(),
});

/**
 * Filing a note under a section, or returning it to the project-level list.
 *
 * `sectionId` is the section it should end up under, and an empty string means
 * none — a note has one section, not many, so this is a move rather than a
 * toggle, and stating the destination is what makes a double-submit land on the
 * same value instead of flipping twice.
 */
export const assignNoteSchema = z.object({
  projectId: z.string().min(1),
  noteId: z.string().min(1),
  sectionId: z
    .string()
    .transform((value) => value.trim())
    .transform((value) => (value.length === 0 ? null : value)),
});
