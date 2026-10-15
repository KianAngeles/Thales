import "server-only";

import type { SynthesisClaim } from "@/src/features/research/domain/synthesis";

// The citation validator named in docs/research/grounding-and-citations.md §8.
//
// R1 needs one of its six responsibilities: **rule 5**, the bare author-year
// backstop. The rest — `[Sn]` marker parsing, resolution against a source
// pack, claim demotion — arrives with R3, when there is a pack to resolve
// against. This file is where that lands, so the two halves never end up in
// different homes.
//
// Why R1 needs it at all: the question coach runs at ADVICE level with no
// sources in context, so it has nothing to cite. Any citation it emits is
// therefore invented, and a fabricated reference is precisely the error a
// student new to the field cannot catch. The prompt forbids citations; this
// checks whether the model listened.

/**
 * An author-year citation shape, in either of the two forms academic prose
 * uses: `(Smith, 2019)` and `Smith (2019)`.
 *
 * Deliberately aggressive, per §8, which accepts false positives because the
 * costs are so lopsided: a false positive costs one retry, a false negative
 * puts a fake source in a thesis. The guard against over-firing is upstream —
 * correct output never contains a bare author-year in the first place, since
 * real sources are named as `[Sn]` markers and rendered human-readable by the
 * UI.
 *
 * A capitalised-word requirement is what keeps ordinary prose out: "in 2019",
 * "the 1990s" and "(30 respondents)" have no name attached, so none of them
 * match.
 */
const BARE_CITATION_PATTERNS = [
  // (Smith, 2019) · (Smith & Jones, 2019) · (Reyes et al., 2021) · (Smith 2019)
  /\(\s*[A-Z][\p{L}'’-]+(?:\s+(?:et\s+al\.?|&|and)\s*[\p{L}'’.-]*)*\s*,?\s*(?:19|20)\d{2}[a-z]?\s*\)/gu,
  // Smith (2019) · Smith & Jones (2019) · Reyes et al. (2021)
  //
  // The word after a connector is optional, which is exactly what "et al."
  // needs: nothing follows it before the year. Requiring a trailing word made
  // this pattern miss the commonest narrative citation there is, while the
  // parenthesised "(Reyes et al., 2021)" above matched — so the gap only
  // showed up on a card that cited in prose rather than in brackets.
  /[A-Z][\p{L}'’-]+(?:\s+(?:et\s+al\.?|&|and)(?:\s+[\p{L}'’.-]+)?)*\s+\(\s*(?:19|20)\d{2}[a-z]?\s*\)/gu,
];

/** Every string reachable inside a structured response, in encounter order. */
function collectStrings(value: unknown, into: string[] = []): string[] {
  if (typeof value === "string") {
    into.push(value);
    return into;
  }

  if (Array.isArray(value)) {
    for (const entry of value) {
      collectStrings(entry, into);
    }
    return into;
  }

  if (value && typeof value === "object") {
    for (const entry of Object.values(value)) {
      collectStrings(entry, into);
    }
  }

  return into;
}

/**
 * Every author-year citation in a string, or anywhere inside a structured
 * response.
 *
 * Takes `unknown` rather than `string` because the coach returns parsed JSON
 * and the guard has to reach every string in it — a citation smuggled into one
 * candidate's trade-off line is exactly as bad as one in the top-level
 * critique, and only marginally less likely.
 */
export function findBareCitations(value: unknown): string[] {
  const hits: string[] = [];

  for (const text of collectStrings(value)) {
    for (const pattern of BARE_CITATION_PATTERNS) {
      // Fresh lastIndex per string: these are /g regexes held at module scope,
      // and a retained lastIndex would skip the front of the next string.
      pattern.lastIndex = 0;
      hits.push(...(text.match(pattern) ?? []));
    }
  }

  return hits;
}

/** Whether anything in a generation must send it back to the model. */
export function hasBareCitation(value: unknown): boolean {
  return findBareCitations(value).length > 0;
}

// --- R3: citation closure ---------------------------------------------------
//
// The rest of §8, now that there is a pack to resolve against. §1 is the rule
// all of it serves: **a model may never emit a citation, only select one.**
// The prompt hands over a numbered list and asks for `[Sn]`; everything below
// assumes the model ignored that at least once, because eventually it will.
//
// Pure, and takes the pack as an argument rather than querying for it — which
// is what lets the whole contract be tested without a database.

export type SourcePack = {
  /** Index in the prompt → source id. Built when the pack is assembled. */
  byIndex: Map<number, string>;
  /** Ids legitimately in scope for this generation. */
  allowed: Set<string>;
};

export type ValidationResult<T> = {
  value: T;
  /** Markers removed because they resolved to nothing. */
  droppedMarkers: string[];
  /** Claims demoted from finding to interpretation. */
  demotedClaims: number;
  /** Ids the model referenced that exist but were not in the pack. */
  outOfScopeIds: string[];
};

