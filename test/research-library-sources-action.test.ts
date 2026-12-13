import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  requireUser: vi.fn(), revalidatePath: vi.fn(), readOwnedProject: vi.fn(),
  limit: vi.fn(), listPicker: vi.fn(), readSources: vi.fn(), add: vi.fn(),
}));

vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidatePath }));
vi.mock("@/src/lib/db/client", () => ({ prisma: {} }));
vi.mock("@/src/server/auth/session", () => ({ requireOnboardedAppUser: mocks.requireUser }));
vi.mock("@/src/features/research/server/projects", () => ({ readOwnedProject: mocks.readOwnedProject }));
vi.mock("@/src/features/research/server/library-candidates", async () => {
  const actual = await vi.importActual<typeof import("@/src/features/research/server/library-candidates")>(
    "@/src/features/research/server/library-candidates",
  );
  return { ...actual, listLibraryForPicker: mocks.listPicker, readSourcesForLibrary: mocks.readSources };
});
vi.mock("@/src/server/guards/rate-limit", () => ({
  checkRateLimit: mocks.limit, rateLimits: { researchImport: "researchImport" }, retryAfterSeconds: () => 30,
}));
vi.mock("@/src/features/research/server/add-library-source", () => ({ addLibrarySource: mocks.add }));

import { addFromLibraryAction, listLibraryForProjectAction } from "@/src/features/research/actions/library-sources";

const PAPER = "Abstract\nWe study things.\nKeywords: a, b\nReferences\n[1] x";
const row = (id: string, extra = {}) => ({
  id, title: `Title ${id}`, createdAt: new Date("2026-01-02T00:00:00Z"), extractionStatus: "READY", opening: "slides", ...extra,
});

function form(projectId: string, ids: string[]) {
  const data = new FormData();
  data.set("projectId", projectId);
  for (const id of ids) data.append("documentId", id);
  return data;
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.requireUser.mockResolvedValue({ id: "u1" });
  mocks.readOwnedProject.mockResolvedValue({ id: "p1", archivedAt: null });
  mocks.limit.mockResolvedValue({ ok: true });
  mocks.listPicker.mockResolvedValue([]);
  mocks.readSources.mockResolvedValue([]);
});

describe("listLibraryForProjectAction", () => {
  it("lists the picker rows in order, tags papers, and keeps scanned and pending untagged", async () => {
    mocks.listPicker.mockResolvedValue([
      row("paper", { opening: PAPER }),
      row("scan", { extractionStatus: "INSUFFICIENT", opening: null }),
      row("wait", { extractionStatus: "PENDING", opening: null }),
      row("slides"),
    ]);
    const list = await listLibraryForProjectAction("p1");
    expect(mocks.listPicker).toHaveBeenCalledWith("u1");
    expect(list.map((item) => [item.id, item.state, item.looksLikePaper])).toEqual([
      ["paper", "addable", true],
      ["scan", "addable", false],
      ["wait", "still-reading", false],
      ["slides", "addable", false],
    ]);
    expect(typeof list[0].addedOn).toBe("string");
  });

  it("labels each row with the day it was added, in the student's time zone", async () => {
    mocks.requireUser.mockResolvedValue({ id: "u1", timeZone: "America/Los_Angeles" });
    mocks.listPicker.mockResolvedValue([row("a", { createdAt: new Date("2026-03-04T02:00:00.000Z") })]);
    expect((await listLibraryForProjectAction("p1"))[0].addedOn).toBe("Mar 3, 2026");
  });

  it("marks documents already in the project, by the shared rule", async () => {
    mocks.listPicker.mockResolvedValue([row("a"), row("b")]);
    mocks.readSources.mockResolvedValue([{ id: "s1", documentId: "a", doi: null, origin: "UPLOADED", document: { extractionStatus: "READY" } }]);
    const list = await listLibraryForProjectAction("p1");
    expect(list.map((item) => item.state)).toEqual(["in-project", "addable"]);
  });

  it("returns nothing for a project that is not the caller's or is archived", async () => {
    mocks.readOwnedProject.mockResolvedValueOnce(null);
    expect(await listLibraryForProjectAction("other")).toEqual([]);
    mocks.readOwnedProject.mockResolvedValueOnce({ id: "p1", archivedAt: new Date() });
    expect(await listLibraryForProjectAction("p1")).toEqual([]);
    expect(mocks.listPicker).not.toHaveBeenCalled();
  });
});

