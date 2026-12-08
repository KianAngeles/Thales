// The shapes a part can take (research piece 2b; docs/superpowers/specs/
// 2026-12-04-research-chat-workspace-design.md §2, "Formats").
//
// A pure table keyed by part slot, default first. The part's chosen key lives
// in ResearchSection.format; `resolveFormat` is the only reader, and it never
// trusts the stored value: a key from another slot (after a rename or a
// template change) or anything malformed reads as the slot's default. Parts
// not listed here — every Chapter opening, every custom part, Locale and the
// rest — have no formats and no Format control.
//
// `instruction` is the one sentence the drafting prompt gets about the shape.
// It describes structure only; grounding and citation rules are the prompt's.

export type PartFormat = {
  key: string;
  label: string;
  /** Help text under the option in the Format control. */
  description: string;
  /** One sentence telling the model the part's shape. */
  instruction: string;
  /** The Conceptual Framework's formats come with a diagram. */
  diagram?: "ipo" | "variables";
  /** Per beneficiary: the student names the groups before Structure or Draft. */
  needsBeneficiaries?: true;
};

const THEME_FORMATS: readonly PartFormat[] = [
  {
    key: "thematic",
    label: "Thematic",
    description: "Studies grouped by what they found, compared within each theme.",
    instruction: "Organise the studies by theme, comparing and contrasting findings within each theme rather than summarising one study after another.",
  },
  {
    key: "foreign-local",
    label: "Foreign and local",
    description: "Foreign studies first, then local ones, as many Philippine schools ask.",
    instruction: "Present foreign studies first and local studies second, then say how the local findings agree with or differ from the foreign ones.",
  },
  {
    key: "chronological",
    label: "Chronological",
    description: "Studies in order of publication, showing how the field moved.",
    instruction: "Present the studies in order of publication year, showing how findings and methods developed over time.",
  },
];

const SAMPLE_FORMATS: readonly PartFormat[] = [
  {
    key: "table-text",
    label: "Population/sample table + text",
    description: "A table of each group's population and sample size, then the sampling explained.",
    instruction: "Give a table of each group with its population and sample size, followed by paragraphs explaining the sampling technique and how the sample size was determined.",
  },
  {
    key: "text-only",
    label: "Text only",
    description: "The respondents and sampling explained in paragraphs.",
    instruction: "Describe the respondents, the sampling technique and how the sample size was determined in paragraphs, without a table.",
  },
];

const ANALYSIS_FORMATS: readonly PartFormat[] = [
  {
    key: "per-question",
    label: "Per specific question",
    description: "The statistical tool for each specific question, in order.",
    instruction: "Go through the specific questions in order and name the statistical tool or analysis used to answer each one, with a sentence on why it fits.",
  },
  {
    key: "tool-list",
    label: "List of tools",
    description: "Each statistical tool once, with what it is used for.",
    instruction: "List each statistical tool or analysis once, with what it is used for in this study.",
  },
];

