import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  CitationStyle,
  ResearchLevel,
  ResearchPaperType,
  ResearchPhase,
  ResearchTemplate,
} from "@prisma/client";

const mocks = vi.hoisted(() => ({
  findMany: vi.fn(),
  findFirst: vi.fn(),
  create: vi.fn(),
  count: vi.fn(),
  updateMany: vi.fn(),
  deleteMany: vi.fn(),
}));

vi.mock("@/src/lib/db/client", () => {
  const prisma = {
    researchProject: {
      findMany: mocks.findMany,
      findFirst: mocks.findFirst,
      create: mocks.create,
      count: mocks.count,
      updateMany: mocks.updateMany,
      deleteMany: mocks.deleteMany,
    },
    // deleteProject looks for PDFs only the project used; none here.
    document: { findMany: async () => [], deleteMany: async () => ({ count: 0 }) },
    chatMessage: { findMany: async () => [] },
    $transaction: async (run: (tx: unknown) => unknown) => run(prisma),
  };
  return { prisma };
});
vi.mock("@/src/features/documents/server/remove-stored-files", () => ({ removeStoredDocumentFiles: async () => undefined }));

import { MAX_ACTIVE_RESEARCH_PROJECTS } from "@/src/features/research/domain/limits";
import {
  createProject,
  deleteProject,
  getOwnedProject,
  listProjects,
  renameProject,
  setArchived,
} from "@/src/features/research/server/projects";
import { getResearchDashboardCard } from "@/src/features/research/server/dashboard";
import { getPhase } from "@/src/features/research/domain/phases";

const createInput = {
  title: "Teacher workload and burnout",
  field: null,
  paperType: ResearchPaperType.THESIS,
  level: ResearchLevel.UNDERGRADUATE,
  template: ResearchTemplate.IMRAD,
  citationStyle: CitationStyle.APA7,
};

beforeEach(() => {
  for (const mock of Object.values(mocks)) {
    mock.mockReset();
  }
});

describe("listProjects", () => {
  it("scopes the list to the caller", async () => {
    mocks.findMany.mockResolvedValue([]);

    await listProjects("user-1");

    expect(mocks.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ userId: "user-1" }),
      }),
    );
  });

  it("hides archived projects by default", async () => {
    mocks.findMany.mockResolvedValue([]);

    await listProjects("user-1");

    expect(mocks.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { userId: "user-1", archivedAt: null },
      }),
    );
  });

  it("keeps the user filter when archived projects are asked for", async () => {
    mocks.findMany.mockResolvedValue([]);

    await listProjects("user-1", { includeArchived: true });

    expect(mocks.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { userId: "user-1" } }),
    );
  });

  it("orders by most recently touched", async () => {
    mocks.findMany.mockResolvedValue([]);

    await listProjects("user-1");

    expect(mocks.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ orderBy: { updatedAt: "desc" } }),
    );
  });
});

describe("getOwnedProject", () => {
  it("scopes the lookup to both project and user", async () => {
    mocks.findFirst.mockResolvedValue({ id: "p1" });

    await getOwnedProject("user-1", "p1");

    expect(mocks.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: "p1", userId: "user-1" } }),
    );
  });

  it("returns null for a project belonging to someone else", async () => {
    mocks.findFirst.mockResolvedValue(null);

    await expect(getOwnedProject("user-1", "p1")).resolves.toBeNull();
  });
});

describe("createProject", () => {
  it("writes the caller as the owner", async () => {
    mocks.count.mockResolvedValue(0);
    mocks.create.mockResolvedValue({ id: "p1" });

    await createProject("user-1", createInput);

    expect(mocks.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ userId: "user-1" }),
      }),
    );
  });

  it("counts only the caller's own unarchived projects against the cap", async () => {
    mocks.count.mockResolvedValue(0);
    mocks.create.mockResolvedValue({ id: "p1" });

    await createProject("user-1", createInput);

    expect(mocks.count).toHaveBeenCalledWith({
      where: { userId: "user-1", archivedAt: null },
    });
  });

  it("creates while one slot remains", async () => {
    mocks.count.mockResolvedValue(MAX_ACTIVE_RESEARCH_PROJECTS - 1);
    mocks.create.mockResolvedValue({ id: "p1" });

    const result = await createProject("user-1", createInput);

    expect(result).toEqual({ ok: true, id: "p1" });
  });

  it("refuses at the cap, without writing", async () => {
    mocks.count.mockResolvedValue(MAX_ACTIVE_RESEARCH_PROJECTS);

    const result = await createProject("user-1", createInput);

    expect(result).toEqual({ ok: false, reason: "cap" });
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it("still refuses past the cap", async () => {
    // Reachable if the cap was lowered after the rows were written, so it
    // must be >= rather than ===.
    mocks.count.mockResolvedValue(MAX_ACTIVE_RESEARCH_PROJECTS + 1);

    const result = await createProject("user-1", createInput);

    expect(result).toEqual({ ok: false, reason: "cap" });
    expect(mocks.create).not.toHaveBeenCalled();
  });
});

