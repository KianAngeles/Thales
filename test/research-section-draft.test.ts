import { beforeEach, describe, expect, it, vi } from "vitest";

// server/section-draft.ts — the one writer of a section's draft columns.
//
// What it must guarantee, whatever its callers do:
//
// - Only prose server/drafting.ts issued reaches aiContent. A Coach turn is
//   chat, and an object shaped like prose is not prose; both are refused
//   before anything is written.
// - studentContent and aiContent stay two columns. A generation writes the
//   AI side and nothing of the student's; a save writes the student's side and
//   nothing of the AI's; a mode change writes the mode alone.
// - The student's text is written exactly as given, and never over a newer
//   save: the write is conditional on the text the editor started from.
// - aiFirstUsedAt is never written from here at all. The database owns it
//   (test/research-draft-provenance-sql.test.ts).
// - Every read and write is scoped to the owner and the project.
//
// The drafting module is real, so the prose and Coach turns are the genuine
// article; only the provider and Prisma are doubles.

const mocks = vi.hoisted(() => ({
  updateMany: vi.fn(),
  findFirst: vi.fn(),
  findMany: vi.fn(),
  isGeminiConfigured: vi.fn(),
  generateGeminiResearchJson: vi.fn(),
}));

vi.mock("@/src/lib/db/client", () => ({
  prisma: {
    researchSection: {
      updateMany: mocks.updateMany,
      findFirst: mocks.findFirst,
      findMany: mocks.findMany,
    },
  },
}));
vi.mock("@/src/lib/ai/providers/index", () => ({
  completeStructured: vi.fn(),
  getGroqProvider: () => null,
  getOpenRouterProvider: () => null,
}));
vi.mock("@/src/lib/ai/gemini/client", () => ({
  isGeminiConfigured: mocks.isGeminiConfigured,
  geminiResearchModel: "gemini-test",
}));
vi.mock("@/src/lib/ai/gemini/research", () => ({
  generateGeminiResearchJson: mocks.generateGeminiResearchJson,
}));

import { DraftAssistMode, Prisma } from "@prisma/client";
import {
  listDraftSections,
  readDraftSection,
  writeGeneratedProse,
  writeStudentText,
} from "@/src/features/research/server/section-draft";
import {
  runSectionCoach,
  runSectionProse,
  type GeneratedProse,
  type ProseDraftInput,
} from "@/src/features/research/server/drafting";
import { buildSourcePack } from "@/src/features/research/server/citation-validation";

const packed = [{ index: 1, id: "s1", title: "Paper one", text: "A relates to B." }];

const input: ProseDraftInput = {
  section: { title: "Introduction", slot: "introduction", wordTarget: 800, brief: null },
  sectionPack: {
    packed,
    excluded: [],
    pack: buildSourcePack(packed),
    rows: [],
    sourceIds: ["s1"],
    assignedCount: 1,
  },
  researchQuestion: "How does screen time relate to attention?",
  field: null,
  level: "UNDERGRADUATE",
  paperType: "THESIS",
};

const frameworkInput: ProseDraftInput = {
  ...input,
  section: {
    ...input.section, slot: "conceptual-framework",
    format: { key: "ipo", label: "Input–Process–Output paradigm", instruction: "Explain it as IPO.", diagram: "ipo" },
  },
};

beforeEach(() => {
  mocks.isGeminiConfigured.mockReturnValue(true);
  mocks.updateMany.mockResolvedValue({ count: 1 });
});

