// The shapes a synthesis produces, and safe readers for the Json they are
// stored in.
//
// Client-safe: these describe a shape, not a secret, so the panel and the
// server validate against one definition rather than two that drift.

/**
 * One sentence a student will read, and what supports it.
 *
 * `kind` is set by the validator and never by the model
 * (`grounding-and-citations.md` §4). That is not a formality: a claim the
 * model labels a finding while anchoring nothing is precisely the output the
 * whole citation-closure design exists to catch.
 */
export type SynthesisClaim = {
  text: string;
  /** Resolved source ids, after validation. Never raw `[Sn]` markers. */
  sourceIds: string[];
  /** "p. 4", "Results". Optional; absence does not downgrade a claim. */
  anchors?: Array<{ sourceId: string; locator: string }>;
  kind: "finding" | "interpretation";
};

export type SynthesisTheme = {
  name: string;
  claims: SynthesisClaim[];
};

export type SynthesisContradiction = {
  summary: string;
  claims: SynthesisClaim[];
  /** Why the sources might disagree — populations, eras, measures. */
  explanation: string;
};

export type ThemeMap = {
  themes: SynthesisTheme[];
  /**
   * Sources under no theme. Named rather than dropped: a source that fits
   * nowhere is a finding about the review, not an omission to hide.
   */
  unthemedSourceIds: string[];
};

export type Contradictions = {
  contradictions: SynthesisContradiction[];
};

export type GapAnalysis = {
  gaps: SynthesisClaim[];
  /** The drafted justification of the study. The one piece of prose in R3. */
  justification: string;
  /**
   * Whether the gap the model found actually answers the saved research
   * question. Null when there is no question to check against — R1 is a real
   * dependency here, and a cross-check against a question nobody wrote would
   * be an opinion dressed as a warning.
   */
  matchesResearchQuestion: boolean | null;
  /** Why it does not match, when it does not. */
  mismatchExplanation: string;
};

function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || Array.isArray(value) || typeof value !== "object") {
    return null;
  }

  return value as Record<string, unknown>;
}

function readText(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function readStringList(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((entry): entry is string => typeof entry === "string")
    : [];
}

/**
 * A stored claim, or null when there is nothing readable.
 *
 * `kind` defaults to `interpretation` for an unrecognised value rather than to
 * `finding`. The safe direction is the quiet one: an interpretation shown as a
 * finding is a claim a student cites, and the reverse is only a claim they
 * have to look at twice.
 */
export function readClaim(value: unknown): SynthesisClaim | null {
  const record = asRecord(value);
  const text = readText(record?.text);

  if (!record || !text) {
    return null;
  }

  const sourceIds = readStringList(record.sourceIds);

  return {
    text,
    sourceIds,
    kind:
      record.kind === "finding" && sourceIds.length > 0
        ? "finding"
        : "interpretation",
  };
}

export function readClaims(value: unknown): SynthesisClaim[] {
  if (!Array.isArray(value)) {
    return [];
  }

  return value
    .map(readClaim)
    .filter((claim): claim is SynthesisClaim => claim !== null);
}

/** The `readProgressEventMetadata` contract, for a THEME_MAP row. */
export function readThemeMap(value: unknown): ThemeMap {
  const record = asRecord(value);
  const themes = Array.isArray(record?.themes) ? record.themes : [];

  return {
    themes: themes
      .map((entry) => {
        const theme = asRecord(entry);
        const name = readText(theme?.name);

        return name ? { name, claims: readClaims(theme?.claims) } : null;
      })
      .filter((theme): theme is SynthesisTheme => theme !== null),
    unthemedSourceIds: readStringList(record?.unthemedSourceIds),
  };
}

export function readContradictions(value: unknown): Contradictions {
  const record = asRecord(value);
  const entries = Array.isArray(record?.contradictions)
    ? record.contradictions
    : [];

  return {
    contradictions: entries
      .map((entry) => {
        const item = asRecord(entry);
        const summary = readText(item?.summary);

        return summary
          ? {
              summary,
              claims: readClaims(item?.claims),
              explanation: readText(item?.explanation),
            }
          : null;
      })
      .filter((entry): entry is SynthesisContradiction => entry !== null),
  };
}

export function readGapAnalysis(value: unknown): GapAnalysis {
  const record = asRecord(value);

  return {
    gaps: readClaims(record?.gaps),
    justification: readText(record?.justification),
    matchesResearchQuestion:
      typeof record?.matchesResearchQuestion === "boolean"
        ? record.matchesResearchQuestion
        : null,
    mismatchExplanation: readText(record?.mismatchExplanation),
  };
}

/** Whether an artifact has anything worth rendering. */
export function hasThemes(map: ThemeMap): boolean {
  return map.themes.length > 0;
}
