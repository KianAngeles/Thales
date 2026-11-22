import type { CitationStyle } from "@prisma/client";
import { describe, expect, it } from "vitest";
import {
  formatReference,
  type ReferenceSource,
} from "@/src/features/research/domain/citation-format";

const styles = ["APA7", "MLA9", "IEEE", "CHICAGO"] as const satisfies CitationStyle[];
const first = { family: "Garcia", given: "Ana Marie" };
const second = { family: "de la Cruz", given: "Jae-Hyun S." };
const third = { family: "Ng", given: "Li" };
const article: ReferenceSource = {
  authors: [first, second],
  title: "Research habits",
  year: 2024,
  publication: "Journal of Study Methods",
  volume: "12",
  issue: "3",
  pages: "17-29",
  doi: "10.1234/Study.2024",
  metadataVerified: true,
};

describe("formatReference", () => {
  it.each([
    ["APA7", "Garcia, A. M., & de la Cruz, J.-H. S. (2024). Research habits. Journal of Study Methods, 12(3), 17–29. https://doi.org/10.1234/Study.2024"],
    ["MLA9", "Garcia, Ana Marie, and Jae-Hyun S. de la Cruz. “Research habits.” Journal of Study Methods, vol. 12, no. 3, 2024, pp. 17–29, https://doi.org/10.1234/Study.2024."],
    ["IEEE", "[4] A. M. Garcia and J.-H. S. de la Cruz, “Research habits,” Journal of Study Methods, vol. 12, no. 3, pp. 17–29, 2024, doi: 10.1234/Study.2024."],
    ["CHICAGO", "Garcia, Ana Marie, and Jae-Hyun S. de la Cruz. 2024. “Research habits.” Journal of Study Methods 12, no. 3: 17–29. https://doi.org/10.1234/Study.2024."],
  ] as const)("formats a two-author article in %s", (style, expected) => {
    const reference = formatReference(style, article, { number: 4 });
    expect(reference.text).toBe(expected);
    expect(reference.metadataVerified).toBe(true);
    expect(reference.missingFields).toEqual([]);
  });

  it.each([
    ["APA7", "Garcia, A. M. (2024). Research habits. Study Press."],
    ["MLA9", "Garcia, Ana Marie. Research habits. Study Press, 2024."],
    ["IEEE", "A. M. Garcia, Research habits. Study Press, 2024."],
    ["CHICAGO", "Garcia, Ana Marie. 2024. Research habits. Study Press."],
  ] as const)("formats a one-author book in %s", (style, expected) => {
    const reference = formatReference(style, {
      title: article.title, authors: [first], publisher: "Study Press", year: 2024,
    });
    expect(reference.text).toBe(expected);
    expect(reference.parts).toContainEqual({ kind: "italic", text: article.title });
  });

  it.each([
    ["APA7", "Garcia, A. M. (2024). Research habits. arXiv. https://doi.org/10.48550/arXiv.2401.01234"],
    ["MLA9", "Garcia, Ana Marie. “Research habits.” arXiv, 2024, https://doi.org/10.48550/arXiv.2401.01234."],
    ["IEEE", "A. M. Garcia, “Research habits,” 2024, arXiv:2401.01234, doi: 10.48550/arXiv.2401.01234."],
    ["CHICAGO", "Garcia, Ana Marie. 2024. Research habits. Preprint, arXiv. https://doi.org/10.48550/arXiv.2401.01234."],
  ] as const)("uses stored arXiv metadata for a preprint in %s", (style, expected) => {
    expect(formatReference(style, {
      title: article.title, authors: [first], year: 2024,
      publication: "arXiv", doi: "https://doi.org/10.48550/arXiv.2401.01234",
    }).text).toBe(expected);
  });

  it.each([
    ["APA7", "Garcia, A. M. (2024). Where do we study? Campus Library. https://example.org/study"],
    ["MLA9", "Garcia, Ana Marie. “Where do we study?” Campus Library, 2024, https://example.org/study."],
    ["IEEE", "A. M. Garcia. “Where do we study?” Campus Library. 2024. [Online]. Available: https://example.org/study"],
    ["CHICAGO", "Garcia, Ana Marie. 2024. “Where do we study?” Campus Library. https://example.org/study."],
  ] as const)("formats a webpage with a supplied source type in %s", (style, expected) => {
    expect(formatReference(style, {
      title: "Where do we study?", year: 2024, authors: [first],
      publication: "Campus Library", url: "https://example.org/study",
    }, { kind: "webpage" }).text).toBe(expected);
  });

  it.each([
    ["APA7", "Where do we study? (n.d.). https://example.org/study"],
    ["MLA9", "“Where do we study?” https://example.org/study."],
    ["IEEE", "“Where do we study?” [Online]. Available: https://example.org/study"],
    ["CHICAGO", "“Where do we study?” n.d. https://example.org/study."],
  ] as const)("handles missing authors, year, and DOI in %s", (style, expected) => {
    expect(formatReference(style, {
      title: "Where do we study?",
      authors: [null, "invalid", { given: "A" }],
      url: "https://example.org/study",
    })).toMatchObject({
      text: expected,
      missingFields: ["authors", "year"],
      metadataVerified: false,
    });
  });

  it.each([
    ["APA7", "Garcia, A. M., de la Cruz, J.-H. S., & Ng, L."],
    ["MLA9", "Garcia, Ana Marie, et al."],
    ["IEEE", "A. M. Garcia, J.-H. S. de la Cruz, and L. Ng,"],
    ["CHICAGO", "Garcia, Ana Marie, Jae-Hyun S. de la Cruz, and Li Ng."],
  ] as const)("handles the three-author rule for %s", (style, prefix) => {
    expect(formatReference(style, { ...article, authors: [first, second, third] })
      .text.startsWith(prefix)).toBe(true);
  });

  const manyAuthors = Array.from({ length: 30 }, (_, index) => ({
    family: "Author" + String(index + 1).padStart(2, "0"),
    given: "Ada",
  }));

  it.each(styles)("respects all relevant author-count boundaries for %s", (style) => {
    const counts = [6, 7, 19, 20, 21, 30];
    for (const count of counts) {
      const names = formatReference(style, { ...article, authors: manyAuthors.slice(0, count) })
        .text.match(/Author\d\d/g);
      const end = style === "MLA9" || (style === "IEEE" && count > 6) ? 1
        : style === "CHICAGO" && count > 6 ? 3
          : style === "APA7" && count > 20 ? 19
            : count;
      const expected = manyAuthors.slice(0, end).map(({ family }) => family);
      if (style === "APA7" && count > 20) expected.push(manyAuthors[count - 1].family);
      expect(names, style + " with " + count + " authors").toEqual(expected);
    }
  });

  it("uses APA's ellipsis and no ampersand for 21 authors", () => {
    const text = formatReference("APA7", { ...article, authors: manyAuthors.slice(0, 21) }).text;
    expect(text).toContain("Author19, A., . . . Author21, A. (2024).");
    expect(text).not.toContain("&");
  });

  it("preserves family-only and accented, compact, or hyphenated initials", () => {
    const authors = [
      { family: "Research Team" },
      { family: "Dupont", given: "Élodie-Marie J.R." },
    ];
    expect(formatReference("APA7", { ...article, authors }).text)
      .toMatch(/^Research Team, & Dupont, É\.-M\. J\. R\. \(2024\)/u);
  });

  it("keeps presentation parts distinct from punctuation and link destinations", () => {
    const reference = formatReference("APA7", article);
    expect(reference.parts.filter((part) => part.kind === "italic")).toEqual([
      { kind: "italic", text: "Journal of Study Methods" },
      { kind: "italic", text: "12" },
    ]);
    expect(reference.parts.at(-1)).toEqual({
      kind: "link",
      text: "https://doi.org/10.1234/Study.2024",
      href: "https://doi.org/10.1234/Study.2024",
    });
    expect(reference.parts.map((part) => part.text).join("")).toBe(reference.text);
  });

  it("prefers a valid DOI and keeps independent URLs in IEEE only", () => {
    const source = { ...article, doi: " doi:10.1234/item?part#2 ", url: "https://example.org/paper" };
    const href = "https://doi.org/10.1234/item%3Fpart%232";
    expect(formatReference("APA7", source).text).toMatch(/https:\/\/doi\.org\/10\.1234\/item%3Fpart%232$/);
    expect(formatReference("IEEE", source).parts.filter((part) => part.kind === "link"))
      .toEqual([
        { kind: "link", text: "10.1234/item?part#2", href },
        { kind: "link", text: source.url, href: source.url },
      ]);
  });

  it("recognizes a DOI entered as a resolver URL without printing two links", () => {
    const source = { ...article, doi: null, url: "https://dx.doi.org/10.1234/Study.2024" };
    expect(formatReference("IEEE", source).text).toMatch(/doi: 10\.1234\/Study\.2024\.$/);
    expect(formatReference("APA7", source).text).toMatch(/https:\/\/doi\.org\/10\.1234\/Study\.2024$/);
  });

  it("keeps journal metadata when the location separately points to arXiv", () => {
    const source = { ...article, url: "https://arxiv.org/abs/2401.01234" };
    expect(formatReference("IEEE", source).text)
      .toContain("Journal of Study Methods, vol. 12, no. 3, pp. 17–29, 2024");
  });

  it("reports a missing journal name even when the source has a DOI", () => {
    const source = { ...article, publication: null };
    expect(formatReference("APA7", source)).toMatchObject({
      text: "Garcia, A. M., & de la Cruz, J.-H. S. (2024). Research habits. 12(3), 17–29. https://doi.org/10.1234/Study.2024",
      missingFields: ["source"],
    });
  });

  it("omits unusable links and surfaces gaps even for verified records", () => {
    expect(formatReference("MLA9", {
      title: " ", year: Number.NaN, authors: "legacy", metadataVerified: true,
      doi: "not a DOI", url: "javascript:alert(1)",
    })).toEqual({
      text: "[no title].",
      parts: [{ kind: "italic", text: "[no title]" }, { kind: "text", text: "." }],
      missingFields: ["authors", "year", "title", "source"],
      metadataVerified: true,
    });
  });

  it.each(styles)("preserves stored title capitalization in %s", (style) => {
    const reference = formatReference(style, { title: "NASA and iPhone: eLearning in Manila" });
    expect(reference.text).toContain("NASA and iPhone: eLearning in Manila");
  });
});
