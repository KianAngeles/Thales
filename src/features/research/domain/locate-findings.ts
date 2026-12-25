// Finds where a finding's quote sits in a paper's stored text.
//
// Pure and client-safe. The rule it is built around: no location is better than
// a wrong one, so every doubt is a miss. A quote that is short, absent, or only
// matches after guesswork is left out of the result rather than pinned to a
// plausible page.
//
// Two stored shapes are understood. Extracted PDFs mark each page with a
// `[Page N]` line (`src/lib/pdf/extraction.ts`); Europe PMC full text has no
// page markers but uses markdown headings, which stand in as the location.

export const MIN_QUOTE_WORDS = 6;
export const MAX_QUOTE_WORDS = 60;

export type LocatedQuote = {
  quote: string;
  pdfPage: number | null;
  section: string | null;
  printedPage: string | null;
};

export type LocateResult = {
  pageCount: number | null;
  located: Record<string, LocatedQuote>;
};

/** A `[Page N]` line, as `src/lib/pdf/extraction.ts` writes it. */
export const PAGE_MARKER = /^\[Page (\d+)\][ \t]*$/;
// A page reference ("p. 345", "pp. 345-350", "345"), not a section ("§3.2",
// "3.2"): only the first number of a page reference is a page.
const PAGE_REF = /^\s*(?:(?:pp?|pages?)\.?\s*)?(\d+)(?![.\d]*\d)/i;
const HEADING = /^#{1,6}[ \t]+(.+?)[ \t]*#*[ \t]*$/;

/**
 * The form both the stored text and a quote are compared in: ligatures folded
 * (NFKC), soft hyphens and line-break hyphenation joined, curly quotes
 * straightened, whitespace collapsed.
 */
export function normaliseForMatch(text: string): string {
  return text
    .normalize("NFKC")
    .replace(/\u00ad/g, "")
    .replace(/-[ \t]*\r?\n[ \t]*/g, "")
    .replace(/[\u2018\u2019\u201A\u201B]/g, "'")
    .replace(/[\u201C\u201D\u201E\u201F]/g, '"')
    .replace(/\s+/g, " ")
    .trim();
}

type Segment = {
  page: number | null;
  section: string | null;
  raw: string;
};

function splitSegments(text: string): { segments: Segment[]; pageCount: number | null } {
  const lines = text.split(/\r?\n/);
  const hasPages = lines.some((line) => PAGE_MARKER.test(line));
  const segments: Segment[] = [];
  let current: Segment = { page: null, section: null, raw: "" };
  let pageCount: number | null = null;

  const flush = () => {
    if (current.raw.trim()) {
      segments.push(current);
    }
  };

  for (const line of lines) {
    const marker = PAGE_MARKER.exec(line);

    if (marker) {
      const page = Number(marker[1]);

      flush();
      current = { page, section: null, raw: "" };
      pageCount = pageCount === null ? page : Math.max(pageCount, page);
      continue;
    }

    const heading = hasPages ? null : HEADING.exec(line);

    if (heading) {
      flush();
      current = { page: null, section: heading[1].trim(), raw: `${line}\n` };
      continue;
    }

    current.raw += `${line}\n`;
  }

  flush();

  return { segments, pageCount };
}

// How many non-empty lines at each end of a page count as its running header
// or footer.
const RUNNING_LINES = 2;

// A page with this many non-empty lines or fewer has no body between its
// header and footer, so every line would count as one and any lone number
// (a figure page's axis tick) would pass. Such pages never give a printed page.
const MAX_SHORT_PAGE_LINES = 4;

/**
 * Whether `number` is the page's running page number: a standalone line in its
 * header or footer (the first or last two non-empty lines), and nowhere else
 * on the page as a standalone line. A chart's axis ticks or a table's
 * one-value rows are standalone numbers too, and would otherwise confirm a
 * page number the model copied from the `[Page N]` marker. Short pages, mostly
 * figure pages, never confirm one: their findings show the PDF page instead.
 */
function isRunningPageNumber(raw: string, number: string): boolean {
  const lines = raw.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  if (lines.length <= MAX_SHORT_PAGE_LINES) return false;
  const standalone = lines.filter((line) => line === number).length;
  const edges = [...lines.slice(0, RUNNING_LINES), ...lines.slice(-RUNNING_LINES)];

  return standalone === 1 && edges.includes(number);
}

export function locateFindings(
  text: string,
  findings: readonly { id: string; quote: string; pageRef: string }[],
): LocateResult {
  const { segments, pageCount } = splitSegments(text);

  // Segments are normalised one by one and joined with a space, so a quote can
  // span a boundary while its start offset still names one segment.
  let haystack = "";
  const starts: number[] = [];

  for (const segment of segments) {
    if (haystack) {
      haystack += " ";
    }
    starts.push(haystack.length);
    haystack += normaliseForMatch(segment.raw);
  }

  const located: Record<string, LocatedQuote> = {};

  for (const finding of findings) {
    const quote = normaliseForMatch(finding.quote);
    const words = quote ? quote.split(" ").length : 0;

    if (!finding.id || words < MIN_QUOTE_WORDS || words > MAX_QUOTE_WORDS) {
      continue;
    }

    const at = haystack.indexOf(quote);

    if (at === -1) {
      continue;
    }

    let index = 0;

    for (let i = 0; i < starts.length; i += 1) {
      if (starts[i] <= at) {
        index = i;
      } else {
        break;
      }
    }

    const segment = segments[index];
    const printed = PAGE_REF.exec(finding.pageRef)?.[1] ?? null;

    located[finding.id] = {
      quote: finding.quote.trim(),
      pdfPage: segment.page,
      section: segment.section,
      printedPage:
        printed !== null &&
        segment.page !== null &&
        isRunningPageNumber(segment.raw, printed)
          ? printed
          : null,
    };
  }

  return { pageCount, located };
}