/**
 * Thrown when the output contains a bare author-year — §8 rule 5.
 *
 * A throw rather than a strip, deliberately. The other rules repair a response
 * that is mostly right; this one says the model ignored the format entirely,
 * and a response that invented one citation has no claim on being trusted for
 * the rest. The caller retries once with a stricter prompt, then fails
 * honestly.
 */
export class BareCitationError extends Error {
  constructor(examples: string[]) {
    super(
      "The synthesis tried to cite sources by name instead of selecting from your library, so the whole run was discarded. Nothing was saved. Try again.",
    );
    this.name = "BareCitationError";
    this.examples = examples;
  }

  readonly examples: string[];
}

/**
 * The pack, numbered from one in the order the sources were sent.
 *
 * `allowed` is derived from the same list rather than passed alongside it, so
 * the two cannot disagree about what was actually in the prompt — which is the
 * disagreement §8 rule 3 exists to catch.
 */
export function buildSourcePack(sources: Array<{ id: string }>): SourcePack {
  const byIndex = new Map<number, string>();

  sources.forEach((source, position) => {
    byIndex.set(position + 1, source.id);
  });

  return { byIndex, allowed: new Set(sources.map((source) => source.id)) };
}

/** `[S3]`, `S3`, or `3` — whatever the model returned in a sourceIds array. */
function markerIndex(raw: unknown): number | null {
  if (typeof raw === "number") {
    return Number.isInteger(raw) ? raw : null;
  }

  if (typeof raw !== "string") {
    return null;
  }

  const match = /^\[?\s*S?(\d+)\s*\]?$/i.exec(raw.trim());

  return match ? Number(match[1]) : null;
}

const MARKER_PATTERN = /\[\s*S(\d+)\s*\]/gi;

/**
 * Removes a marker and the hole it leaves.
 *
 * A stripped citation must not be visible as a gap: the student should read a
 * sentence, not the scar of one.
 */
function tidy(text: string): string {
  return text
    .replace(/[ \t]{2,}/g, " ")
    .replace(/\s+([.,;:!?])/g, "$1")
    .trim();
}

function rejectBareCitations(text: string) {
  const bare = findBareCitations(text);

  if (bare.length > 0) {
    console.warn(
      `[research.citations] bare author-year in generated output: ${bare.join(", ")}`,
    );

    throw new BareCitationError(bare);
  }
}

/**
 * Prose with its markers resolved: unresolved ones removed, out-of-scope ones
 * removed, a bare author-year rejected outright.
 */
export function validateProse(
  text: string,
  pack: SourcePack,
): ValidationResult<string> {
  rejectBareCitations(text);

  const droppedMarkers: string[] = [];
  const outOfScopeIds: string[] = [];

  const value = text.replace(MARKER_PATTERN, (marker, digits: string) => {
    const id = pack.byIndex.get(Number(digits));

    if (!id) {
      droppedMarkers.push(`S${digits}`);
      return "";
    }

    if (!pack.allowed.has(id)) {
      outOfScopeIds.push(id);
      return "";
    }

    return marker;
  });

  return {
    value: tidy(value),
    droppedMarkers,
    demotedClaims: 0,
    outOfScopeIds,
  };
}

// --- Citations in a section's text (R5-5) ----------------------------------
//
// A section's text lives on, is edited, and moves between columns: a student
// may copy AI prose into their own text. So a citation stored there names its
// source outright — `[@sourceId]` — rather than by position in one
// generation's pack. `[S2]` means "the second source sent this time"; copied
// out of that context it resolves to nothing, or after a regeneration to a
// different paper. Settled 15 October 2026:
//
// - `[Sn]` is the model's selection syntax and nothing else. It is never stored
//   in a section.
// - The model may only select (§1). A stable marker in model output was not
//   selected, so it is removed like an unresolvable `[Sn]`.
// - The student's own text is never rewritten. Its citations are classified so
//   the editor and critique can flag one that does not resolve.

/** A citation as a section stores it: the source's own id, stable across packs. */
const SOURCE_MARKER_PATTERN = /\[@([A-Za-z0-9_-]+)\]/g;

/**
 * Model prose bound for a section's text: validated against the pack it was
 * generated from, then rewritten so every citation names its source.
 *
 * In order: any stable marker the model wrote itself is removed (it may only
 * select); `validateProse` applies rule 5 (throwing `BareCitationError`) and
 * closes the `[Sn]` markers over the pack; each surviving `[Sn]` becomes the
 * `[@id]` it resolved to. The result holds no `[Sn]` at all.
 */
export function validateSectionProse(
  text: string,
  pack: SourcePack,
): ValidationResult<string> {
  const forged: string[] = [];
  const selectedOnly = text.replace(SOURCE_MARKER_PATTERN, (_marker, id: string) => {
    forged.push(`@${id}`);
    return "";
  });

  const prose = validateProse(selectedOnly, pack);

  // Every `[Sn]` left after `validateProse` resolves and is in scope; the
  // lookup is defensive rather than load-bearing.
  const value = prose.value.replace(MARKER_PATTERN, (_marker, digits: string) => {
    const id = pack.byIndex.get(Number(digits));

    return id ? `[@${id}]` : "";
  });

  return {
    value: tidy(value),
    droppedMarkers: [...forged, ...prose.droppedMarkers],
    demotedClaims: 0,
    outOfScopeIds: prose.outOfScopeIds,
  };
}