export const PART_FORMATS: Readonly<Record<string, readonly PartFormat[]>> = {
  background: [
    {
      key: "funnel",
      label: "Funnel",
      description: "From the global picture to the national, then local, then this study.",
      instruction: "Move from the global situation to the national, then the local setting, ending on why this study is needed there.",
    },
    {
      key: "problem-first",
      label: "Problem-first",
      description: "Open with the problem, then the context that explains it.",
      instruction: "Open with the specific problem the study addresses, then give the context and evidence that explain why it matters.",
    },
  ],
  "problem-statement": [
    {
      key: "general-specific",
      label: "General problem + numbered specific questions",
      description: "One general problem, then the specific questions as a numbered list.",
      instruction: "State the general problem in one sentence, then list the specific questions as a numbered list.",
    },
    {
      key: "specific-only",
      label: "Specific questions only",
      description: "Just the numbered specific questions.",
      instruction: "Give only the specific questions as a numbered list, introduced by one sentence.",
    },
  ],
  objectives: [
    {
      key: "general-specific",
      label: "General + specific objectives",
      description: "One general objective, then numbered specific objectives.",
      instruction: "State one general objective, then list numbered specific objectives that match the specific questions.",
    },
  ],
  hypotheses: [
    {
      key: "null-alternative",
      label: "Null and alternative",
      description: "Each hypothesis as a null and an alternative statement.",
      instruction: "State each hypothesis as a pair, the null hypothesis followed by its alternative.",
    },
    {
      key: "null-only",
      label: "Null only",
      description: "Each hypothesis as a null statement.",
      instruction: "State each hypothesis in its null form only.",
    },
  ],
  "theoretical-framework": [
    {
      key: "single-theory",
      label: "One main theory",
      description: "One theory explained and tied to the study's variables.",
      instruction: "Explain one main theory and show how its propositions connect to the study's variables.",
    },
    {
      key: "multiple-theories",
      label: "Several theories combined",
      description: "Two or more theories, each tied to part of the study.",
      instruction: "Explain each theory in turn, say which part of the study each one supports, and how they fit together.",
    },
  ],
  "conceptual-framework": [
    {
      key: "ipo",
      label: "Input–Process–Output paradigm",
      description: "What goes in, what is done, and what comes out, with a diagram.",
      instruction: "Explain the study as an Input–Process–Output paradigm: the inputs, the process applied to them, and the expected output.",
      diagram: "ipo",
    },
    {
      key: "variables",
      label: "Variables (independent → dependent)",
      description: "The independent and dependent variables and how they relate, with a diagram.",
      instruction: "Explain the independent variables, the dependent variables and any moderating variables, and the relationship the study tests between them.",
      diagram: "variables",
    },
  ],
  "scope-delimitations": [
    {
      key: "two-lists",
      label: "Two lists",
      description: "What the study covers, then what it leaves out.",
      instruction: "Give the scope as a list of what the study covers, then the delimitations as a list of what it deliberately leaves out.",
    },
    {
      key: "paragraphs",
      label: "Paragraphs",
      description: "Scope and delimitations explained in paragraphs.",
      instruction: "Explain the scope and then the delimitations in paragraphs.",
    },
  ],
  significance: [
    {
      key: "per-beneficiary",
      label: "Per beneficiary",
      description: "One paragraph for each group that benefits.",
      instruction: "Write one paragraph for each beneficiary group, saying how this study's results help that group.",
      needsBeneficiaries: true,
    },
    {
      key: "paragraphs",
      label: "Paragraphs",
      description: "The study's significance explained in paragraphs.",
      instruction: "Explain the study's significance in paragraphs without dividing it by beneficiary.",
    },
  ],
  "definition-of-terms": [
    {
      key: "both",
      label: "Conceptual and operational",
      description: "Each term's general meaning, then how this study uses it.",
      instruction: "For each key term, give its conceptual definition and then its operational definition in this study.",
    },
    {
      key: "operational",
      label: "Operational only",
      description: "How this study uses each term.",
      instruction: "For each key term, give only its operational definition, how this study uses or measures it.",
    },
    {
      key: "conceptual",
      label: "Conceptual only",
      description: "Each term's general meaning.",
      instruction: "For each key term, give only its conceptual definition.",
    },
  ],
  themes: THEME_FORMATS,
  "respondents-sampling": SAMPLE_FORMATS,
  participants: SAMPLE_FORMATS,
  "data-analysis": ANALYSIS_FORMATS,
  analysis: ANALYSIS_FORMATS,
};

/** The formats for a part slot, default first; [] when it has none. */
export function formatsFor(slot: string): readonly PartFormat[] {
  if (slot.startsWith("theme-")) {
    return THEME_FORMATS;
  }

  return Object.hasOwn(PART_FORMATS, slot) ? PART_FORMATS[slot] : [];
}

/** Whether `key` is one of the slot's own formats: the one rule for saving one. */
export function isPartFormat(slot: string, key: string | null | undefined): key is string {
  return Boolean(key) && formatsFor(slot).some((format) => format.key === key);
}

