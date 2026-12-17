import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/src/lib/config/env", () => ({ env: { scholarContactEmail: "contact@example.test" } }));
vi.mock("@/src/lib/logger", () => ({ createLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() }) }));

const {
  europePmcTextFromJats,
  mayStoreEuropePmcText,
  pmcidFrom,
  checkEuropePmcOpenAccess,
  fetchEuropePmcText,
  EUROPE_PMC_MIN_BODY_CHARS,
} = await import("@/src/features/research/server/scholar/europe-pmc");

const para = (words: number) => Array.from({ length: words }, (_, i) => `word${i}`).join(" ");

function jats(body: string, extra = "") {
  return `<?xml version="1.0" encoding="UTF-8"?><article xmlns:xlink="http://www.w3.org/1999/xlink" xmlns:mml="http://www.w3.org/1998/Math/MathML"><front><article-meta>
<title-group><article-title>Sleep and <italic>memory</italic></article-title></title-group>
<permissions><license><license-p>CC BY</license-p></license></permissions>
<abstract><title>Abstract</title><p>Sleep helps   memory.</p></abstract></article-meta></front>
<body>${body}</body><back><ack><p>Thanks to funders.</p></ack><ref-list><title>References</title><ref><mixed-citation>Smith J. A cited paper. 2001.</mixed-citation></ref></ref-list></back>${extra}</article>`;
}

const longBody = `<sec id="s1"><title>Introduction</title><p>${para(200)} (Smith, <xref ref-type="bibr">2001</xref>).</p>
<sec id="s1a"><title>Background</title><p>Nested <bold>text</bold> here.</p></sec></sec>
<sec id="s2"><label>2.</label><title>Methods</title><p>${para(200)}</p>
<fig id="F1"><label>Figure 1</label><caption><p>A <bold>schematic</bold> of the model.</p></caption><graphic xlink:href="x.jpg"/></fig>
<table-wrap id="T1"><label>Table 1</label><caption><p>Participants.</p></caption><table><tr><th>Group</th><th>n</th></tr><tr><td>Young</td><td>20</td></tr></table></table-wrap>
<p>Inline <inline-formula><mml:math><mml:mi>x</mml:mi></mml:math></inline-formula> formula.</p></sec>`;

describe("PMCIDs", () => {
  it("reads a PMCID from OpenAlex ids, PMC article links and PMC OAI ids", () => {
    expect(pmcidFrom("https://www.ncbi.nlm.nih.gov/pmc/articles/3270392")).toBe("PMC3270392");
    expect(pmcidFrom("https://pmc.ncbi.nlm.nih.gov/articles/PMC129381/")).toBe("PMC129381");
    expect(pmcidFrom("https://europepmc.org/articles/pmc129381")).toBe("PMC129381");
    expect(pmcidFrom("oai:pubmedcentral.nih.gov:2680680")).toBe("PMC2680680");
    expect(pmcidFrom("PMC3783537")).toBe("PMC3783537");
    expect(pmcidFrom("https://pubmed.ncbi.nlm.nih.gov/22347209")).toBeNull();
    expect(pmcidFrom("https://example.org/pmc/articles/PMC1")).toBeNull();
    expect(pmcidFrom(null)).toBeNull();
  });
});

describe("the licence rule", () => {
  it("stores CC0, public-domain and CC BY text only", () => {
    for (const license of ["cc by", "CC BY", "cc by 4.0", "cc0", "public domain", "pd"]) {
      expect(mayStoreEuropePmcText(license), license).toBe(true);
    }
    for (const license of ["cc by-nc", "cc by-nc-nd", "CC BY-SA", "cc by-nd", null, "", "other", "author manuscript", "elsevier user license"]) {
      expect(mayStoreEuropePmcText(license), String(license)).toBe(false);
    }
  });
});