describe("writing generated prose", () => {
  it("writes the AI side only: the text, what produced it, and its pack order", async () => {
    mocks.generateGeminiResearchJson.mockResolvedValueOnce({
      paragraphs: [{ text: "A relates to B [S1]." }],
    });
    const prose = await runSectionProse(input, "DRAFT");

    const written = await writeGeneratedProse("u1", "p1", "sec1", prose);

    expect(written).toBe(true);
    expect(mocks.updateMany).toHaveBeenCalledWith({
      where: { id: "sec1", projectId: "p1", userId: "u1", parentId: { not: null } },
      data: {
        aiContent: "A relates to B [@s1].",
        aiContentMode: DraftAssistMode.DRAFT,
        aiProvider: "GEMINI",
        aiWasBackup: false,
        aiPackSourceIds: ["s1"],
        aiContentFormat: null,
        // No diagram came with it, so any old one is cleared.
        aiDiagram: Prisma.DbNull,
      },
    });
  });

  it("saves the prose even when the diagram is broken (piece 2b)", async () => {
    mocks.generateGeminiResearchJson.mockResolvedValueOnce({
      paragraphs: [{ text: "Inputs shape attention [S1]." }],
      diagram: { kind: "ipo", input: ["Screen time"] },
    });
    const prose = await runSectionProse(frameworkInput, "DRAFT");

    expect(await writeGeneratedProse("u1", "p1", "sec1", prose)).toBe(true);
    const data = mocks.updateMany.mock.calls.at(-1)![0].data;
    expect(data.aiContent).toBe("Inputs shape attention [@s1].");
    expect(data.aiDiagram).toBe(Prisma.DbNull);
  });

  it("writes the diagram with the prose, and clears it when the part is regenerated without one", async () => {
    mocks.generateGeminiResearchJson.mockResolvedValueOnce({
      paragraphs: [{ text: "Inputs shape attention [S1]." }],
      diagram: { kind: "ipo", input: ["Screen time"], process: ["Survey"], output: ["Scores"] },
    });
    await writeGeneratedProse("u1", "p1", "sec1", await runSectionProse(frameworkInput, "DRAFT"));
    expect(mocks.updateMany.mock.calls.at(-1)![0].data.aiDiagram)
      .toEqual({ kind: "ipo", input: ["Screen time"], process: ["Survey"], output: ["Scores"] });

    mocks.generateGeminiResearchJson.mockResolvedValueOnce({ paragraphs: [{ text: "Paragraphs only [S1]." }] });
    await writeGeneratedProse("u1", "p1", "sec1", await runSectionProse(frameworkInput, "DRAFT"));
    expect(mocks.updateMany.mock.calls.at(-1)![0].data.aiDiagram).toBe(Prisma.DbNull);
  });

  it("records which format produced the AI text (piece 2b)", async () => {
    mocks.generateGeminiResearchJson.mockResolvedValueOnce({
      paragraphs: [{ text: "Students gain [S1]." }],
    });
    const prose = await runSectionProse({
      ...input,
      section: {
        ...input.section, slot: "significance",
        format: { key: "paragraphs", label: "Paragraphs", instruction: "Explain it in paragraphs." },
      },
    }, "DRAFT");

    await writeGeneratedProse("u1", "p1", "sec1", prose);

    expect(mocks.updateMany.mock.calls.at(-1)![0].data.aiContentFormat).toBe("paragraphs");
  });

  it("reports a section that is not the caller's, or not in this project", async () => {
    mocks.generateGeminiResearchJson.mockResolvedValueOnce({
      paragraphs: [{ topicSentence: "A relates to B [S1].", plan: ["Then C."] }],
    });
    mocks.updateMany.mockResolvedValueOnce({ count: 0 });
    const prose = await runSectionProse(input, "STRUCTURE");

    expect(await writeGeneratedProse("u1", "p1", "someone-elses", prose)).toBe(false);
  });

  it("refuses a Coach turn: Coach output is chat, never section content", async () => {
    mocks.generateGeminiResearchJson.mockResolvedValueOnce({
      points: [
        {
          decision: "Which claim needs a source?",
          considerations: ["Weigh whether [S1] supports it."],
          justifyAgainst: "A reader asking where it comes from.",
        },
      ],
    });
    const turn = await runSectionCoach({ ...input, studentText: "" });

    await expect(
      writeGeneratedProse("u1", "p1", "sec1", turn as unknown as GeneratedProse),
    ).rejects.toThrow();
    expect(mocks.updateMany).not.toHaveBeenCalled();
  });

  it("refuses an object built to look like prose", async () => {
    const forged = {
      kind: "prose",
      mode: "DRAFT",
      text: "Written by something that is not the drafting module.",
      packSourceIds: [],
      provider: "GEMINI",
      model: "gemini-test",
    } as unknown as GeneratedProse;

    await expect(writeGeneratedProse("u1", "p1", "sec1", forged)).rejects.toThrow();
    expect(mocks.updateMany).not.toHaveBeenCalled();
  });
});

describe("reading a section to draft", () => {
  it("filters on the owner and the project directly", async () => {
    mocks.findFirst.mockResolvedValueOnce(null);

    expect(await readDraftSection("u1", "p1", "sec1")).toBeNull();
    expect(mocks.findFirst.mock.calls[0][0].select).not.toHaveProperty("assistMode");
    expect(mocks.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: "sec1", projectId: "p1", userId: "u1", parentId: { not: null } } }),
    );
  });
});

describe("saving the student's own text", () => {
  const typed = "  A holds [@gone] [S2].  As Smith (2019) argued,\r\n\r\nit varies. ";

  it("writes their side only, exactly as given, if it is still what they started from", async () => {
    expect(await writeStudentText("u1", "p1", "sec1", typed, "Before.")).toEqual({
      status: "saved",
    });
    expect(mocks.updateMany).toHaveBeenCalledWith({
      where: { id: "sec1", projectId: "p1", userId: "u1", parentId: { not: null }, studentContent: "Before." },
      data: { studentContent: typed },
    });
    expect(mocks.findFirst).not.toHaveBeenCalled();
  });

  it("does not write over a newer save, and says what is stored now", async () => {
    mocks.updateMany.mockResolvedValueOnce({ count: 0 });
    mocks.findFirst.mockResolvedValueOnce({ studentContent: "Saved from another tab." });

    expect(await writeStudentText("u1", "p1", "sec1", typed, "Before.")).toEqual({
      status: "changed",
      current: "Saved from another tab.",
    });
    expect(mocks.findFirst).toHaveBeenCalledWith({
      where: { id: "sec1", projectId: "p1", userId: "u1", parentId: { not: null } },
      select: { studentContent: true },
    });
  });

  it("reports a section that is not the caller's, or not in this project", async () => {
    mocks.updateMany.mockResolvedValueOnce({ count: 0 });
    mocks.findFirst.mockResolvedValueOnce(null);

    expect(await writeStudentText("u1", "p1", "someone-elses", typed, "")).toEqual({
      status: "missing",
    });
  });
});

