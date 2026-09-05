import "server-only";

import { DocumentExtractionStatus } from "@prisma/client";
import { getDocumentProxy } from "unpdf";

// unpdf bundles a pdf.js build that calls Math.sumPrecise in seventeen places
// and omits the guard the stock pdfjs-dist build and the worker in /public
// both ship. Math.sumPrecise is a Stage 3 proposal that Node does not have
// yet, so every one of those sites throws. pdf.js catches them — the calls
// are in font glyph-table rewriting and XFA layout, neither on the text
// path — so extraction has always succeeded, and this is not a correctness
// fix.
//
// It is a legibility one. Seventeen TypeErrors per upload is enough noise to
// bury a real error, and it did: the unmetered-provider failure that killed
// metadata extraction sat in the middle of them for a whole slice.
//
// This is the polyfill pdf.js ships verbatim. Delete it once unpdf includes
// the guard or Node ships the proposal — the typeof check makes both safe.
// Typed locally rather than via a global declaration: the proposal is not in
// this TypeScript lib yet, and widening the global Math would tell every other
// file it can call something Node does not have.
const mathWithSum = Math as {
  sumPrecise?: (values: Iterable<number>) => number;
};

if (typeof mathWithSum.sumPrecise !== "function") {
  mathWithSum.sumPrecise = (values: Iterable<number>) => {
    let total = 0;

    for (const value of values) {
      total += value;
    }

    return total;
  };
}

// Gemini reads an uploaded PDF directly. Every other provider in the
// fallback chain is text-only, so a PDF has to be turned into structured
// Markdown up front — tables as Markdown tables, headings as headings —
// or a fallback answer silently degrades into guessing from a flat text
// dump. This module is that pass.

export const maxStoredExtractionChars = 400_000;

// Below this much text per page the PDF is almost certainly scanned or
// image-only: pdf.js still "succeeds", it just returns nothing usable.
// The per-page figure carries the decision; the total is only a floor to
// reject a document whose single page holds a stray header and nothing else.
const minUsableCharsPerPage = 40;
const minUsableCharsTotal = 60;

// A line whose tallest glyph is this much bigger than the document's body
// text is treated as a heading.
const headingSizeRatio = 1.18;
const subheadingSizeRatio = 1.45;
const maxHeadingChars = 110;

// Horizontal gap (in PDF points, scaled by font size) that separates two
// table cells rather than two words.
const columnGapRatio = 1.6;
const minColumnGapPoints = 12;

// A run of lines only becomes a table if enough of them share a cell count.
const minTableRows = 2;

type TextPiece = {
  text: string;
  x: number;
  endX: number;
  y: number;
  height: number;
  fontName: string;
};

type Line = {
  y: number;
  pieces: TextPiece[];
  maxHeight: number;
};

// pdf.js does not report weight, but it does give each font a distinct id,
// so a bold heading set at body size still differs from the body font.
type DocumentTypography = {
  bodyHeight: number;
  bodyFontName: string;
};

export type PdfExtractionResult = {
  status: DocumentExtractionStatus;
  markdown: string;
  charCount: number;
  pageCount: number;
};

function median(values: number[]) {
  if (values.length === 0) {
    return 0;
  }

  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);

  return sorted.length % 2 === 0
    ? (sorted[middle - 1]! + sorted[middle]!) / 2
    : sorted[middle]!;
}

function groupIntoLines(pieces: TextPiece[]): Line[] {
  const lines: Line[] = [];

  // PDF y grows upward, so reading order is descending y.
  const sorted = [...pieces].sort((a, b) => b.y - a.y || a.x - b.x);

  for (const piece of sorted) {
    // Half the glyph height is a forgiving-enough tolerance to keep
    // superscripts and slightly-off baselines on their own line.
    const tolerance = Math.max(piece.height * 0.5, 2);
    const line = lines.find((candidate) => Math.abs(candidate.y - piece.y) <= tolerance);

    if (line) {
      line.pieces.push(piece);
      line.maxHeight = Math.max(line.maxHeight, piece.height);
    } else {
      lines.push({ y: piece.y, pieces: [piece], maxHeight: piece.height });
    }
  }

  for (const line of lines) {
    line.pieces.sort((a, b) => a.x - b.x);
  }

  return lines;
}

function splitLineIntoCells(line: Line, bodyHeight: number) {
  const gapThreshold = Math.max(bodyHeight * columnGapRatio, minColumnGapPoints);
  const cells: string[] = [];
  let current = "";
  let previousEndX: number | null = null;

  for (const piece of line.pieces) {
    if (previousEndX !== null && piece.x - previousEndX > gapThreshold) {
      cells.push(current.trim());
      current = "";
    }

    current += current && !current.endsWith(" ") && !piece.text.startsWith(" ") ? " " : "";
    current += piece.text;
    previousEndX = piece.endX;
  }

  cells.push(current.trim());

  return cells.filter((cell, index) => cell.length > 0 || index < cells.length - 1);
}

function escapeTableCell(cell: string) {
  return cell.replace(/\|/g, "\\|").replace(/\s+/g, " ").trim();
}

function renderTable(rows: string[][]) {
  const columnCount = Math.max(...rows.map((row) => row.length));
  const normalized = rows.map((row) => {
    const padded = [...row];

    while (padded.length < columnCount) {
      padded.push("");
    }

    return padded.map(escapeTableCell);
  });

  const [header, ...body] = normalized;

  return [
    `| ${header!.join(" | ")} |`,
    `| ${header!.map(() => "---").join(" | ")} |`,
    ...body.map((row) => `| ${row.join(" | ")} |`),
  ].join("\n");
}

