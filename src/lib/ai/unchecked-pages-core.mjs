/**
 * Leaves out the page numbers an AI wrote in brackets: nothing checked them.
 * Applied where a reply is shown; the stored text is never changed. Plain .mjs
 * (typed with JSDoc) so `npm run flags:report` can load it under bare node.
 *
 * It runs on every streamed chunk over the whole reply, so every pass is linear.
 */

const GAP = "[ \\t\\u00a0\\u202f]";
const PAGE_LABEL = `(?:pages?|pgs?|pp?)(?:\\.${GAP}*|${GAP}+)`;
const PAGE_SEPARATOR = `${GAP}*(?:[-\\u2010-\\u2015,;&]|and(?![a-z])|to(?![a-z]))${GAP}*`;
const PAGE_LIST = `${PAGE_LABEL}\\d{1,5}(?:${PAGE_SEPARATOR}(?:${PAGE_LABEL})?\\d{1,5})*`;
/** A bracket holding a page, or a list of pages, and nothing else. */
const BRACKET = `[(\\[]${GAP}*(?:pdf${GAP}+)?${PAGE_LIST}${GAP}*[)\\]]`;

const everyBracket = new RegExp(BRACKET, "gi");
const wholeBracket = new RegExp(`^${BRACKET}$`, "i");
const everyPageList = new RegExp(`(?<![\\p{L}\\p{N}_])${PAGE_LIST}`, "giu");
const pageOrRange = /(\d{1,5})(?:[ \t\u00a0\u202f]*(?:[-\u2010-\u2015]|to)[ \t\u00a0\u202f]*(?:(?:pgs?|pp?)\.?[ \t]*)?(\d{1,5}))?/gi;
const LONGEST_RANGE = 500;

/** @param {string} text Every page number in a page list, ranges written out. */
function pageNumbers(text) {
  /** @type {string[]} */
  const pages = [];
  for (const [, from, to] of text.matchAll(pageOrRange)) {
    const first = Number(from);
    const last = to === undefined ? first : Number(to);
    if (last < first || last - first > LONGEST_RANGE) pages.push(String(first), String(last));
    else for (let page = first; page <= last; page += 1) pages.push(String(page));
  }
  return pages;
}

/**
 * The pages a student wrote themselves ("p. 12", "pages 3-5"), each once.
 * @param {string} text
 * @returns {string[]}
 */
export function pagesInText(text) {
  return [...new Set((text.match(everyPageList) ?? []).flatMap(pageNumbers))];
}