describe("reading the Draft tab's sections", () => {
  it("filters on the owner and the project directly, in outline order", async () => {
    mocks.findMany.mockResolvedValueOnce([]);

    await listDraftSections("u1", "p1");

    expect(mocks.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { projectId: "p1", userId: "u1" },
        orderBy: { order: "asc" },
      }),
    );
  });

  it("reads both columns, each in its own field, and the provenance the UI shows", async () => {
    mocks.findMany.mockResolvedValueOnce([]);

    await listDraftSections("u1", "p1");

    expect(mocks.findMany.mock.calls[0][0].select).toMatchObject({
      studentContent: true,
      aiContent: true,
      aiContentMode: true,
      aiFirstUsedAt: true,
    });
  });
});

// Piece 2a: a part is read with its chapter, and drafts with the chapter's
// brief when it has none of its own.
describe("reading a part to draft", () => {
  const guidance = { decision: "Which design fits?", considerations: ["What the question asks"], justifyAgainst: "A reader asking why." };
  const methodologyBrief = {
    purpose: "Justify the design.", avoid: "Findings.", argument: "", literaturePoints: [],
    methodology: { design: guidance, sampling: null, instrument: null, analysis: null, ethics: null },
    generic: true, genericReason: "no-synthesis", scope: "project", packSourceIds: [],
  };
  const row = (overrides: Record<string, unknown> = {}) => ({
    id: "part1", projectId: "p1", title: "Research Design", slot: "research-design", wordTarget: 400,
    brief: null, studentContent: "",
    parent: { title: "Research Methodology", slot: "methodology", brief: methodologyBrief },
    project: { template: "FIVE_CHAPTER" },
    ...overrides,
  });

  it("carries the chapter, and the chapter's brief when the part has none", async () => {
    mocks.findFirst.mockResolvedValueOnce(row());
    const section = await readDraftSection("u1", "p1", "part1");

    expect(section?.chapter).toEqual({ title: "Research Methodology", slot: "methodology" });
    expect(section?.briefFromChapter).toBe(true);
    expect(section?.brief?.purpose).toBe("Justify the design.");
    expect(section?.guide?.purpose).toMatch(/Name the design/);
  });

  it("methodology guidance reaches parts of the methodology chapter", async () => {
    mocks.findFirst.mockResolvedValueOnce(row());
    const section = await readDraftSection("u1", "p1", "part1");

    expect(section?.brief?.methodology?.design?.decision).toBe("Which design fits?");
  });

  it("prefers the part's own brief", async () => {
    mocks.findFirst.mockResolvedValueOnce(row({ brief: { ...methodologyBrief, purpose: "The part's own.", methodology: null } }));
    const section = await readDraftSection("u1", "p1", "part1");

    expect(section?.brief?.purpose).toBe("The part's own.");
    expect(section?.briefFromChapter).toBe(false);
  });

  it("carries the part's resolved format, its beneficiaries and its Question-phase lines (piece 2b)", async () => {
    mocks.findFirst.mockResolvedValueOnce(row({
      title: "Significance of the Study", slot: "significance", format: "per-beneficiary",
      formatOptions: { beneficiaries: [" Students ", "students", "Teachers"] },
      parent: { title: "The Problem and Its Setting", slot: "introduction", brief: null },
      project: { template: "FIVE_CHAPTER", subQuestions: [], scope: null, variables: null, hypotheses: null },
    }));
    const significance = await readDraftSection("u1", "p1", "part1");

    expect(significance?.format?.key).toBe("per-beneficiary");
    expect(significance?.beneficiaries).toEqual(["Students", "Teachers"]);
    expect(significance?.questionLines).toEqual([]);

    mocks.findFirst.mockResolvedValueOnce(row({
      title: "Statement of the Problem", slot: "problem-statement", format: "per-beneficiary", formatOptions: null,
      parent: { title: "The Problem and Its Setting", slot: "introduction", brief: null },
      project: { template: "FIVE_CHAPTER", subQuestions: [{ question: "How long?", rationale: "" }], scope: null, variables: null, hypotheses: null },
    }));
    const problem = await readDraftSection("u1", "p1", "part1");

    // A key from another part reads as this part's default.
    expect(problem?.format?.key).toBe("general-specific");
    expect(problem?.questionLines).toEqual(["The student's specific questions (from their Question phase): 1. How long?"]);
  });

  it("reads the chapter in the same owner-scoped query", async () => {
    mocks.findFirst.mockResolvedValueOnce(row());
    await readDraftSection("u1", "p1", "part1");

    expect(mocks.findFirst.mock.calls[0][0].select.parent).toEqual({ select: { title: true, slot: true, brief: true } });
  });
});

