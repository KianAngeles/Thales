import { MIN_QUOTE_WORDS, normaliseForMatch } from "@/src/features/research/domain/locate-findings";

// Finds a finding's quote in rendered text that arrives in pieces: a PDF
// page's text-layer spans, or the text nodes of a rendered reader.
//
// Pure and client-safe. Pieces break text wherever the renderer chose to, often
// mid-word and without the spaces between them, so both sides are compared
// with every space removed, each character normalised the way the locator
// normalises (`normaliseForMatch`). The whole quote must be there: a partial
// match is a miss, never a guess at where it might be.

export type QuotePosition = { piece: number; offset: number };

/** Where the quote starts, and where it ends (exclusive), in the pieces. */
export type QuoteMatch = { start: QuotePosition; end: QuotePosition };

type Source = { piece: number; offset: number; length: number };

function compact(text: string, keep?: (offset: number) => boolean) {
  const chars: string[] = [];
  const sources: { offset: number; length: number }[] = [];

  for (let offset = 0; offset < text.length;) {
    const char = String.fromCodePoint(text.codePointAt(offset)!);

    if (!keep || keep(offset)) {
      for (const out of normaliseForMatch(char)) {
        chars.push(out);
        sources.push({ offset, length: char.length });
      }
    }

    offset += char.length;
  }

  return { chars, sources };
}

function haystack(pieces: readonly string[], joinHyphens: boolean) {
  let text = "";
  const map: Source[] = [];

  pieces.forEach((piece, index) => {
    // A word hyphenated across a line break arrives as "re-" then "call": the
    // locator joined those, so the second pass does too.
    const hyphen = joinHyphens && index < pieces.length - 1 ? piece.trimEnd() : "";
    const dropAt = hyphen.endsWith("-") ? hyphen.length - 1 : -1;
    const { chars, sources } = compact(piece, (offset) => offset !== dropAt);

    text += chars.join("");
    for (const source of sources) {
      map.push({ piece: index, ...source });
    }
  });

  return { text, map };
}

export function matchQuote(pieces: readonly string[], quote: string): QuoteMatch | null {
  const normalised = normaliseForMatch(quote);

  if (!normalised || normalised.split(" ").length < MIN_QUOTE_WORDS) {
    return null;
  }

  const needle = compact(normalised).chars.join("");

  for (const joinHyphens of [false, true]) {
    const { text, map } = haystack(pieces, joinHyphens);
    const at = text.indexOf(needle);

    if (at !== -1) {
      const first = map[at];
      const last = map[at + needle.length - 1];

      return {
        start: { piece: first.piece, offset: first.offset },
        end: { piece: last.piece, offset: last.offset + last.length },
      };
    }
  }

  return null;
}
