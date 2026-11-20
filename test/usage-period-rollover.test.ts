import { expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  findFirst: vi.fn(),
  createMany: vi.fn(),
  findUniqueOrThrow: vi.fn(),
}));

vi.mock("@/src/lib/db/client", () => ({
  prisma: { usagePeriod: mocks },
}));

import { openPeriod } from "@/src/features/usage/server/period";

it("returns the same period to both requests when one insert is skipped", async () => {
  vi.useFakeTimers();
  try {
    vi.setSystemTime(new Date("2026-11-21T00:01:00Z"));
    const period = {
      id: "period-1",
      dayKey: "2026-11-21",
      periodEnd: new Date("2026-11-22T00:00:00Z"),
      allowanceCredits: 1250,
      geminiRequestAllowance: 18,
      spentCredits: 20,
      reservedCredits: 0,
      geminiRequests: 1,
    };
    mocks.findFirst
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(null)
      .mockResolvedValue(period);
    mocks.createMany
      .mockResolvedValueOnce({ count: 1 })
      .mockResolvedValueOnce({ count: 0 });

    const input = { userId: "user-1", timeZone: "UTC" };
    await expect(
      Promise.all([openPeriod(input), openPeriod(input)]),
    ).resolves.toEqual([period, period]);

    expect(mocks.createMany).toHaveBeenCalledTimes(2);
    for (const [args] of mocks.createMany.mock.calls) {
      expect(args).toMatchObject({
        data: { userId: input.userId, dayKey: period.dayKey },
        skipDuplicates: true,
      });
    }
    expect(mocks.findUniqueOrThrow).not.toHaveBeenCalled();
  } finally {
    vi.useRealTimers();
  }
});