describe("renameProject", () => {
  it("scopes the update to both project and user", async () => {
    mocks.updateMany.mockResolvedValue({ count: 1 });

    await renameProject("user-1", { projectId: "p1", title: "A new title" });

    expect(mocks.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: "p1", userId: "user-1" },
        data: { title: "A new title" },
      }),
    );
  });

  it("reports a miss when the project is not the caller's", async () => {
    mocks.updateMany.mockResolvedValue({ count: 0 });

    await expect(
      renameProject("user-1", { projectId: "p1", title: "A new title" }),
    ).resolves.toBe(false);
  });
});

describe("setArchived", () => {
  it("scopes the update to both project and user", async () => {
    mocks.updateMany.mockResolvedValue({ count: 1 });

    await setArchived("user-1", { projectId: "p1", archived: true });

    expect(mocks.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: "p1", userId: "user-1" } }),
    );
  });

  it("stamps a time when archiving", async () => {
    mocks.updateMany.mockResolvedValue({ count: 1 });

    await setArchived("user-1", { projectId: "p1", archived: true });

    const { data } = mocks.updateMany.mock.calls[0][0];
    expect(data.archivedAt).toBeInstanceOf(Date);
  });

  it("clears the time when unarchiving", async () => {
    mocks.updateMany.mockResolvedValue({ count: 1 });

    await setArchived("user-1", { projectId: "p1", archived: false });

    expect(mocks.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ data: { archivedAt: null } }),
    );
  });
});

describe("deleteProject", () => {
  it("scopes the delete to both project and user", async () => {
    mocks.deleteMany.mockResolvedValue({ count: 1 });

    await deleteProject("user-1", { projectId: "p1" });

    expect(mocks.deleteMany).toHaveBeenCalledWith({
      where: { id: "p1", userId: "user-1" },
    });
  });

  it("reports a miss rather than claiming a foreign project was deleted", async () => {
    mocks.deleteMany.mockResolvedValue({ count: 0 });

    await expect(deleteProject("user-1", { projectId: "p1" })).resolves.toBe(
      false,
    );
  });
});

describe("getResearchDashboardCard", () => {
  it("scopes the lookup to the caller", async () => {
    mocks.findFirst.mockResolvedValue(null);

    await getResearchDashboardCard("user-1");

    expect(mocks.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ userId: "user-1" }),
      }),
    );
  });

  it("ignores archived projects", async () => {
    // The card exists to prompt the next step, and an archived project's next
    // step is "Archived" — a shelved thesis must not become the dashboard's
    // headline just because it was touched most recently.
    mocks.findFirst.mockResolvedValue(null);

    await getResearchDashboardCard("user-1");

    expect(mocks.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { userId: "user-1", archivedAt: null },
      }),
    );
  });

  it("takes the most recently touched project", async () => {
    mocks.findFirst.mockResolvedValue(null);

    await getResearchDashboardCard("user-1");

    expect(mocks.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ orderBy: { updatedAt: "desc" } }),
    );
  });

  it("returns null when there is nothing to show", async () => {
    mocks.findFirst.mockResolvedValue(null);

    await expect(getResearchDashboardCard("user-1")).resolves.toBeNull();
  });

  it("carries the phase's next step so the card does not re-derive it", async () => {
    const updatedAt = new Date("2026-02-01T00:00:00.000Z");
    mocks.findFirst.mockResolvedValue({
      id: "p1",
      title: "Teacher workload and burnout",
      phase: ResearchPhase.SOURCES,
      updatedAt,
    });

    await expect(getResearchDashboardCard("user-1")).resolves.toEqual({
      id: "p1",
      title: "Teacher workload and burnout",
      phase: ResearchPhase.SOURCES,
      nextStep: getPhase(ResearchPhase.SOURCES).nextStep,
      updatedAt,
    });
  });
});
