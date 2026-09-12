import { AiProvider, UsageFeature } from "@prisma/client";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  sweep: vi.fn(),
  openPeriod: vi.fn(),
  reserveWithEntry: vi.fn(),
  settle: vi.fn(),
  release: vi.fn(),
  snapshot: vi.fn(),
}));

vi.mock("@/src/features/usage/server/period", () => ({
  sweepExpiredReservations: mocks.sweep,
  openPeriod: mocks.openPeriod,
  reserveCreditsWithEntry: mocks.reserveWithEntry,
  settleReservation: mocks.settle,
  releaseReservation: mocks.release,
  readUsageSnapshot: mocks.snapshot,
}));

import {
  UsageLimitError,
  beginMeteredTurn,
  recordProviderUsage,
} from "@/src/features/usage/server/meter";
import { RESERVATION_TTL_MS } from "@/src/features/usage/domain/limits";

const estimate = {
  credits: 12,
  inputTokens: 100,
  outputTokens: 50,
  complexityScore: 1,
};
const snapshot = {
  spentCredits: 0,
  reservedCredits: 0,
  allowanceCredits: 100,
  remainingCredits: 100,
  geminiRequests: 0,
  geminiRequestAllowance: 10,
  resetsAt: "2026-03-09T00:00:00.000Z",
  percent: 0,
  band: "low" as const,
};

describe("usage reservation lifecycle", () => {
  beforeEach(() => {
    Object.values(mocks).forEach((mock) => mock.mockReset());
    mocks.openPeriod.mockResolvedValue({ id: "period-1" });
    mocks.reserveWithEntry.mockResolvedValue({ id: "entry-1" });
    mocks.release.mockResolvedValue(true);
    mocks.settle.mockResolvedValue(true);
    mocks.snapshot.mockResolvedValue(snapshot);
  });

  it("releases an unused reservation and settles only once", async () => {
    const turn = await beginMeteredTurn({
      userId: "user-1",
      timeZone: "UTC",
      feature: UsageFeature.CHAT,
      estimate,
    });

    await turn.run(async () => undefined);
    await turn.settle();
    await turn.settle();

    expect(mocks.release).toHaveBeenCalledWith({
      entryId: "entry-1",
      periodId: "period-1",
    });
    expect(mocks.settle).not.toHaveBeenCalled();
    expect(mocks.reserveWithEntry).toHaveBeenCalledWith(
      expect.objectContaining({ reservationTtlMs: RESERVATION_TTL_MS }),
    );
    expect(mocks.reserveWithEntry.mock.calls[0][0]).not.toHaveProperty(
      "expiresAt",
    );
  });

  it("charges measured provider usage", async () => {
    const turn = await beginMeteredTurn({
      userId: "user-1",
      timeZone: "UTC",
      feature: UsageFeature.CHAT,
      estimate,
    });

    await turn.run(async () => {
      recordProviderUsage({
        provider: AiProvider.GEMINI,
        model: "gemini-test",
        inputTokens: 80,
        outputTokens: 20,
        measured: true,
      });
    });
    await turn.settle();

    expect(mocks.settle).toHaveBeenCalledWith(
      expect.objectContaining({
        entryId: "entry-1",
        periodId: "period-1",
        inputTokens: 80,
        outputTokens: 20,
        tokensMeasured: true,
        geminiCalls: 1,
        provider: AiProvider.GEMINI,
        model: "gemini-test",
      }),
    );
    expect(mocks.release).not.toHaveBeenCalled();
  });

  it("keeps an unknown settlement outcome retryable", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    mocks.release
      .mockRejectedValueOnce(new Error("connection dropped after query"))
      .mockResolvedValueOnce(false);
    const turn = await beginMeteredTurn({
      userId: "user-1",
      timeZone: "UTC",
      feature: UsageFeature.CHAT,
      estimate,
    });

    await turn.settle();
    await turn.settle();

    expect(mocks.release).toHaveBeenCalledTimes(2);
  });

  it("rejects the turn before creating an entry when allowance is exhausted", async () => {
    mocks.reserveWithEntry.mockResolvedValue(null);

    await expect(
      beginMeteredTurn({
        userId: "user-1",
        timeZone: "UTC",
        feature: UsageFeature.CHAT,
        estimate,
      }),
    ).rejects.toBeInstanceOf(UsageLimitError);
  });

  it("cannot leave a hold behind when entry creation fails", async () => {
    mocks.reserveWithEntry.mockRejectedValue(
      new Error("usage entry insert failed inside reservation statement"),
    );

    await expect(
      beginMeteredTurn({
        userId: "user-1",
        timeZone: "UTC",
        feature: UsageFeature.CHAT,
        estimate,
      }),
    ).rejects.toThrow("usage entry insert failed");

    // Reservation and INSERT are one PostgreSQL statement. A failed INSERT
    // rolls the hold back; a second release here could subtract another
    // concurrent turn's valid reservation.
    expect(mocks.release).not.toHaveBeenCalled();
  });
});