export type SectionCitations = {
  /** Ids of this project's sources the text cites, in order of first use. */
  resolved: string[];
  /**
   * Citations that do not resolve, as written: `@id` for a stable marker whose
   * source this project does not have (hand-typed, deleted, or another
   * project's), `Sn` for a pack-relative marker, which means nothing in a
   * section.
   */
  unresolved: string[];
};

/**
 * The citations in a student's own text, classified — never changed.
 *
 * Classification only, by design: the student's words are theirs, so an
 * unresolved citation is flagged for the editor and critique rather than
 * stripped or refused. A bare author-year in their own writing is not an
 * error here; §8 rule 5 governs model output, and critique reports the rest.
 */
export function classifySectionCitations(
  text: string,
  projectSourceIds: ReadonlySet<string>,
): SectionCitations {
  const resolved: string[] = [];
  const unresolved: string[] = [];
  const note = (list: string[], value: string) => {
    if (!list.includes(value)) {
      list.push(value);
    }
  };

  for (const [, id] of text.matchAll(SOURCE_MARKER_PATTERN)) {
    if (projectSourceIds.has(id)) {
      note(resolved, id);
    } else {
      note(unresolved, `@${id}`);
    }
  }

  for (const [, digits] of text.matchAll(MARKER_PATTERN)) {
    note(unresolved, `S${digits}`);
  }

  return { resolved, unresolved };
}

/**
 * One claim, resolved and classified.
 *
 * The `kind` on the way in is ignored entirely — §4 puts that decision here,
 * and a model that labels an unanchored sentence a finding is exactly what
 * this is for.
 */
export function validateClaim(
  claim: { text: string; sourceIds: unknown[]; anchors?: SynthesisClaim["anchors"] },
  pack: SourcePack,
): ValidationResult<SynthesisClaim> {
  const prose = validateProse(claim.text, pack);
  const droppedMarkers = [...prose.droppedMarkers];
  const outOfScopeIds = [...prose.outOfScopeIds];
  const sourceIds: string[] = [];

  for (const raw of claim.sourceIds ?? []) {
    const index = markerIndex(raw);
    const id = index === null ? undefined : pack.byIndex.get(index);

    if (!id) {
      const label = typeof raw === "string" ? raw.replace(/[[\]]/g, "") : String(raw);

      if (!droppedMarkers.includes(label)) {
        droppedMarkers.push(label);
      }

      continue;
    }

    // Rule 3. The model naming a source that exists elsewhere in the project
    // is the subtlest failure mode and the one that most looks correct.
    if (!pack.allowed.has(id)) {
      if (!outOfScopeIds.includes(id)) {
        outOfScopeIds.push(id);
      }

      continue;
    }

    if (!sourceIds.includes(id)) {
      sourceIds.push(id);
    }
  }

  const kind = sourceIds.length > 0 ? "finding" : "interpretation";

  return {
    value: {
      text: prose.value,
      sourceIds,
      ...(claim.anchors ? { anchors: claim.anchors } : {}),
      kind,
    },
    droppedMarkers,
    demotedClaims: kind === "interpretation" ? 1 : 0,
    outOfScopeIds,
  };
}

/** Every claim, with the counts summed for the log line §8 rule 6 asks for. */
export function validateClaims(
  claims: Array<{ text: string; sourceIds: unknown[] }>,
  pack: SourcePack,
): ValidationResult<SynthesisClaim[]> {
  const value: SynthesisClaim[] = [];
  const droppedMarkers: string[] = [];
  const outOfScopeIds: string[] = [];
  let demotedClaims = 0;

  for (const claim of claims) {
    const result = validateClaim(claim, pack);

    value.push(result.value);
    demotedClaims += result.demotedClaims;

    for (const marker of result.droppedMarkers) {
      if (!droppedMarkers.includes(marker)) {
        droppedMarkers.push(marker);
      }
    }

    for (const id of result.outOfScopeIds) {
      if (!outOfScopeIds.includes(id)) {
        outOfScopeIds.push(id);
      }
    }
  }

  return { value, droppedMarkers, demotedClaims, outOfScopeIds };
}

/**
 * §8 rule 6: a rising rate here is the signal a prompt or a provider has
 * regressed, so it is logged even when the output was repaired successfully.
 */
export function logValidation(
  where: string,
  result: Pick<
    ValidationResult<unknown>,
    "droppedMarkers" | "demotedClaims" | "outOfScopeIds"
  >,
) {
  if (
    result.droppedMarkers.length === 0 &&
    result.outOfScopeIds.length === 0 &&
    result.demotedClaims === 0
  ) {
    return;
  }

  console.warn(
    `[research.citations] ${where}: dropped ${result.droppedMarkers.length} marker(s) (${result.droppedMarkers.join(", ") || "none"}), ${result.outOfScopeIds.length} out of scope, ${result.demotedClaims} claim(s) demoted`,
  );
}
