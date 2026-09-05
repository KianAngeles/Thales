import { beforeEach, describe, expect, it, vi } from "vitest";
import { Prisma, ResearchPhase } from "@prisma/client";

const mocks = vi.hoisted(() => ({
  updateMany: vi.fn(),
}));

vi.mock("@/src/lib/db/client", () => ({
  prisma: { researchProject: { updateMany: mocks.updateMany } },
}));

import {
  clearCoachRun,
  saveCoachRun,
  saveQuestion,
  saveTopic,
} from "@/src/features/research/server/projects";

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

describe("the persisted coach run", () => {
  const run = {
    topic: "Teacher workload",
    critique: "Too broad.",
    candidates: [
      { question: "Q1?", tradeOff: "t", feasibility: "STRONG" as const },
    ],
    warnings: [],
  };

  it("scopes the write to both project and user", async () => {
    await saveCoachRun("user-1", "p1", run);

    expect(mocks.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: "p1", userId: "user-1" } }),
    );
  });

  it("stamps the time the run happened", async () => {
    await saveCoachRun("user-1", "p1", run);

    const { data } = mocks.updateMany.mock.calls[0][0];
    expect(data.coachOutput).toEqual(run);
    expect(data.coachGeneratedAt).toBeInstanceOf(Date);
  });

  it("touches nothing but the run", async () => {
    // A coach run is a proposal. Advancing the phase or stamping an edit
    // here would claim work the student has not done.
    await saveCoachRun("user-1", "p1", run);

    const { data } = mocks.updateMany.mock.calls[0][0];
    expect(Object.keys(data).sort()).toEqual([
      "coachGeneratedAt",
      "coachOutput",
    ]);
  });

  it("is discarded owner-scoped, and clears both columns together", async () => {
    // Half a run — output with no time, or a time with no output — is a shape
    // the reader would have to have an opinion about. Neither is reachable.
    await clearCoachRun("user-1", "p1");

    expect(mocks.updateMany).toHaveBeenCalledWith({
      where: { id: "p1", userId: "user-1" },
      data: { coachOutput: Prisma.DbNull, coachGeneratedAt: null },
    });
  });

  it("reports a miss rather than claiming a foreign project was cleared", async () => {
    mocks.updateMany.mockResolvedValue({ count: 0 });

    await expect(clearCoachRun("user-1", "p1")).resolves.toBe(false);
  });
});

describe("saving a question retires the proposal that produced it", () => {
  it("clears both coach columns", async () => {
    // The candidates were a way of arriving at a question. Once one is saved
    // they are a settled decision presented as though it were still open.
    await saveQuestion("user-1", { ...input, source: "coach" });

    const { data } = mocks.updateMany.mock.calls[0][0];
    // Prisma.DbNull is how the client spells the SQL NULL on a nullable Json
    // column; a bare null there is ambiguous and rejected.
    expect(data.coachOutput).toBe(Prisma.DbNull);
    expect(data.coachGeneratedAt).toBeNull();
  });

  it("clears them for a hand-written question too", async () => {
    // A student who wrote their own question while the candidates were on
    // screen has still finished with them.
    await saveQuestion("user-1", { ...input, source: "manual" });

    const { data } = mocks.updateMany.mock.calls[0][0];
    expect(data.coachOutput).toBe(Prisma.DbNull);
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