describe("turning JATS into readable text", () => {
  it("keeps title, abstract and numbered sections, with captions, and drops the back matter", () => {
    const text = europePmcTextFromJats(jats(longBody))!;
    expect(text.startsWith("# Sleep and memory\n\n## Abstract\n\nSleep helps memory.")).toBe(true);
    expect(text).toContain("## §1 Introduction");
    expect(text).toContain("### §1.1 Background\n\nNested text here.");
    expect(text).toContain("## §2 Methods");
    expect(text).toContain("(Smith, 2001).");
    expect(text).toContain("[Figure 1: A schematic of the model.]");
    expect(text).toContain("Inline [formula] formula.");
    expect(text).not.toMatch(/References|Smith J\. A cited paper|Thanks to funders|x\.jpg/);
  });

  it("drops a reference list wrapped in a body section, without leaving its heading or using its number", () => {
    const text = europePmcTextFromJats(jats(longBody + '<sec id="r" sec-type="ref-list"><title>References</title><ref-list><ref><mixed-citation>Jones 1999.</mixed-citation></ref></ref-list></sec>'))!;
    expect(text).not.toMatch(/References|Jones 1999|§3/);
  });

  it("accepts an external DOCTYPE without an internal subset, as PMC's own JATS files carry", () => {
    const xml = jats(longBody).replace('<?xml version="1.0" encoding="UTF-8"?>',
      '<?xml version="1.0" encoding="UTF-8"?><!DOCTYPE article PUBLIC "-//NLM//DTD JATS (Z39.96) Journal Archiving and Interchange DTD v1.2 20190208//EN" "JATS-archivearticle1.dtd">');
    expect(europePmcTextFromJats(xml)).toContain("## §1 Introduction");
  });

  it("escapes markdown in the paper's own text so it can't become links, images or emphasis", () => {
    const text = europePmcTextFromJats(jats(longBody + "<sec><title>Odd [x](/settings)</title><p>See ![a](/api/x) and p_1 * 2, `code` \\ end.</p></sec>"))!;
    expect(text).toContain("Odd \\[x\\](/settings)");
    expect(text).toContain("See !\\[a\\](/api/x) and p\\_1 \\* 2, \\`code\\` \\\\ end.");
  });

  it("keeps a paragraph's text after a figure nested inside it", () => {
    const text = europePmcTextFromJats(jats(longBody + "<sec><title>Nested</title><p>Before the figure <fig><label>Figure 2</label><caption><p>Cap.</p></caption></fig> after the figure.</p></sec>"))!;
    expect(text).toContain("Before the figure");
    expect(text).toContain("[Figure 2: Cap.]");
    expect(text).toContain("after the figure.");
  });

  it("writes tables as markdown tables, escaping pipes in cells", () => {
    const text = europePmcTextFromJats(jats(longBody))!;
    expect(text).toContain("[Table 1: Participants.]\n\n| Group | n |\n| --- | --- |\n| Young | 20 |");
    const piped = europePmcTextFromJats(jats(longBody + "<sec><title>T</title><table-wrap><table><tr><td>a|b</td></tr></table></table-wrap></sec>"))!;
    expect(piped).toContain("| a\\|b |");
  });

  it("leaves out sub-articles such as peer review reports", () => {
    const text = europePmcTextFromJats(jats(longBody, '<sub-article><front-stub><title-group><article-title>Decision letter</article-title></title-group></front-stub><body><sec><title>Review</title><p>Reviewer text.</p></sec></body></sub-article>'))!;
    expect(text).not.toMatch(/Decision letter|Reviewer text|§3/);
  });

  it("refuses a document with a DOCTYPE, and returns null for an article with too little body text", () => {
    expect(europePmcTextFromJats('<?xml version="1.0"?><!DOCTYPE article [<!ENTITY x "y">]><article><body><p>&x;</p></body></article>')).toBeNull();
    expect(europePmcTextFromJats("<article><body><p>not closed")).toBeNull();
    expect(europePmcTextFromJats(jats("<sec><title>Short</title><p>Only a little.</p></sec>"))).toBeNull();
    expect(EUROPE_PMC_MIN_BODY_CHARS).toBeGreaterThanOrEqual(1_000);
  });
});

