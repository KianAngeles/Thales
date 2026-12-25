import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { AI_USE_SCOPE, buildAiUseAppendix } from "@/src/features/research/domain/ai-use-appendix";
import { buildProjectReferences } from "@/src/features/research/server/references";
import { prepareProjectReview, buildReviewPrompt, runProjectReview, validateReviewResponse } from "@/src/features/research/server/readiness";
import { withGeminiLimit } from "@/src/features/usage/server/gemini-limit";
import { GET } from "@/app/api/research/[projectId]/export/route";

const mocks = vi.hoisted(() => ({
  requireApiUser: vi.fn(),
  limit: vi.fn(),
  project: vi.fn(),
  sources: vi.fn(),
  drafts: vi.fn(),
  generateJson: vi.fn(),
}));
vi.mock("@/src/lib/db/client", () => ({ prisma: {} }));
vi.mock("@/src/lib/ai/providers/index", () => ({
  completeStructured: vi.fn(), getGroqProvider: () => null, getOpenRouterProvider: () => null,
}));
vi.mock("@/src/lib/ai/gemini/client", () => ({
  isGeminiConfigured: () => true, geminiResearchModel: "gemini-test",
}));
vi.mock("@/src/lib/ai/gemini/research", () => ({ generateGeminiResearchJson: mocks.generateJson }));
vi.mock("@/src/features/study-partner/server/chain", () => ({ isAnyChatProviderConfigured: () => true }));
vi.mock("@/src/server/guards/require-api-user", () => ({ requireApiUser: mocks.requireApiUser }));
vi.mock("@/src/server/guards/rate-limit", () => ({
  checkRateLimit: mocks.limit,
  rateLimits: { export: "exports" },
  retryAfterSeconds: () => 60,
}));
vi.mock("@/src/features/research/server/projects", () => ({ readOwnedProject: mocks.project }));
vi.mock("@/src/features/research/server/section-draft", () => ({ listDraftSections: mocks.drafts }));
vi.mock("@/src/features/research/server/sources", () => ({ listSources: mocks.sources }));

const project = {
  id: "paper",
  title: "Study habits",
  citationStyle: "IEEE" as const,
  researchQuestion: "Do reminders improve recall?",
  field: null,
  subQuestions: [],
};
const sourceA = {
  id: "alpha",
  title: "Retrieval Practice",
  authors: [{ given: "Tara", family: "Alvarez" }],
  year: 2022,
  publication: "Journal of Learning",
  volume: "8",
  issue: "2",
  pages: "31–42",
  metadataVerified: true,
  state: "READ" as const,
};
const sourceB = {
  id: "beta",
  title: "Reminder Schedules",
  authors: [{ given: "Tara", family: "Zhou" }],
  url: "https://example.org/reminder-schedules",
  metadataVerified: false,
  state: "READ" as const,
};
const draft = {
  parentId: "chapter-1",
  slot: "custom", format: null, formatOptions: null, aiContentFormat: null, aiDiagram: null, aiProvider: null, aiWasBackup: null,
  id: "section-123",
  title: "Methods",
  order: 0,
  wordTarget: 150,
  studentContent: "We sent reminders to volunteers [@beta].",
  aiContent: "Private AI buffer",
  aiContentMode: "STRUCTURE" as const,
  aiStrongestMode: "DRAFT" as const,
  aiFirstUsedAt: new Date("2026-11-21T20:00:00Z"),
};
// The chapter `draft` belongs to. A chapter holds no writing of its own.
const chapter = {
  ...draft, id: "chapter-1", parentId: null, title: "Chapter One", order: -1, wordTarget: null,
  studentContent: "", aiContent: "", aiContentMode: null, aiStrongestMode: null, aiFirstUsedAt: null,
};
const questions = Array.from({ length: 10 }, (_, index) => ({
  group: "methods", sectionNumber: 1, question: "How did you control factor " + (index + 1) + "?",
}));

beforeEach(() => {
  vi.clearAllMocks();
  mocks.requireApiUser.mockResolvedValue({
    ok: true, appUser: { id: "owner", timeZone: "Asia/Manila" },
    finalizeResponse: (response: Response) => response,
  });
  mocks.limit.mockResolvedValue({ ok: true });
  mocks.project.mockResolvedValue(project);
  mocks.sources.mockResolvedValue([]);
  mocks.drafts.mockResolvedValue([]);
});

function download(query = "") {
  return GET(new NextRequest("http://localhost/api/research/paper/export" + query), {
    params: Promise.resolve({ projectId: "paper" }),
  });
}

