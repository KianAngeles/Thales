import { describe, expect, it } from "vitest";
import {
  formatBibtex,
  type BibtexSource,
} from "@/src/features/research/domain/bibtex";

const article: BibtexSource = {
  id: "article123",
  title: "Study habits and AI",
  authors: [
    { family: "Santos", given: "Maria" },
    { family: "de la Cruz", given: "José" },
  ],
  publication: "Journal of Learning",
  publisher: "University Press",
  year: 2024,
  volume: "10",
  issue: "3",
  pages: "pp. 10 - 18",
  doi: "https://doi.org/10.1234/Study",
};

function entryKeys(output: string): string[] {
  return [...output.matchAll(/^@\w+\{([a-z0-9-]+),$/gm)].map((match) => match[1]);
}

describe("formatBibtex", () => {
  it("exports stored journal fields as a standard article entry", () => {
    expect(formatBibtex([article])).toBe([
      "@article{thales-article123,",
      "  author = {Santos, Maria and de la Cruz, José},",
      "  title = {{Study habits and AI}},",
      "  journal = {Journal of Learning},",
      "  publisher = {University Press},",
      "  year = {2024},",
      "  volume = {10},",
      "  number = {3},",
      "  pages = {10--18},",
      "  doi = {10.1234/Study}",
      "}",
      "",
    ].join("\n"));
  });

  it("exports a multivolume book, a preprint, and a website in the supplied order", () => {
    expect(formatBibtex([
      { id: "book1", title: "Research Methods", publisher: "Study Press", volume: "2" },
      { id: "preprint1", title: "Working Paper", publication: "arXiv", year: 2025,
        doi: "10.48550/arXiv.2501.22222" },
      { id: "website1", title: "Library Resources", url: "https://example.org/library" },
    ])).toBe([
      "@book{thales-book1,",
      "  title = {{Research Methods}},",
      "  publisher = {Study Press},",
      "  volume = {2}",
      "}",
      "",
      "@misc{thales-preprint1,",
      "  title = {{Working Paper}},",
      "  howpublished = {arXiv},",
      "  year = {2025},",
      "  doi = {10.48550/arXiv.2501.22222}",
      "}",
      "",
      "@misc{thales-website1,",
      "  title = {{Library Resources}},",
      "  url = {https://example.org/library}",
      "}",
      "",
    ].join("\n"));
  });

  it("escapes literal TeX characters and protects braces and title capitalization", () => {
    const output = formatBibtex([{
      id: "literal",
      title: "NASA & 50% #1_$^~<>| \\demo }",
      publisher: "{Draft press",
    }]);
    expect(output).toContain(
      "  title = {{NASA \\& 50\\% \\#1\\_\\$\\textasciicircum{}\\textasciitilde{}\\textless{}\\textgreater{}\\textbar{} \\textbackslash{}demo \\textbraceright{}}},",
    );
    expect(output).toContain("  publisher = {\\textbraceleft{}Draft press}");
    expect(output.match(/\{/g)?.length).toBe(output.match(/\}/g)?.length);
  });

  it("keeps literal name separators inside one author", () => {
    const output = formatBibtex([{
      id: "names",
      title: "Collected Work",
      authors: [
        { family: "Research and Development" },
        { family: "Pérez, Jr.", given: "Jean-Paul" },
        { family: "Ng", given: "A and B" },
        { family: "others" },
      ],
    }]);
    expect(output).toContain(
      "  author = {{Research and Development} and {Pérez, Jr.}, Jean-Paul and Ng, {A and B} and {others}},",
    );
  });

  it("preserves valid locator syntax and encodes raw BibTeX delimiters", () => {
    const output = formatBibtex([{
      ...article,
      doi: "doi:10.1234/item_{2}",
      url: "https://example.org/?q={A}%20B&lang=en#part",
    }]);
    expect(output).toContain("  doi = {10.1234/item_%7B2%7D},");
    expect(output).toContain("  url = {https://example.org/?q=%7BA%7D%20B&lang=en#part}");
  });

  it("omits unusable metadata without inventing an author, year, or source", () => {
    expect(formatBibtex([{
      id: "sparse",
      title: "  A draft title \n",
      authors: [{ given: "No family name" }],
      year: 0,
      doi: "unknown",
      url: "javascript:example",
    }])).toBe("@misc{thales-sparse,\n  title = {{A draft title}}\n}\n");
  });

  it("keeps keys unique and stable across reordering, metadata edits, and duplicates", () => {
    const upper = { ...article, id: "A" };
    const lower = { ...article, id: "a" };
    const legacy = { ...article, id: "x-0041" };
    const unusual = { ...article, id: "}:,🔬" };
    const formatted = formatBibtex([upper, lower, legacy, unusual, upper]);
    const keys = entryKeys(formatted);
    expect(keys).toEqual([
      "thales-x-0041",
      "thales-a",
      "thales-x-0078002d0030003000340031",
      "thales-x-007d003a002cd83ddd2c",
    ]);
    expect(new Set(keys).size).toBe(4);
    expect(entryKeys(formatBibtex([
      { ...unusual, title: "New title" }, legacy, lower, { ...upper, year: 2026 },
    ]))).toEqual([...keys].reverse());
  });

  it("produces an empty bibliography for an empty list", () => {
    expect(formatBibtex([])).toBe("");
  });
});