function headingPrefix(line: Line, typography: DocumentTypography) {
  const text = line.pieces.map((piece) => piece.text).join("").trim();

  // Page numbers sit alone in their own font and would otherwise read as
  // headings.
  if (!text || text.length > maxHeadingChars || /^[ivxlcdm\d]{1,5}$/i.test(text)) {
    return null;
  }

  if (line.maxHeight >= typography.bodyHeight * subheadingSizeRatio) {
    return "## ";
  }

  if (line.maxHeight >= typography.bodyHeight * headingSizeRatio) {
    return "### ";
  }

  // A short line typeset entirely in a font the body text never uses is
  // almost always a bold section heading. Emphasis inside a paragraph is
  // excluded because such a line also contains body-font pieces, and
  // sentence-final punctuation rules out ordinary short prose lines.
  const fontNames = new Set(
    line.pieces.filter((piece) => piece.text.trim()).map((piece) => piece.fontName),
  );

  if (
    fontNames.size === 1 &&
    !fontNames.has(typography.bodyFontName) &&
    !/[.,;:]$/.test(text)
  ) {
    return "### ";
  }

  return null;
}

function renderPage(lines: Line[], typography: DocumentTypography) {
  const blocks: string[] = [];
  const cellsPerLine = lines.map((line) =>
    splitLineIntoCells(line, typography.bodyHeight),
  );

  let index = 0;

  while (index < lines.length) {
    const cells = cellsPerLine[index]!;

    // A table is a run of consecutive lines that all split into the same
    // number of columns (2+). One such line on its own is just a line with
    // a wide gap in it, so require a run.
    if (cells.length >= 2) {
      let end = index + 1;

      while (end < lines.length && cellsPerLine[end]!.length === cells.length) {
        end += 1;
      }

      if (end - index >= minTableRows) {
        blocks.push(renderTable(cellsPerLine.slice(index, end)));
        index = end;
        continue;
      }
    }

    const line = lines[index]!;
    const text = cells.join(" ").replace(/\s+/g, " ").trim();

    if (text) {
      const prefix = headingPrefix(line, typography);
      blocks.push(prefix ? `${prefix}${text}` : text);
    }

    index += 1;
  }

  // Re-join wrapped prose: a plain paragraph line that does not end a
  // sentence belongs with the line under it.
  const merged: string[] = [];

  for (const block of blocks) {
    const previous = merged[merged.length - 1];
    const isPlain = (value: string) => !value.startsWith("#") && !value.startsWith("|");

    if (
      previous &&
      isPlain(previous) &&
      isPlain(block) &&
      !/[.!?:;]$/.test(previous) &&
      previous.length > 40
    ) {
      merged[merged.length - 1] = `${previous} ${block}`;
      continue;
    }

    merged.push(block);
  }

  return merged.join("\n\n");
}

export async function extractPdfMarkdown(
  data: Uint8Array,
): Promise<PdfExtractionResult> {
  let pageCount = 0;

  try {
    const pdf = await getDocumentProxy(data);
    pageCount = pdf.numPages;

    const pageBlocks: string[] = [];
    const allHeights: number[] = [];
    const charsPerFont = new Map<string, number>();
    const pagePieces: TextPiece[][] = [];

    for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber += 1) {
      const page = await pdf.getPage(pageNumber);
      const textContent = await page.getTextContent();
      const pieces: TextPiece[] = [];

      for (const item of textContent.items) {
        if (!("str" in item) || typeof item.str !== "string" || !item.str.trim()) {
          continue;
        }

        const x = item.transform[4] as number;
        const y = item.transform[5] as number;
        const height = (item.height as number) || 0;
        const fontName = (item.fontName as string) || "";

        pieces.push({
          text: item.str,
          x,
          endX: x + ((item.width as number) || 0),
          y,
          height,
          fontName,
        });

        if (height > 0) {
          allHeights.push(height);
        }

        charsPerFont.set(
          fontName,
          (charsPerFont.get(fontName) ?? 0) + item.str.trim().length,
        );
      }

      pagePieces.push(pieces);
    }

    // Body size and body font are measured across the whole document so a
    // title page does not make every heading on page 2 look like body text.
    const typography: DocumentTypography = {
      bodyHeight: median(allHeights) || 10,
      bodyFontName:
        [...charsPerFont.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "",
    };

    for (const [pageIndex, pieces] of pagePieces.entries()) {
      const rendered = renderPage(groupIntoLines(pieces), typography);

      if (rendered.trim()) {
        pageBlocks.push(`[Page ${pageIndex + 1}]\n\n${rendered}`);
      }
    }

    const markdown = pageBlocks.join("\n\n").slice(0, maxStoredExtractionChars);
    const charCount = markdown.replace(/\s+/g, "").length;
    const isUsable =
      charCount >= minUsableCharsTotal &&
      charCount >= minUsableCharsPerPage * Math.max(pageCount, 1);

    return {
      status: isUsable
        ? DocumentExtractionStatus.READY
        : DocumentExtractionStatus.INSUFFICIENT,
      markdown,
      charCount,
      pageCount,
    };
  } catch {
    return {
      status: DocumentExtractionStatus.FAILED,
      markdown: "",
      charCount: 0,
      pageCount,
    };
  }
}