describe("project review", () => {
  it("reports the strongest historical mode, uses the local date, and omits coaching", () => {
    const coach = { ...draft, id: "coaching", title: "Discussion", aiStrongestMode: null, aiFirstUsedAt: null };
    const appendix = buildAiUseAppendix([draft, coach], "Asia/Manila");
    expect(appendix.entries).toEqual([{
      sectionId: draft.id, title: "Methods", description: "AI drafted prose", firstUsedOn: "2026-11-22",
    }]);
    expect(AI_USE_SCOPE).toBe("This appendix covers only text the AI wrote into the paper; coaching — questions and prompts that produced no text — is not recorded.");
    expect(appendix.text.endsWith(AI_USE_SCOPE)).toBe(true);
    expect(buildAiUseAppendix([coach]).text.endsWith(AI_USE_SCOPE)).toBe(true);
  });

  it("orders IEEE entries by first citation and keeps missing metadata visible", () => {
    const references = buildProjectReferences("IEEE", [sourceA, sourceB], [{ studentContent: "First [@beta], then [@alpha]." }]);
    expect(references.entries.map(({ id, citation }) => [id, citation])).toEqual([["beta", "[1]"], ["alpha", "[2]"]]);
    expect(references.entries[0].issues).toEqual(["Unconfirmed metadata", "No year"]);
    expect(references.entries[1].issues).toEqual([]);
    expect(buildProjectReferences("APA7", [sourceB, sourceA], [{ studentContent: "[@beta] [@alpha]" }]).entries.map(({ id }) => id))
      .toEqual(["alpha", "beta"]);
  });

  it("lists a source the draft never cites as not cited, not as a reference", () => {
    // `draft` cites only beta.
    const references = buildProjectReferences("IEEE", [sourceA, sourceB], [draft]);
    expect(references.entries.map(({ id, citation }) => [id, citation])).toEqual([["beta", "[1]"]]);
    expect(references.uncited.map(({ id }) => id)).toEqual(["alpha"]);
  });

  it("gets the findings and defense questions from the same provider call", async () => {
    const { input, estimate } = prepareProjectReview(project, [], [draft], [], []);
    mocks.generateJson.mockResolvedValueOnce({
      findings: [{ kind: "methodology", sectionNumber: 1, note: "The draft does not specify a control group." }],
      questions,
    });
    const result = await runProjectReview(input);
    expect(estimate?.credits).toBeGreaterThan(0);
    expect(result.value.findings[0].sectionId).toBe(draft.id);
    expect(result.value.questions).toHaveLength(10);
    expect(mocks.generateJson).toHaveBeenCalledTimes(1);
  });

  it("reviews saved student prose, targets real sections and rejects invalid citations", () => {
    const { report, input } = prepareProjectReview(project, [], [draft], [], []);
    expect(report.sections[0]).toMatchObject({ hasBrief: false, unresolvedCitations: ["@beta"] });
    const prompt = buildReviewPrompt(input);
    expect(prompt).toContain("We sent reminders to volunteers");
    expect(prompt).not.toContain(draft.id);
    expect(prompt).not.toContain(draft.aiContent);
    expect(validateReviewResponse({ findings: [], questions }, input)?.questions[0].sectionId).toBe(draft.id);
    expect(validateReviewResponse({ findings: [], questions: questions.slice(1) }, input)).toBeNull();
    expect(validateReviewResponse({ findings: [], questions: [...questions.slice(1), questions[1]] }, input)).toBeNull();
    expect(validateReviewResponse({ findings: [{ kind: "evidence", sectionNumber: 1, note: "Check [S1]." }], questions }, input)).toBeNull();
    expect(validateReviewResponse({ findings: [{ kind: "methodology", sectionNumber: 2, note: "Check sampling." }], questions }, input)).toBeNull();
  });
});