const fenceOpen = /^[ \t>]*(?:(?:[-*+]|\d{1,9}[.)])[ \t]+)?(`{3,}(?=[^`]*$)|~{3,})/;
const fenceClose = /^[ \t>]*(`{3,}|~{3,})[ \t]*$/;
// A blank line, or a list item, heading or table row: inline code ends there.
const newBlock = /^[ \t>]*(?:$|(?:[-*+]|\d{1,9}[.)]|#{1,6})[ \t]|\|)/;
const inlineToken = /\\\\|\\[()[\]$]|\\?`+|\$\$?|\n/g;

/**
 * Adds the inline code and formulas of one block of prose to `ranges`.
 * @param {string} block
 * @param {number} offset
 * @param {boolean} unfinished Its last code span may still be being written.
 * @param {[number, number][]} ranges
 */
function inlineRanges(block, offset, unfinished, ranges) {
  /** @type {{ start: number, end: number, line: number, opens: string, closes: string }[]} */
  const tokens = [];
  let line = 0;
  for (const match of block.matchAll(inlineToken)) {
    let [value] = match;
    const start = match.index;
    const end = start + value.length;
    let opens = "";
    let closes = "";
    if (value === "\n") line += 1;
    else if (value.endsWith("`")) {
      // An escaped first backtick cannot open a span, but it can close one.
      const escaped = value.startsWith("\\");
      if (escaped) value = value.slice(1);
      closes = value;
      opens = escaped ? value.slice(1) : value;
    } else if (value === "\\(") opens = "\\)";
    else if (value === "\\[") opens = "\\]";
    else if (value === "\\)" || value === "\\]") closes = value;
    else if (value === "$$") opens = closes = value;
    else if (value === "$") {
      // "$x$" is a formula; "$5 and $10" is money.
      if (/\S/.test(block[end] ?? "")) opens = value;
      if (/[^\s\\]/.test(block[start - 1] ?? "") && !/\d/.test(block[end] ?? "")) closes = value;
    }
    if (opens || closes) tokens.push({ start, end, line, opens, closes });
  }

  /** @type {Map<string, { list: typeof tokens, next: number }>} */
  const closers = new Map();
  for (const token of tokens) {
    if (!token.closes) continue;
    const entry = closers.get(token.closes) ?? { list: [], next: 0 };
    entry.list.push(token);
    closers.set(token.closes, entry);
  }

  let done = 0;
  for (const token of tokens) {
    if (!token.opens || token.start < done) continue;
    const entry = closers.get(token.opens);
    while (entry && entry.next < entry.list.length && entry.list[entry.next].start < token.end) entry.next += 1;
    const closer = entry?.list[entry.next];
    if (closer && (token.opens !== "$" || closer.line === token.line)) {
      ranges.push([offset + token.start, offset + closer.end]);
      done = closer.end;
    } else if (unfinished && token.opens.startsWith("`")) {
      ranges.push([offset + token.start, offset + block.length]);
      return;
    }
  }
}

/**
 * Where code and formulas are, in order.
 * @param {string} text
 * @param {boolean} streaming
 * @returns {[number, number][]}
 */
function codeRanges(text, streaming) {
  /** @type {[number, number][]} */
  const ranges = [];
  let block = 0;
  let fence = "";
  let fenceStart = 0;
  let start = 0;
  const flush = (/** @type {number} */ end, unfinished = false) => {
    if (end > block) inlineRanges(text.slice(block, end), block, unfinished, ranges);
    block = end;
  };
  while (start < text.length) {
    const newline = text.indexOf("\n", start);
    const end = newline === -1 ? text.length : newline + 1;
    const line = text.slice(start, end).replace(/\r?\n$/, "");
    if (fence) {
      const close = fenceClose.exec(line)?.[1];
      if (close && close[0] === fence[0] && close.length >= fence.length) {
        ranges.push([fenceStart, end]);
        fence = "";
        block = end;
      }
    } else {
      const open = fenceOpen.exec(line)?.[1];
      if (open) {
        flush(start);
        fence = open;
        fenceStart = start;
      } else if (newBlock.test(line)) flush(start);
    }
    start = end;
  }
  if (fence) ranges.push([fenceStart, text.length]);
  else flush(text.length, streaming);
  return ranges;
}

const LONGEST_HELD = 200;
const bracketHeads = ["pdf page.", "pdf pages.", "pdf pgs.", "pdf pg.", "pdf pp.", "pdf p.", "page.", "pages.", "pgs.", "pg.", "pp.", "p."];
const halfWord = /(?<=[\d \t\u00a0\u202f,;&.\-\u2010-\u2015])(?:pages|page|pag|pa|pgs|pg|pp|p|and|an|a|to|t)\.?[ \t]*$/i;

/**
 * Where a bracket that may still turn into a page starts, at the very end of a
 * reply being written; the length of the text when there is none.
 * @param {string} text
 * @param {[number, number][]} code
 */
function heldFrom(text, code) {
  const tail = text.slice(-LONGEST_HELD);
  const open = Math.max(tail.lastIndexOf("("), tail.lastIndexOf("["));
  if (open === -1) return text.length;
  const fragment = tail.slice(open);
  const start = text.length - fragment.length;
  if (/[)\]\n]/.test(fragment) || code.some(([from, to]) => start >= from && start < to)) return text.length;
  const head = fragment.slice(1).replace(/^[ \t]+/, "").toLowerCase();
  const close = fragment[0] === "(" ? ")" : "]";
  const whole = fragment.replace(halfWord, "");
  const couldBePage = bracketHeads.some((known) => known.startsWith(head)) ||
    [fragment, whole].some((value) => ["", "1", " 1"].some((rest) => wholeBracket.test(value + rest + close)));
  return couldBePage ? start : text.length;
}

