import { describe, expect, it } from "vitest";

import { findingHref, findingLocation } from "@/src/features/research/domain/finding-location";
import type { SourceCardFinding } from "@/src/features/research/domain/source-card";

const finding = (over: Partial<SourceCardFinding> = {}): SourceCardFinding => ({
  claim: "c",
  pageRef: "",
  id: "f1",
  quote: "the quote",
  pdfPage: 4,
  section: null,
  ...over,
});
const card = (printedPages: Record<string, string> = {}, pageCount: number | null = 12) => ({
  pageCount,
  printedPages,
});

describe("findingLocation", () => {
  it("uses verified metadata range", () => {
    for (const pages of ["341–352", "341-352", "pp. 341-352"]) {
      const loc = findingLocation({ metadataVerified: true, pages }, card(), finding());
      expect(loc?.label).toBe("p. 344");
    }
  });

  it("returns the finding fields", () => {
    expect(findingLocation({ metadataVerified: true, pages: "341–352" }, card(), finding())).toEqual({
      findingId: "f1",
      label: "p. 344",
      quote: "the quote",
      pdfPage: 4,
      section: null,
    });
  });

  it("ignores unverified metadata", () => {
    expect(findingLocation({ metadataVerified: false, pages: "341–352" }, card(), finding())?.label).toBe("PDF p. 4");
  });

  it("falls through when range length differs from page count", () => {
    expect(findingLocation({ metadataVerified: true, pages: "341–350" }, card(), finding())?.label).toBe("PDF p. 4");
    expect(findingLocation({ metadataVerified: true, pages: "341–352" }, card({}, null), finding())?.label).toBe("PDF p. 4");
  });

  it("falls through on malformed ranges", () => {
    for (const pages of ["352–341", "12", "e123", "1–5–12", null]) {
      expect(findingLocation({ metadataVerified: true, pages }, card({}, 12), finding())?.label).toBe("PDF p. 4");
    }
  });

  it("never exceeds the range", () => {
    expect(findingLocation({ metadataVerified: true, pages: "341–352" }, card(), finding({ pdfPage: 13 }))?.label).toBe("PDF p. 13");
  });

  it("prefers the verified metadata range over a text-verified printed page", () => {
    expect(findingLocation({ metadataVerified: true, pages: "341–352" }, card({ f1: "999" }), finding())?.label).toBe("p. 344");
  });

  it("uses printedPages when metadata does not apply", () => {
    expect(findingLocation({ metadataVerified: false, pages: null }, card({ f1: "345" }), finding())?.label).toBe("p. 345");
  });

  it("uses section for text-only findings", () => {
    const loc = findingLocation(
      { metadataVerified: false, pages: null },
      card(),
      finding({ pdfPage: null, section: "2.1 Results" }),
    );
    expect(loc?.label).toBe("§ 2.1 Results");
  });

  it("returns null without an id", () => {
    expect(findingLocation({ metadataVerified: false, pages: null }, card(), finding({ id: "" }))).toBeNull();
  });

  it("returns null when located before the first marker", () => {
    expect(
      findingLocation({ metadataVerified: false, pages: null }, card(), finding({ pdfPage: null, section: null })),
    ).toBeNull();
  });
});

describe("findingHref", () => {
  it("keeps the chat and targets the source reader", () => {
    const href = findingHref("p1", "chat1", "s1", "f1");
    expect(href).toContain("chat=chat1");
    expect(href).toContain("source=s1");
    expect(href).toContain("finding=f1");
    expect(href.endsWith("#source-reader")).toBe(true);
  });
});