describe("project export route", () => {
  it("returns the auth response for a signed-out request", async () => {
    mocks.requireApiUser.mockResolvedValueOnce({ ok: false, response: new Response(null, { status: 307 }) });
    const response = await download();
    expect(response.status).toBe(307);
    expect(mocks.requireApiUser).toHaveBeenCalledWith(expect.any(NextRequest), {
      mode: "redirect", next: "/research/paper?panel=review",
    });
    expect(mocks.project).not.toHaveBeenCalled();
  });

  it("does not load a foreign project's data", async () => {
    mocks.project.mockResolvedValueOnce(null);
    const response = await download();
    expect(response.status).toBe(404);
    expect(mocks.project).toHaveBeenCalledWith("owner", "paper");
    expect(mocks.sources).not.toHaveBeenCalled();
    expect(mocks.drafts).not.toHaveBeenCalled();
  });

  it("uses the shared download rate limit before loading the project", async () => {
    mocks.limit.mockResolvedValueOnce({ ok: false });
    const response = await download();
    expect(response.status).toBe(429);
    expect(response.headers.get("retry-after")).toBe("60");
    expect(mocks.limit).toHaveBeenCalledWith("exports", "owner");
    expect(mocks.project).not.toHaveBeenCalled();
  });

  it("exports an empty project", async () => {
    const response = await download();
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store, private");
    expect(response.headers.get("content-disposition")).toMatch(/\.md"$/);
    expect(await response.text()).toContain("# Study habits");
  });

  it("exports a styled draft with an explicitly selected appendix", async () => {
    mocks.sources.mockResolvedValue([sourceA, sourceB]);
    mocks.drafts.mockResolvedValue([chapter, draft]);
    const response = await download("?appendix=1");
    const body = await response.text();
    expect(body).toContain("We sent reminders to volunteers \\[1\\].");
    expect(body).toContain("## References (IEEE)");
    // Only beta is cited; alpha is in the project but never cited.
    expect(body).not.toContain("T. Alvarez");
    expect(body).toContain("Unconfirmed metadata; No year");
    expect(body).toContain("Chapter One — Methods — AI drafted prose");
    expect(body.trimEnd().endsWith(AI_USE_SCOPE)).toBe(true);
    expect(body).not.toContain(draft.aiContent);
    expect(await (await download()).text()).not.toContain("AI-use appendix");

    const bibtex = await download("?format=bibtex");
    expect(bibtex.headers.get("content-disposition")).toMatch(/\.bib"$/);
    const bib = await bibtex.text();
    expect(bib).toContain("Reminder Schedules");
    expect(bib).not.toContain("Retrieval Practice");
  });

  it("preserves literal ampersands and escapes angle brackets as Markdown punctuation", async () => {
    mocks.project.mockResolvedValueOnce({ ...project, title: "Notes <b> & examples", citationStyle: "APA7" });
    mocks.sources.mockResolvedValueOnce([{
      ...sourceA,
      title: "Recall & <b> Practice",
      authors: [{ given: "Maria", family: "Ramirez" }, { given: "Sam", family: "Patel" }],
      year: 2016,
    }]);
    mocks.drafts.mockResolvedValueOnce([chapter, {
      ...draft,
      title: "Methods <b>",
      studentContent: "Recall & practice [@alpha].\n\n<b>Literal</b> and [notes] *as written*.",
    }]);
    const body = await (await download("?format=markdown")).text();

    expect(body).toContain("# Notes \\<b\\> & examples");
    expect(body).toContain("### Methods \\<b\\>");
    expect(body).toContain("Recall & practice (Ramirez & Patel, 2016).");
    expect(body).toContain("\\<b\\>Literal\\</b\\> and \\[notes\\] \\*as written\\*.");
    expect(body).toContain("Ramirez, M., & Patel, S. (2016). Recall & \\<b\\> Practice.");
    expect(body).not.toMatch(/&(?:amp|lt|gt);|<\/?b>/);
  });

  it("uses the same numbered titles for repeated headings and AI-use entries", async () => {
    const appendixChapter = (id: string, order: number) => ({ ...chapter, id, title: "Appendix", order });
    mocks.drafts.mockResolvedValueOnce([
      appendixChapter("ch-a", 0),
      { ...draft, id: "a-open", parentId: "ch-a", order: 1, title: "Chapter opening", studentContent: "First appendix." },
      { ...chapter, id: "ch-r", title: "Results", order: 2 },
      { ...draft, id: "results", parentId: "ch-r", title: "Findings", order: 3, aiStrongestMode: null, aiFirstUsedAt: null },
      appendixChapter("ch-b", 4),
      {
        ...draft, id: "b-open", parentId: "ch-b", title: "Chapter opening", order: 5,
        studentContent: "Second appendix.", aiStrongestMode: "STRUCTURE",
      },
    ]);
    const body = await (await download("?format=markdown&appendix=1")).text();

    expect(body.match(/^## .+$/gm)).toEqual([
      "## Research question", "## Appendix 1", "## Results", "## Appendix 2", "## AI-use appendix",
    ]);
    expect(body).toContain("## Appendix 1\n\nFirst appendix.");
    expect(body).toContain("## Appendix 2\n\nSecond appendix.");
    expect(body).toContain("- Appendix 1 — AI drafted prose");
    expect(body).toContain("- Appendix 2 — AI produced a structural scaffold");
    expect(body.trimEnd().endsWith(AI_USE_SCOPE)).toBe(true);
  });

  it("keeps a single Appendix title unnumbered", async () => {
    mocks.drafts.mockResolvedValueOnce([{ ...chapter, title: "Appendix" }, { ...draft, title: "Chapter opening" }]);
    const body = await (await download("?appendix=1")).text();

    expect(body.match(/^## Appendix.*$/gm)).toEqual(["## Appendix"]);
    expect(body).toContain("- Appendix — AI drafted prose");
  });

  it("exports chapters as ## and parts as ###, with the opening's text straight under the chapter", async () => {
    const part = (id: string, order: number, title: string, studentContent: string) =>
      ({ ...draft, id, parentId: "c1", order, title, studentContent, aiStrongestMode: null, aiFirstUsedAt: null });
    mocks.drafts.mockResolvedValueOnce([
      { ...chapter, id: "c1", title: "The Problem and Its Setting", order: 0 },
      part("p0", 1, "Chapter opening", "Intro text."),
      part("p1", 2, "Significance of the Study", "It matters."),
      part("p2", 3, "Definition of Terms", ""),
      { ...chapter, id: "c2", title: "Methodology", order: 4 },
    ]);
    const body = await (await download("?format=markdown")).text();

    expect(body).toContain("## The Problem and Its Setting\n\nIntro text.\n\n### Significance of the Study\n\nIt matters.");
    expect(body).not.toContain("Definition of Terms");
    expect(body).not.toContain("Chapter opening");
    // A chapter keeps its heading even before anything is written in it.
    expect(body).toContain("## Methodology");
  });

  it("labels AI-use entries 'Chapter — Part', and the opening by its chapter", () => {
    const opening = { ...draft, id: "open", title: "Chapter opening", aiStrongestMode: "STRUCTURE" as const };
    const appendix = buildAiUseAppendix([chapter, opening, draft], "UTC");

    expect(appendix.entries.map((entry) => entry.title)).toEqual(["Chapter One", "Chapter One — Methods"]);
  });

  it("reviews parts only, each named with its chapter and drafting with the chapter's brief", () => {
    const brief = {
      purpose: "Explain how the reminders were run.", avoid: "Results.", argument: "The design isolates timing.",
      literaturePoints: [], methodology: null, generic: false, genericReason: null, scope: "project", packSourceIds: [],
    };
    const outline = [
      { id: chapter.id, parentId: null, slot: "methodology", brief, sourceIds: [] },
      { id: draft.id, parentId: chapter.id, slot: "research-design", brief: null, sourceIds: [] },
    ] as unknown as Parameters<typeof prepareProjectReview>[1];
    const { report, input } = prepareProjectReview(project, outline, [chapter, draft], [], []);

    expect(report.sections.map((section) => section.title)).toEqual(["Chapter One — Methods"]);
    expect(report.sections[0].hasBrief).toBe(true);
    expect(input.sections).toHaveLength(1);
    expect(input.sections[0]).toMatchObject({ title: "Chapter One — Methods", purpose: brief.purpose });
  });

  it("keeps BibTeX author separators, TeX escaping and locators unchanged", async () => {
    mocks.sources.mockResolvedValueOnce([{
      ...sourceA,
      title: "Recall & <Practice>",
      authors: [...sourceA.authors, { given: "", family: "Study & Learning Lab" }],
      url: "https://example.org/paper?a=1&b=2",
    }]);
    mocks.drafts.mockResolvedValueOnce([{ ...draft, studentContent: "Practice helps [@alpha]." }]);
    const response = await download("?format=bibtex");

    expect(await response.text()).toBe([
      "@article{thales-alpha,",
      "  author = {Alvarez, Tara and {Study \\& Learning Lab}},",
      "  title = {{Recall \\& \\textless{}Practice\\textgreater{}}},",
      "  journal = {Journal of Learning},",
      "  year = {2022},",
      "  volume = {8},",
      "  number = {2},",
      "  pages = {31--42},",
      "  url = {https://example.org/paper?a=1&b=2}",
      "}",
      "",
    ].join("\n"));
  });
});

describe("the Conceptual Framework diagram in the export (piece 2b)", () => {
  it("is AI output, so the paper export leaves it out like the rest of the AI column", async () => {
    mocks.drafts.mockResolvedValueOnce([chapter, {
      ...draft, slot: "conceptual-framework", aiContentFormat: "ipo",
      aiDiagram: { kind: "ipo", input: ["Daily screen time"], process: ["Survey"], output: ["Attention scores"] },
    }]);
    const body = await (await download("?format=markdown&appendix=1")).text();

    expect(body).toContain("We sent reminders to volunteers");
    expect(body).not.toContain("Daily screen time");
    expect(body).not.toContain("Attention scores");
  });
});

it("refuses a project review at the day's Gemini limit when nothing else is configured", async () => {
  const { input } = prepareProjectReview(project, [], [draft], [], []);
  const run = withGeminiLimit(async () => { throw new Error("limit"); }, () => runProjectReview(input));

  await expect(run).rejects.toThrow("limit");
  expect(mocks.generateJson).not.toHaveBeenCalled();
});