describe("addFromLibraryAction", () => {
  it("adds two documents in order and counts both", async () => {
    mocks.add.mockResolvedValueOnce({ status: "added", sourceId: "s1" }).mockResolvedValueOnce({ status: "merged", sourceId: "s2" });
    const result = await addFromLibraryAction({}, form("p1", ["d1", "d2"]));
    expect(mocks.add.mock.calls).toEqual([["u1", "p1", "d1"], ["u1", "p1", "d2"]]);
    expect(result.added).toBe(2);
    expect(result.message).toContain("Added");
    expect(mocks.revalidatePath).toHaveBeenCalledWith("/research/p1");
  });

  it("is rate limited like the chat import, after the ownership checks, adding nothing", async () => {
    mocks.limit.mockResolvedValue({ ok: false });
    const result = await addFromLibraryAction({}, form("p1", ["d1"]));
    expect(mocks.limit).toHaveBeenCalledWith("researchImport", "u1");
    expect(result).toEqual({ message: "Too many imports. Try again later." });
    expect(mocks.add).not.toHaveBeenCalled();
    mocks.limit.mockClear();
    mocks.readOwnedProject.mockResolvedValueOnce(null);
    await addFromLibraryAction({}, form("other", ["d1"]));
    expect(mocks.limit).not.toHaveBeenCalled();
  });

  it("reaches addLibrarySource for a scanned document (metadata-only tier is covered by add-library-source tests)", async () => {
    mocks.add.mockResolvedValue({ status: "added", sourceId: "s1" });
    await addFromLibraryAction({}, form("p1", ["scanned"]));
    expect(mocks.add).toHaveBeenCalledWith("u1", "p1", "scanned");
  });

  it("dedupes and caps the count", async () => {
    mocks.add.mockResolvedValue({ status: "added", sourceId: "s" });
    await addFromLibraryAction({}, form("p1", ["d1", "d1", "d2"]));
    expect(mocks.add).toHaveBeenCalledTimes(2);
    mocks.add.mockClear();
    const ids = Array.from({ length: 80 }, (_, index) => `d${index}`);
    await addFromLibraryAction({}, form("p1", ids));
    expect(mocks.add).toHaveBeenCalledTimes(50);
  });

  it("stops at the first cap and says so with the shared words", async () => {
    mocks.add.mockResolvedValueOnce({ status: "added", sourceId: "s1" }).mockResolvedValueOnce({ status: "cap" });
    const result = await addFromLibraryAction({}, form("p1", ["d1", "d2", "d3"]));
    expect(mocks.add).toHaveBeenCalledTimes(2);
    expect(result.added).toBe(1);
    expect(result.message).toContain("Not added: project is at 50 sources");
  });

  it("summarises other outcomes", async () => {
    mocks.add.mockResolvedValueOnce({ status: "already", sourceId: "s" }).mockResolvedValueOnce({ status: "still-reading" });
    const result = await addFromLibraryAction({}, form("p1", ["d1", "d2"]));
    expect(result.added).toBe(0);
    expect(result.message).toContain("Already in project");
    expect(result.message).toContain("Still being read");
  });

  it("refuses another project's id, and an archived project, adding nothing", async () => {
    mocks.readOwnedProject.mockResolvedValueOnce(null);
    const refused = await addFromLibraryAction({}, form("someone-elses", ["d1"]));
    expect(refused.added).toBeUndefined();
    expect(refused.message).toMatch(/could not be found/i);
    mocks.readOwnedProject.mockResolvedValueOnce({ id: "p1", archivedAt: new Date() });
    const archived = await addFromLibraryAction({}, form("p1", ["d1"]));
    expect(archived.message).toMatch(/restore/i);
    expect(mocks.add).not.toHaveBeenCalled();
  });

  it("asks for a choice when nothing is selected", async () => {
    const result = await addFromLibraryAction({}, form("p1", []));
    expect(result.message).toMatch(/choose/i);
    expect(mocks.add).not.toHaveBeenCalled();
  });
});
