// The capitalized name keeps ordinary prose like "in 2019" out of the check.
// Generated text must cite a numbered source selection instead (see §8).

/**
 * Lower-case name particles a surname can start with: "van der Berg",
 * "De Leon". Matching them keeps a multi-word surname whole, so a warning
 * never replaces only the last word of a name.
 */
export const SURNAME_PARTICLES = [
  "van", "von", "der", "den", "de", "del", "della", "di", "da", "du", "dos", "das", "le", "la", "ten", "ter",
];

const particle = `(?:${SURNAME_PARTICLES.map((word) => `[${word[0].toUpperCase()}${word[0]}]${word.slice(1)}`).join("|")})`;
// Never start inside a word, so "data" is not read as the particle "da" and
// "iPhone" is not a name. A short lower-case prefix joined by an apostrophe or
// hyphen belongs to the name: "al-Farabi", "d'Souza".
const surname = `(?<!\\p{L})(?:${particle}\\s+)*(?:\\p{Ll}{1,3}['’-])?[A-Z][\\p{L}'’-]+`;
const coAuthor = `(?:${particle}\\s+)*[\\p{L}'’.-]+`;

// Smith (2019) · Smith & Jones (2019) · Reyes et al. (2021) · van der Berg (2018)
//
// The word after a connector is optional, which is exactly what "et al."
// needs: nothing follows it before the year. Requiring a trailing word made
// this pattern miss the commonest narrative citation there is, while the
// parenthesised "(Reyes et al., 2021)" matched — so the gap only showed up on
// a card that cited in prose rather than in brackets.
export const NARRATIVE_CITATION_PATTERN = new RegExp(
  `${surname}(?:\\s+(?:et\\s+al\\.?|&|and)(?:\\s+${coAuthor})?)*\\s+\\(\\s*(?:19|20)\\d{2}[a-z]?\\s*\\)`,
  "gu",
);

export const BARE_CITATION_PATTERNS = [
  // (Smith, 2019) · (Smith & Jones, 2019) · (Reyes et al., 2021) · (Smith 2019)
  new RegExp(
    `\\(\\s*${surname}(?:\\s+(?:et\\s+al\\.?|&|and)\\s*(?:${coAuthor})?)*\\s*,?\\s*(?:19|20)\\d{2}[a-z]?\\s*\\)`,
    "gu",
  ),
  NARRATIVE_CITATION_PATTERN,
];
