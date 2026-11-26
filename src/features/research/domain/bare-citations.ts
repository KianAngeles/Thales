// The capitalized name keeps ordinary prose like "in 2019" out of the check.
// Generated text must cite a numbered source selection instead (see §8).
export const BARE_CITATION_PATTERNS = [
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
