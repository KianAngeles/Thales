import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ findFirst: vi.fn() }));

vi.mock("@/src/lib/db/client", () => ({
  prisma: { collection: { findFirst: mocks.findFirst } },
}));
vi.mock("@/src/server/auth/session", () => ({
  getOptionalOnboardedAppUser: vi.fn(),
}));

import { resolveOwnedCollectionId } from "@/src/features/documents/server/collections";

describe("collection ownership", () => {
  beforeEach(() => mocks.findFirst.mockReset());

  it("scopes the lookup to both collection and user", async () => {
    mocks.findFirst.mockResolvedValue({ id: "collection-1" });

    await expect(resolveOwnedCollectionId("user-1", "collection-1")).resolves.toBe(
      "collection-1",
    );
    expect(mocks.findFirst).toHaveBeenCalledWith({
      where: { id: "collection-1", userId: "user-1" },
      select: { id: true },
    });
  });

  it("drops a foreign or stale collection id", async () => {
    mocks.findFirst.mockResolvedValue(null);
    await expect(resolveOwnedCollectionId("user-1", "foreign")).resolves.toBeNull();
  });
});
