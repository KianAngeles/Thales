import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  findMany: vi.fn(),
  findFirst: vi.fn(),
  deleteMany: vi.fn(),
}));

vi.mock("@/src/lib/db/client", () => ({
  prisma: {
    chatSession: {
      findMany: mocks.findMany,
      findFirst: mocks.findFirst,
      deleteMany: mocks.deleteMany,
    },
  },
}));
vi.mock("@/src/features/documents/server/documents", () => ({
  getDocumentStudyState: vi.fn(),
}));
vi.mock("@/src/server/auth/session", () => ({
  getOptionalOnboardedAppUser: vi.fn(),
  requireOnboardedAppUser: vi.fn(),
}));

describe("widget session retention", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.useRealTimers();
    mocks.findMany.mockReset();
    mocks.findFirst.mockReset();
    mocks.deleteMany.mockReset();
  });

  it("deletes a bounded global batch, including sessions owned by inactive users", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-09-09T12:00:00.000Z"));
    mocks.findMany.mockResolvedValue([
      { id: "inactive-user-session" },
      { id: "current-user-session" },
    ]);
    mocks.deleteMany.mockResolvedValue({ count: 2 });

    const {
      sweepExpiredWidgetSessions,
      widgetSessionSweepBatchSize,
    } = await import("@/src/features/study-partner/server/sessions");

    await expect(sweepExpiredWidgetSessions()).resolves.toEqual({ count: 2 });

    const cutoff = new Date("2026-09-08T12:00:00.000Z");
    expect(mocks.findMany).toHaveBeenCalledWith({
      where: { surface: "WIDGET", updatedAt: { lt: cutoff } },
      orderBy: [{ updatedAt: "asc" }, { id: "asc" }],
      take: widgetSessionSweepBatchSize,
      select: { id: true },
    });
    expect(mocks.deleteMany).toHaveBeenCalledWith({
      where: {
        id: { in: ["inactive-user-session", "current-user-session"] },
        surface: "WIDGET",
        updatedAt: { lt: cutoff },
      },
    });
  });

  it("coalesces simultaneous callers and throttles successful maintenance", async () => {
    mocks.findMany.mockResolvedValue([]);
    const { sweepExpiredWidgetSessions } = await import(
      "@/src/features/study-partner/server/sessions"
    );

    await Promise.all([
      sweepExpiredWidgetSessions(),
      sweepExpiredWidgetSessions(),
    ]);
    await sweepExpiredWidgetSessions();

    expect(mocks.findMany).toHaveBeenCalledTimes(1);
    expect(mocks.deleteMany).not.toHaveBeenCalled();
  });

  it("keeps exact-cutoff reads as defense in depth", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-09-09T12:00:00.000Z"));
    mocks.findFirst.mockResolvedValue(null);
    const { getWidgetSessionForContext } = await import(
      "@/src/features/study-partner/server/sessions"
    );

    await getWidgetSessionForContext({ userId: "user-1", documentId: null });

    expect(mocks.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          userId: "user-1",
          surface: "WIDGET",
          updatedAt: { gte: new Date("2026-09-08T12:00:00.000Z") },
        }),
      }),
    );
  });
});

describe("widget message deletion", () => {
  it("ships the supporting global retention index", () => {
    const schema = readFileSync(join(process.cwd(), "prisma/schema.prisma"), "utf8");
    const migration = readFileSync(
      join(
        process.cwd(),
        "prisma/migrations/20260909140000_add_widget_retention_index/migration.sql",
      ),
      "utf8",
    );

    expect(schema).toContain("@@index([surface, updatedAt, id])");
    expect(migration).toContain(
      'ON "ChatSession"("surface", "updatedAt", "id")',
    );
  });

  it("cascades messages when retention deletes their session", () => {
    const schema = readFileSync(join(process.cwd(), "prisma/schema.prisma"), "utf8");
    const baseline = readFileSync(
      join(
        process.cwd(),
        "prisma/migrations/20260809000000_baseline/migration.sql",
      ),
      "utf8",
    );

    expect(schema).toMatch(
      /session\s+ChatSession\s+@relation\([^\n]*onDelete:\s*Cascade/,
    );
    expect(baseline).toMatch(
      /"ChatMessage_sessionId_fkey"[\s\S]*?ON DELETE CASCADE/,
    );
  });
});
