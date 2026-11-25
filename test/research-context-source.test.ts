import { beforeEach, expect, it, vi } from "vitest";

const { findFirst } = vi.hoisted(() => ({ findFirst: vi.fn() }));
vi.mock("@/src/lib/db/client", () => ({ prisma: { researchSource: { findFirst } } }));

import { readProjectContextSource } from "@/src/features/research/server/context-panel";

const list = [{ id: "source-1", title: "Owned paper" }];

beforeEach(() => findFirst.mockReset());

it("adds one scoped query for the fields missing from the project list", async () => {
  const detail = { abstract: "A study", cardModel: null, cardProvider: null };
  findFirst.mockResolvedValue(detail);
  await expect(readProjectContextSource("owner", "project-1", list, "source-1"))
    .resolves.toEqual({ ...list[0], ...detail });
  expect(findFirst).toHaveBeenCalledExactlyOnceWith({
    where: { id: "source-1", userId: "owner", projectId: "project-1" },
    select: { abstract: true, cardModel: true, cardProvider: true },
  });
});

it.each([
  { id: undefined }, { id: "other-project-source" }, { id: "another-owner-source" }, { id: ["source-1", "other"] },
])(
  "does not read inaccessible or ambiguous source parameters",
  async ({ id }) => {
    await expect(readProjectContextSource("owner", "project-1", list, id)).resolves.toBeNull();
    expect(findFirst).not.toHaveBeenCalled();
  },
);

it("returns nothing if the source is no longer in the owned project", async () => {
  findFirst.mockResolvedValue(null);
  await expect(readProjectContextSource("owner", "project-1", list, "source-1")).resolves.toBeNull();
});
