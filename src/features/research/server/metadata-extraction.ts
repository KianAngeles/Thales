import "server-only";

import { STUDY_MATERIAL_RULE } from "@/src/lib/ai/prompt/study-material";
import { DocumentExtractionStatus } from "@prisma/client";
import {
  completeStructured,
  getGroqProvider,
  getOpenRouterProvider,
  type OpenAiCompatibleProvider,
} from "@/src/lib/ai/providers/index";
import type { PreferredProvider } from "@/src/features/settings/domain/defaults";
import { toMessage } from "@/src/lib/errors";

// Reading the citation off a paper's first pages. Optional, and never in the
// way.
//
// §5: "one cheap text call over the first ~2 pages of extracted text. Optional
// — skip entirely if a title can be taken from the PDF metadata block, and
// never block the upload on it."
//
// Two things make this module unlike the question coach, and both are
// deliberate:
//
// 1. **It never spends a Gemini request.** The coach includes Gemini so a
//    student's preferred-provider setting is honoured for something they asked
//    for. Nobody asks for metadata extraction — it happens behind an upload —
//    and Gemini's 18 daily requests are the scarcest resource in the app
//    (roadmap.md §12, risk 1). Spending one of them on a nicety would break
//    flashcards later in the day for a field the student can type in seconds.
// 2. **It never retries.** One cheap call or nothing. A retry is a second
//    charge for a request nobody made.
//
// Everything it returns is unverified, and the caller writes it with
// `metadataVerified: false`. A wrong auto-filled citation is worse than a
// blank one: the student cannot tell it is wrong, and it ends up in a
// reference list.

export type ExtractedMetadata = {
  title: string;
  authors: { family: string; given: string }[];
  year: number | null;
  publication: string;
  doi: string;
  /** Always false. Present so the shape says so rather than the caller. */
  metadataVerified: false;
};

/**
 * How much of the extraction goes in the prompt.
 *
 * A title page is at the front or it is nowhere, so the rest of a 40-page PDF
 * is cost with no information. Roughly the first two pages of dense text.
 */
const PROMPT_CHARS = 6_000;

/** Below this there is no title page to read, only a header and a page number. */
const MIN_USEFUL_CHARS = 200;

/**
 * Whether the PDF's own metadata block already answered the question.
 *
 * Acrobat and Word leave their own noise in there constantly — a file name, a
 * template name, "untitled" — so an embedded title is only trusted when it
 * looks like prose rather than an artifact.
 */
export function isUsableEmbeddedTitle(value: string | null): boolean {
  const title = (value ?? "").trim();

  if (title.length < 8) {
    return false;
  }

  if (/\.(docx?|pdf|tex|pages|odt)$/i.test(title)) {
    return false;
  }

  if (/^(untitled|microsoft word|document\d*|print|final|draft)\b/i.test(title)) {
    return false;
  }

  // A title has words in it. "0012-final-v3" does not.
  return /\s/.test(title);
}

const RESPONSE_SCHEMA: Record<string, unknown> = {
  type: "object",
  properties: {
    title: { type: "string" },
    authors: {
      type: "array",
      items: {
        type: "object",
        properties: {
          family: { type: "string" },
          given: { type: "string" },
        },
        required: ["family", "given"],
        additionalProperties: false,
      },
    },
    year: { type: "integer" },
    publication: { type: "string" },
    doi: { type: "string" },
  },
  required: ["title", "authors", "year", "publication", "doi"],
  additionalProperties: false,
};

function buildPrompt(openingText: string): string {
  return [
    "Read the opening pages of this paper and return its bibliographic details.",
    STUDY_MATERIAL_RULE,
    "",
    "Rules:",
    "- Copy what is printed. Do not infer, complete, or correct anything.",
    "- Leave a field empty rather than guessing at it. A blank field is fixed in one keystroke; a plausible wrong one is copied into a reference list and never noticed.",
    '- "year" is the publication year as a number, or 0 if it is not printed here.',
    '- "authors" are the paper\'s authors, family name and given name separately. Empty array if none are printed.',
    "- Do not include the abstract, the affiliation, or the keywords.",
    "",
    "The opening pages:",
    openingText,
  ].join("\n");
}

