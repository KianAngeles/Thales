import { describe, expect, it } from "vitest";
import { CitationStyle } from "@prisma/client";

import {
  CITATION_STYLE_OPTIONS,
  PREFERENCE_DEFAULTS,
  normalizeResearchCitationStyle,
} from "@/src/features/settings/domain/defaults";

describe("citation style options", () => {
  it("offers exactly the styles the schema defines", () => {
    // defaults.ts is deliberately Prisma-free so the client controls can
    // import it, which means nothing stops the option list drifting from the
    // enum. This is the test that would catch it.
    expect(CITATION_STYLE_OPTIONS.map((option) => option.value).sort()).toEqual(
      Object.values(CitationStyle).sort(),
    );
  });

  it("labels every option", () => {
    for (const option of CITATION_STYLE_OPTIONS) {
      expect(option.label.length).toBeGreaterThan(0);
    }
  });

  it("defaults to APA 7", () => {
    expect(PREFERENCE_DEFAULTS.researchCitationStyle).toBe(CitationStyle.APA7);
  });
});

describe("normalizeResearchCitationStyle", () => {
  it("keeps a stored style the list still offers", () => {
    expect(normalizeResearchCitationStyle("IEEE")).toBe(CitationStyle.IEEE);
  });

  it("falls back for a style retired since it was written", () => {
    expect(normalizeResearchCitationStyle("HARVARD")).toBe(CitationStyle.APA7);
  });

  it("falls back for a value that is not a string at all", () => {
    expect(normalizeResearchCitationStyle(null)).toBe(CitationStyle.APA7);
    expect(normalizeResearchCitationStyle(undefined)).toBe(CitationStyle.APA7);
    expect(normalizeResearchCitationStyle(7)).toBe(CitationStyle.APA7);
  });

  it("does not accept a lower-case spelling", () => {
    // The column stores enum member names. Accepting "apa7" would put a value
    // in the project row that CitationStyle cannot represent.
    expect(normalizeResearchCitationStyle("apa7")).toBe(CitationStyle.APA7);
  });
});
