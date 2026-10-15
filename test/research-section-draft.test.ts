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

import { DraftAssistMode } from "@prisma/client";
import {
  listDraftSections,
  readDraftSection,
  setSectionAssistMode,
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
      where: { id: "sec1", projectId: "p1", userId: "u1" },
      data: {
        aiContent: "A relates to B [@s1].",
        aiContentMode: DraftAssistMode.DRAFT,
        aiPackSourceIds: ["s1"],
      },
    });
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

describe("changing a section's mode", () => {
  it("writes the mode and nothing else", async () => {
    await setSectionAssistMode("u1", "p1", "sec1", DraftAssistMode.STRUCTURE);

    expect(mocks.updateMany).toHaveBeenCalledWith({
      where: { id: "sec1", projectId: "p1", userId: "u1" },
      data: { assistMode: DraftAssistMode.STRUCTURE },
    });
  });
});

describe("reading a section to draft", () => {
  it("filters on the owner and the project directly", async () => {
    mocks.findFirst.mockResolvedValueOnce(null);

    expect(await readDraftSection("u1", "p1", "sec1")).toBeNull();
    expect(mocks.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: "sec1", projectId: "p1", userId: "u1" } }),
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
      where: { id: "sec1", projectId: "p1", userId: "u1", studentContent: "Before." },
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
      where: { id: "sec1", projectId: "p1", userId: "u1" },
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