/** The stored format when it is valid for the slot, else the default, else null. */
export function resolveFormat(slot: string, stored: string | null): PartFormat | null {
  const formats = formatsFor(slot);

  return formats.find((format) => format.key === stored) ?? formats[0] ?? null;
}

export const BENEFICIARY_SUGGESTIONS: readonly string[] = [
  "Students",
  "Teachers",
  "Parents",
  "School administrators",
  "Future researchers",
];

export const MAX_BENEFICIARIES = 8;
export const MAX_BENEFICIARY_LENGTH = 60;

/**
 * A part's format options from the stored Json, never throwing: beneficiaries
 * trimmed, empty and over-long ones dropped, the same group in another case
 * kept once, at most eight.
 */
export function readFormatOptions(value: unknown): { beneficiaries: string[] } {
  const raw =
    value && typeof value === "object" && !Array.isArray(value)
      ? (value as { beneficiaries?: unknown }).beneficiaries
      : undefined;
  const seen = new Set<string>();
  const beneficiaries: string[] = [];

  for (const entry of Array.isArray(raw) ? raw : []) {
    if (typeof entry !== "string") continue;
    const name = entry.trim().replace(/\s+/g, " ");
    const key = name.toLowerCase();
    if (!name || name.length > MAX_BENEFICIARY_LENGTH || seen.has(key)) continue;
    seen.add(key);
    beneficiaries.push(name);
    if (beneficiaries.length === MAX_BENEFICIARIES) break;
  }

  return { beneficiaries };
}

/** What Structure and Draft are refused with while Per beneficiary names nobody. */
export const BENEFICIARY_REQUIRED = "Pick at least one beneficiary first.";

/**
 * Why Structure and Draft cannot run for this part's format yet, or null.
 * Coach is never held back by a format: it asks questions and writes nothing.
 * Read by the picker before a click and by the server gate after one.
 */
export function formatBlockedReason(
  format: Pick<PartFormat, "needsBeneficiaries"> | null,
  beneficiaries: readonly string[],
): string | null {
  return format?.needsBeneficiaries && beneficiaries.length === 0 ? BENEFICIARY_REQUIRED : null;
}

/**
 * The format the part's AI text was written for, when that differs from the
 * format the part now resolves to; otherwise null. AI text from before formats
 * were recorded (aiContentFormat null) is not called outdated: nothing says
 * which shape it was written in.
 */
export function isAiOutdated(part: {
  slot: string;
  format: string | null;
  aiContent: string;
  aiContentFormat: string | null;
}): PartFormat | null {
  if (!part.aiContent || !part.aiContentFormat) {
    return null;
  }

  const current = resolveFormat(part.slot, part.format);
  const written = formatsFor(part.slot).find((format) => format.key === part.aiContentFormat);

  return current && written && written.key !== current.key ? written : null;
}

/** The note shown above AI text written for another format. */
export function outdatedNote(written: Pick<PartFormat, "label">): string {
  return `Outdated: written for ${written.label}. Run again to match the new format.`;
}

/** A part's format as the drafting prompt and the mode gate read it. */
export type DraftFormat = Pick<PartFormat, "key" | "label" | "instruction" | "diagram" | "needsBeneficiaries">;

/**
 * The part's resolved format and its beneficiaries, from the stored columns:
 * what a generation is built with and what the gate checks.
 */
export function draftFormat(slot: string, stored: string | null, options: unknown): {
  format: DraftFormat | null;
  beneficiaries: string[];
} {
  const format = resolveFormat(slot, stored);

  if (!format) {
    return { format: null, beneficiaries: [] };
  }

  return {
    format: {
      key: format.key,
      label: format.label,
      instruction: format.instruction,
      ...(format.diagram ? { diagram: format.diagram } : {}),
      ...(format.needsBeneficiaries ? { needsBeneficiaries: true as const } : {}),
    },
    beneficiaries: format.needsBeneficiaries ? readFormatOptions(options).beneficiaries : [],
  };
}

