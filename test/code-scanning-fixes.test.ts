import { expect, it, vi } from "vitest";

// The two harmless findings worth fixing from GitHub's code scanning.

const mocks = vi.hoisted(() => ({ getDocumentProxy: vi.fn() }));

vi.mock("unpdf", () => ({ getDocumentProxy: mocks.getDocumentProxy }));
vi.mock("@/src/lib/db/client", () => ({ prisma: {} }));

import { newSectionId } from "@/src/features/research/server/sections";
import { extractPdfMarkdown } from "@/src/lib/pdf/extraction";

it("makes section ids whose characters are all equally likely", () => {
  const characters = Array.from({ length: 20_000 }, () => newSectionId().slice(1)).join("");
  const share = characters.replace(/[^a-d]/g, "").length / characters.length;

  expect(newSectionId()).toMatch(/^c[a-z0-9]{24}$/);
  // 4 of 36 is 0.111. The old way gave 0.125, about 30 standard deviations off.
  expect(Math.abs(share - 4 / 36)).toBeLessThan(0.004);
});

it("keeps a table cell whole when a backslash comes before a bar", async () => {
  const rows = [["Symbol", "Meaning"], ["a\\|b", "either"], ["C:\\data", "folder"]];
  const items = rows.flatMap((row, line) => row.map((str, column) => ({
    str, transform: [10, 0, 0, 10, 50 + column * 250, 700 - line * 20], width: str.length * 5, height: 10, fontName: "f1", hasEOL: false,
  })));
  mocks.getDocumentProxy.mockResolvedValue({
    numPages: 1, getPage: async () => ({ getTextContent: async () => ({ items }) }), loadingTask: { destroy: vi.fn().mockResolvedValue(undefined) },
  });

  const { markdown } = await extractPdfMarkdown(new Uint8Array());

  // Two backslashes read as one, and the third keeps the bar inside the cell.
  expect(markdown).toContain("| a\\\\\\|b | either |");
  // A backslash anywhere else is left as the PDF has it.
  expect(markdown).toContain("| C:\\data | folder |");
});