const space = /[ \t\u00a0\u202f]/;
/** "(p. 4, 2021)" holds a year too, so it is not purely a page. */
const authorYear = /(?<![a-z])(?:p|pg|page)\.?[ \t]*\d{1,5},[ \t]*(?:19|20)\d\d[ \t]*[)\]]$/i;
/** The rest of a Markdown link's words, then its address. */
const linkTail = /[^[\]\n]{0,100}\]\(/y;
const lineStart = /^(?:[ \t>]|(?:[-*+]|\d{1,9}[.)]|#{1,6})(?=[ \t]|$))*$/;

/** Whether only Markdown structure, or nothing, stands before `at` on its line. */
function startsLine(/** @type {string} */ text, /** @type {number} */ at) {
  const from = Math.max(0, at - 40);
  const before = text.slice(from, at);
  const newline = before.lastIndexOf("\n");
  if (newline === -1 && from > 0) return false;
  return lineStart.test(before.slice(newline + 1));
}

/**
 * @param {string} text A reply as the AI wrote it.
 * @param {readonly string[]} allowedPages Pages the student wrote in the question.
 * @param {{ streaming?: boolean }} [options]
 * @returns {string} The reply without the bracketed pages nobody checked.
 */
export function removeUncheckedPages(text, allowedPages, options = {}) {
  const streaming = options.streaming === true;
  const code = codeRanges(text, streaming);
  const allowed = new Set(allowedPages);
  let shown = "";
  let kept = 0;
  let range = 0;

  for (const match of text.matchAll(everyBracket)) {
    const [bracket] = match;
    let start = match.index;
    let end = start + bracket.length;
    while (range < code.length && code[range][1] <= start) range += 1;
    if (range < code.length && code[range][0] < end) continue;

    const square = bracket[0] === "[";
    const next = text[end];
    if (square !== bracket.endsWith("]")) continue;
    // Markdown links: "[p. 12](url)", "[p. 12]: url", "[see (p. 1)](url)" and "[text](p.12)".
    if (square && (next === "(" || (next === ":" && startsLine(text, start)))) continue;
    linkTail.lastIndex = end;
    if (linkTail.test(text)) continue;
    if (!square && text[start - 1] === "]" && !/\s/.test(bracket)) continue;
    if (authorYear.test(bracket) || pageNumbers(bracket).every((page) => allowed.has(page))) continue;

    // "**(p. 1)**" goes with its marks, which would otherwise show.
    const mark = ["**", "__", "*", "_"].find((value) => text.startsWith(value, end) && text.startsWith(value, start - value.length));
    if (mark && start - mark.length >= kept && /^[\s(]?$/.test(text[start - mark.length - 1] ?? "") &&
      /^[\s.,;:!?)]?$/.test(text[end + mark.length] ?? "")) {
      start -= mark.length;
      end += mark.length;
    }
    if (startsLine(text, start)) {
      // The indentation or list marker stays; the space after the page goes.
      while (space.test(text[end] ?? "")) end += 1;
    } else {
      while (start > kept && space.test(text[start - 1])) start -= 1;
    }
    shown += text.slice(kept, start);
    kept = end;
  }
  shown += text.slice(kept);

  if (!streaming) return shown;
  // Nothing held back was removed above, so it ends both texts alike.
  const held = text.length - heldFrom(text, code);
  if (held === 0) return shown;
  let end = shown.length - held;
  // Not a /[ ]+$/ pattern: that is quadratic on a long run of spaces.
  while (end > 0 && space.test(shown[end - 1])) end -= 1;
  return shown.slice(0, end);
}