describe("Europe PMC requests", () => {
  const fetchMock = vi.fn();
  const search = (result: object | null) => new Response(JSON.stringify({ resultList: { result: result ? [result] : [] } }), {
    status: 200, headers: { "content-type": "application/json" },
  });
  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
  });
  afterEach(() => vi.unstubAllGlobals());

  it("checks the open access subset and licence through the search API", async () => {
    fetchMock.mockResolvedValueOnce(search({ pmcid: "PMC3270392", isOpenAccess: "Y", inEPMC: "Y", license: "cc by" }));
    await expect(checkEuropePmcOpenAccess("PMC3270392")).resolves.toEqual({ pmcid: "PMC3270392", license: "cc by" });
    const [url, init] = fetchMock.mock.calls[0];
    const parsed = new URL(String(url));
    expect(parsed.origin + parsed.pathname).toBe("https://www.ebi.ac.uk/europepmc/webservices/rest/search");
    expect(parsed.searchParams.get("query")).toBe("PMCID:PMC3270392");
    expect(parsed.searchParams.get("resultType")).toBe("core");
    expect(parsed.searchParams.get("format")).toBe("json");
    expect(parsed.searchParams.get("email")).toBeNull();
    expect(init.redirect).toBe("error");
  });

  it("answers null for an article outside the open access subset, without a licence, or when search fails", async () => {
    fetchMock.mockResolvedValueOnce(search({ pmcid: "PMC129381", isOpenAccess: "N", inEPMC: "Y" }));
    await expect(checkEuropePmcOpenAccess("PMC129381")).resolves.toBeNull();
    fetchMock.mockResolvedValueOnce(search({ pmcid: "PMC1", isOpenAccess: "Y", license: "" }));
    await expect(checkEuropePmcOpenAccess("PMC1")).resolves.toBeNull();
    fetchMock.mockResolvedValueOnce(search({ pmcid: "PMC2", isOpenAccess: "Y", license: "other" }));
    await expect(checkEuropePmcOpenAccess("PMC2")).resolves.toBeNull();
    fetchMock.mockResolvedValueOnce(search({ pmcid: "PMC9", isOpenAccess: "Y", license: "cc by" }));
    await expect(checkEuropePmcOpenAccess("PMC3")).resolves.toBeNull();
    fetchMock.mockResolvedValueOnce(search({ pmcid: "PMC6", isOpenAccess: "Y", license: "cc by-nc" }));
    await expect(checkEuropePmcOpenAccess("PMC6")).resolves.toBeNull();
    fetchMock.mockResolvedValueOnce(search({ pmcid: "PMC6", isOpenAccess: "Y", license: "cc by-nc" }));
    await expect(checkEuropePmcOpenAccess("PMC6")).resolves.toBeNull();
    fetchMock.mockResolvedValueOnce(search(null));
    await expect(checkEuropePmcOpenAccess("PMC4")).resolves.toBeNull();
    fetchMock.mockResolvedValueOnce(new Response("busy", { status: 503 }));
    await expect(checkEuropePmcOpenAccess("PMC5")).resolves.toBeNull();
    fetchMock.mockRejectedValueOnce(new Error("offline"));
    await expect(checkEuropePmcOpenAccess("PMC6")).resolves.toBeNull();
  });

  it("fetches the full text XML from the REST API and converts it", async () => {
    const licensed = jats(longBody).replace("<license-p>CC BY</license-p>",
      '<license-p>This is an open-access article under <ext-link xlink:href="http://creativecommons.org/licenses/by-nc/3.0/">CC BY-NC</ext-link>.</license-p>');
    fetchMock.mockResolvedValueOnce(new Response(licensed, { status: 200, headers: { "content-type": "application/xml" } }));
    const fetched = await fetchEuropePmcText("PMC3270392");
    expect(fetched?.text).toContain("## §1 Introduction");
    expect(fetched?.licenseUrl).toBe("https://creativecommons.org/licenses/by-nc/3.0/");
    fetchMock.mockResolvedValueOnce(new Response(jats(longBody), { status: 200, headers: { "content-type": "application/xml" } }));
    expect((await fetchEuropePmcText("PMC3270392"))?.licenseUrl).toBeNull();
    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toBe("https://www.ebi.ac.uk/europepmc/webservices/rest/PMC3270392/fullTextXML");
    expect(init.redirect).toBe("error");
  });

  it("answers null for an error status, a non-XML reply, an oversized reply, or a bad id", async () => {
    fetchMock.mockResolvedValueOnce(new Response("{}", { status: 500, headers: { "content-type": "application/json" } }));
    await expect(fetchEuropePmcText("PMC1")).resolves.toBeNull();
    fetchMock.mockResolvedValueOnce(new Response("<html></html>", { status: 200, headers: { "content-type": "text/html" } }));
    await expect(fetchEuropePmcText("PMC1")).resolves.toBeNull();
    fetchMock.mockResolvedValueOnce(new Response("x".repeat(6 * 1024 * 1024), { status: 200, headers: { "content-type": "application/xml" } }));
    await expect(fetchEuropePmcText("PMC1")).resolves.toBeNull();
    await expect(fetchEuropePmcText("../search")).resolves.toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });
});
