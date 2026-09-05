import "server-only";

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
