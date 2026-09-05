import { beforeEach, describe, expect, it, vi } from "vitest";
import { ResearchPhase } from "@prisma/client";

const mocks = vi.hoisted(() => ({
  updateMany: vi.fn(),
}));

vi.mock("@/src/lib/db/client", () => ({
  prisma: { researchProject: { updateMany: mocks.updateMany } },
}));

import { saveQuestion, saveTopic } from "@/src/features/research/server/projects";

const input = {
  projectId: "p1",
  researchQuestion: "How does workload relate to burnout?",
  subQuestions: [],
  scope: { inScope: [], delimitations: [] },
  variables: { independent: [], dependent: [], mediating: [] },
  hypotheses: { nullHypothesis: "", alternativeHypothesis: "" },
};

beforeEach(() => {
  mocks.updateMany.mockReset();
  mocks.updateMany.mockResolvedValue({ count: 1 });
});

describe("saveQuestion ownership", () => {
  it("scopes the write to both project and user", async () => {
    await saveQuestion("user-1", { ...input, source: "manual" });

    expect(mocks.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: "p1", userId: "user-1" } }),
    );
  });

  it("reports a miss rather than claiming a foreign project was written", async () => {
    mocks.updateMany.mockResolvedValue({ count: 0 });

    await expect(
      saveQuestion("user-1", { ...input, source: "manual" }),
    ).resolves.toBe(false);
  });
});

describe("questionEditedAt, following the Summary.editedAt contract", () => {
  it("stamps a time when the student wrote or changed the question themselves", async () => {
    await saveQuestion("user-1", { ...input, source: "manual" });

    const { data } = mocks.updateMany.mock.calls[0][0];
    expect(data.questionEditedAt).toBeInstanceOf(Date);
  });

  it("leaves it null when the question is a coach candidate accepted as-is", async () => {
    // The mirror of a generated summary, whose editedAt is null until someone
    // touches it: the record exists to say "a human changed this", and
    // accepting a suggestion unchanged is not that.
    await saveQuestion("user-1", { ...input, source: "coach" });

    const { data } = mocks.updateMany.mock.calls[0][0];
    expect(data.questionEditedAt).toBeNull();
  });
});

describe("advancing the phase", () => {
  it("moves a project off QUESTION once a question is saved", async () => {
    await saveQuestion("user-1", {
      ...input,
      source: "manual",
      currentPhase: ResearchPhase.QUESTION,
    });

    const { data } = mocks.updateMany.mock.calls[0][0];
    expect(data.phase).toBe(ResearchPhase.SOURCES);
  });

  it("does not drag a project backwards from a later phase", async () => {
    // Saving a corrected question while drafting must not reset the workspace
    // to Sources. The phase is advisory, but it is what the dashboard card and
    // the next-step line read.
    await saveQuestion("user-1", {
      ...input,
      source: "manual",
      currentPhase: ResearchPhase.DRAFT,
    });

    const { data } = mocks.updateMany.mock.calls[0][0];
    expect(data.phase).toBeUndefined();
  });

  it("leaves the phase alone when the caller does not say where it is", async () => {
    await saveQuestion("user-1", { ...input, source: "manual" });

    const { data } = mocks.updateMany.mock.calls[0][0];
    expect(data.phase).toBeUndefined();
  });
});

describe("what gets written", () => {
  it("stores the four Json columns alongside the question", async () => {
    await saveQuestion("user-1", {
      ...input,
      source: "manual",
      subQuestions: [{ question: "Sub?", rationale: "Because." }],
      scope: { inScope: ["Region IV-A"], delimitations: [] },
    });

    const { data } = mocks.updateMany.mock.calls[0][0];
    expect(data.researchQuestion).toBe(input.researchQuestion);
    expect(data.subQuestions).toEqual([{ question: "Sub?", rationale: "Because." }]);
    expect(data.scope).toEqual({ inScope: ["Region IV-A"], delimitations: [] });
    expect(data.variables).toBeDefined();
    expect(data.hypotheses).toBeDefined();
  });
});

describe("saveTopic", () => {
  it("scopes the write to both project and user", async () => {
    await saveTopic("user-1", "p1", "Teacher workload");

    expect(mocks.updateMany).toHaveBeenCalledWith({
      where: { id: "p1", userId: "user-1" },
      data: { topic: "Teacher workload" },
    });
  });

  it("touches nothing but the topic", async () => {
    // A coach run is not a save. Writing the phase or the edit stamp here
    // would advance a project that has not settled on anything yet.
    await saveTopic("user-1", "p1", "Teacher workload");

    const { data } = mocks.updateMany.mock.calls[0][0];
    expect(Object.keys(data)).toEqual(["topic"]);
  });
});
