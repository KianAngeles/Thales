import { beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ findMany: vi.fn() }));
vi.mock("@/src/lib/db/client", () => ({ prisma: { researchSource: { findMany: mocks.findMany } } }));
vi.mock("@/src/server/auth/session", () => ({ getOptionalOnboardedAppUser: vi.fn() }));

import { getResearchUseCounts } from "@/src/features/documents/server/library";

beforeEach(() => vi.resetAllMocks());

it("skips the query when there are no documents", async () => {
  expect(await getResearchUseCounts("user-1", [])).toEqual(new Map());
  expect(mocks.findMany).not.toHaveBeenCalled();
});

it("counts distinct projects per document, owner-scoped, in one batched query", async () => {
  mocks.findMany.mockResolvedValue([
    { documentId: "d1", projectId: "p1" },
    { documentId: "d1", projectId: "p2" },
    { documentId: "d2", projectId: "p1" },
  ]);
  const counts = await getResearchUseCounts("user-1", ["d1", "d2", "d3"]);
  expect([...counts]).toEqual([
    ["d1", 2],
    ["d2", 1],
  ]);
  expect(mocks.findMany).toHaveBeenCalledTimes(1);
  const args = mocks.findMany.mock.calls[0][0];
  expect(args.where).toEqual({ userId: "user-1", documentId: { in: ["d1", "d2", "d3"] } });
  expect(args.distinct).toEqual(["documentId", "projectId"]);
  expect(args.select).toEqual({ documentId: true, projectId: true });
});

it("does not double count rows that repeat a project", async () => {
  mocks.findMany.mockResolvedValue([
    { documentId: "d1", projectId: "p1" },
    { documentId: "d1", projectId: "p1" },
  ]);
  expect((await getResearchUseCounts("user-1", ["d1"])).get("d1")).toBe(1);
});