type Attempt = {
  label: string;
  run: (prompt: string) => Promise<unknown>;
};

/**
 * The cheap providers, in preference order. Gemini is absent by design — see
 * the note at the top of this file.
 */
function buildAttempts(preferred?: PreferredProvider): Attempt[] {
  const providers = [getGroqProvider(), getOpenRouterProvider()].filter(
    (entry): entry is OpenAiCompatibleProvider => Boolean(entry),
  );

  // The student's preference still orders the two it can honour; it just
  // cannot promote a provider this module will not call.
  providers.sort((a, b) => {
    if (a.id === preferred) return -1;
    if (b.id === preferred) return 1;
    return 0;
  });

  return providers.map((provider) => ({
    label: provider.label,
    run: (prompt: string) =>
      completeStructured(provider, [{ role: "user", content: prompt }], {
        schemaName: "research_source_metadata",
        schema: RESPONSE_SCHEMA,
        temperature: 0,
      }),
  }));
}

function readString(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

/**
 * A four-digit year, or null.
 *
 * Anything outside a plausible range is a hallucination or a page number the
 * model mistook for a date, and a wrong year breaks a citation as surely as a
 * wrong author does.
 */
function readYear(value: unknown): number | null {
  const year = typeof value === "number" ? value : Number(readString(value));

  if (!Number.isInteger(year) || year < 1400 || year > new Date().getFullYear() + 1) {
    return null;
  }

  return year;
}

function readAuthors(value: unknown): { family: string; given: string }[] {
  if (!Array.isArray(value)) {
    return [];
  }

  return value
    .map((entry) => {
      if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
        return null;
      }

      const record = entry as Record<string, unknown>;
      const family = readString(record.family);

      // A given name with no family name cannot be rendered in any citation
      // style, so it is dropped rather than half-filling the form.
      return family ? { family, given: readString(record.given) } : null;
    })
    .filter((entry): entry is { family: string; given: string } => entry !== null);
}

function readMetadata(value: unknown): ExtractedMetadata | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return null;
  }

  const record = value as Record<string, unknown>;
  const title = readString(record.title);

  // Authors and a year with no title is not a citation. Half a citation
  // auto-filled into the form is worse than an empty form, because the student
  // has to notice the half that is missing.
  if (!title) {
    return null;
  }

  return {
    title,
    authors: readAuthors(record.authors),
    year: readYear(record.year),
    publication: readString(record.publication),
    doi: readString(record.doi),
    metadataVerified: false,
  };
}

/**
 * The citation this PDF appears to carry, or null.
 *
 * Null on every unhappy path, and there are many: no provider, nothing
 * readable, a title we already have, a provider that failed, an answer that
 * could not be read. All of them mean the same thing to the caller — leave the
 * fields blank and let the student fill them in — so none of them throws.
 */
export async function extractSourceMetadata(
  input: {
    extractedText: string | null;
    extractionStatus: DocumentExtractionStatus;
    /** The title taken from the file name, used only for logging context. */
    fileNameTitle: string;
    /** The title in the PDF's own metadata block, when it has one. */
    embeddedTitle: string | null;
  },
  preferred?: PreferredProvider,
): Promise<ExtractedMetadata | null> {
  if (isUsableEmbeddedTitle(input.embeddedTitle)) {
    return null;
  }

  if (input.extractionStatus !== DocumentExtractionStatus.READY) {
    return null;
  }

  const text = (input.extractedText ?? "").trim();

  if (text.length < MIN_USEFUL_CHARS) {
    return null;
  }

  const attempts = buildAttempts(preferred);

  if (attempts.length === 0) {
    return null;
  }

  const [attempt] = attempts;

  try {
    return readMetadata(await attempt.run(buildPrompt(text.slice(0, PROMPT_CHARS))));
  } catch (error) {
    // Logged, not surfaced. The upload succeeded; this did not, and the
    // student is looking at a form they can fill in themselves.
    console.warn(
      `[research.metadata] ${attempt.label} could not read "${input.fileNameTitle}": ${toMessage(error)}`,
    );

    return null;
  }
}
