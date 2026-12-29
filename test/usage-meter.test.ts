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

vi.mock("@/src/features/usage/server/gemini-day", async () => (await import("./support/open-gemini")).openGeminiDay);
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
  runMetered,
} from "@/src/features/usage/server/meter";
import { RESERVATION_TTL_MS } from "@/src/features/usage/domain/limits";

const estimate = {
  credits: 12,
  inputTokens: 100,
  outputTokens: 50,
  complexityScore: 1,
};
const writingTurn = {
  get startedAt() { return Date.now(); },
  userId: "user-1",
  timeZone: "UTC",
  feature: UsageFeature.RESEARCH_WRITING,
  estimate,
};
const reportAttempt = () => recordProviderUsage({
  provider: AiProvider.GEMINI,
  model: "gemini-test",
  inputTokens: 200,
  outputTokens: 300,
  measured: true,
});
const snapshot = {
  spentCredits: 0,
  reservedCredits: 0,
  allowanceCredits: 100,
  remainingCredits: 100,
  googleAi: null,
  resetsAt: "2026-03-09T00:00:00.000Z",
  percent: 0,
  band: "low" as const,
};

it("doesn't compile without the start of the student's request", () => {
  type Input = Parameters<typeof beginMeteredTurn>[0];
  const { startedAt, ...withoutStart } = writingTurn;
  // @ts-expect-error `startedAt` is required.
  const refused: Input = withoutStart;
  const taken: Input = { ...withoutStart, startedAt };
  expect(Object.keys(taken)).toEqual([...Object.keys(refused), "startedAt"]);
});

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
      startedAt: Date.now(),
      userId: "user-1",
      timeZone: "UTC",
      feature: UsageFeature.CHAT,
      estimate,
    });

    await turn.run(async () => undefined);
    await Promise.all([turn.settle(), turn.settle()]);
    await turn.settle();

    expect(mocks.release).toHaveBeenCalledExactlyOnceWith({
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
      startedAt: Date.now(),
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
        actualCredits: 2,
        chargedCredits: 2,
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

  it("settles a waived turn at zero credits, keeping its tokens and Gemini request", async () => {
    const logger = vi.spyOn(console, "info").mockImplementation(() => undefined);
    // An ask-again turn is also capped at its hold; waiving still means 0.
    const turn = await beginMeteredTurn({ ...writingTurn, feature: UsageFeature.CHAT });
    await turn.run(async () => reportAttempt());
    await turn.settle({ waive: true });
    await turn.settle();

    expect(mocks.settle).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      actualCredits: 0, chargedCredits: 0, inputTokens: 200, outputTokens: 300, geminiCalls: 1, provider: AiProvider.GEMINI,
    }));
    expect(mocks.release).not.toHaveBeenCalled();
    expect(logger).toHaveBeenCalledExactlyOnceWith("[usage] turn waived", { entryId: "entry-1", waivedCredits: 14 });
  });

  it("guard: releases a waived turn that called no provider", async () => {
    const turn = await beginMeteredTurn({ ...writingTurn, feature: UsageFeature.CHAT });
    await turn.settle({ waive: true });

    expect(mocks.release).toHaveBeenCalledOnce();
    expect(mocks.settle).not.toHaveBeenCalled();
  });

  it("charges the Draft quote after two retries and records all three attempts", async () => {
    const logger = vi.spyOn(console, "info").mockImplementation(() => undefined);
    await runMetered({ ...writingTurn }, async () => {
      reportAttempt();
      reportAttempt();
      reportAttempt();
      return "draft";
    });

    expect(mocks.reserveWithEntry).toHaveBeenCalledWith(expect.objectContaining({ estimatedCredits: 12 }));
    expect(mocks.settle).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      actualCredits: 42,
      chargedCredits: 12,
      geminiCalls: 3,
    }));
    expect(logger).toHaveBeenCalledExactlyOnceWith("[usage] quote cap applied", {
      entryId: "entry-1",
      actualCredits: 42,
      chargedCredits: 12,
    });
  });

  it("never charges above the hold, without being asked to", async () => {
    vi.spyOn(console, "info").mockImplementation(() => undefined);
    await runMetered(writingTurn, async () => reportAttempt());

    expect(mocks.settle).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      actualCredits: 14,
      chargedCredits: 12,
    }));
  });

  it("charges only actual usage for a Draft below the quote", async () => {
    await runMetered({ ...writingTurn }, async () => {
      recordProviderUsage({
        provider: AiProvider.GEMINI,
        model: "gemini-test",
        inputTokens: 80,
        outputTokens: 20,
        measured: true,
      });
    });

    expect(mocks.settle).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      actualCredits: 2,
      chargedCredits: 2,
    }));
  });

  it("settles reported usage on a failed Draft, capped at the quote", async () => {
    await expect(runMetered({ ...writingTurn }, async () => {
      reportAttempt();
      throw new Error("unusable answer");
    })).rejects.toThrow("unusable answer");

    expect(mocks.settle).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      actualCredits: 14,
      chargedCredits: 12,
    }));
    expect(mocks.release).not.toHaveBeenCalled();
  });

  it("releases the full hold when an interrupted run reports no usage", async () => {
    await expect(runMetered({ ...writingTurn }, async () => {
      throw new DOMException("request cancelled", "AbortError");
    })).rejects.toMatchObject({ name: "AbortError" });

    expect(mocks.release).toHaveBeenCalledExactlyOnceWith({ entryId: "entry-1", periodId: "period-1" });
    expect(mocks.settle).not.toHaveBeenCalled();
  });

  it("stores what was charged when the caller asks for it, logging the real cost", async () => {
    const logger = vi.spyOn(console, "info").mockImplementation(() => undefined);
    await runMetered({ ...writingTurn, storeChargedCredits: true }, async () => {
      reportAttempt();
      reportAttempt();
    });

    expect(mocks.settle).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      actualCredits: 12, chargedCredits: 12, inputTokens: 400, outputTokens: 600, geminiCalls: 2,
    }));
    expect(logger).toHaveBeenCalledExactlyOnceWith("[usage] quote cap applied", {
      entryId: "entry-1", actualCredits: 28, chargedCredits: 12,
    });
  });

  it("returns work that succeeded even when the usage can't be read after it", async () => {
    const failure = new Error("database down");
    const logger = vi.spyOn(console, "error").mockImplementation(() => undefined);
    mocks.snapshot.mockRejectedValue(failure);

    await expect(runMetered(writingTurn, async () => {
      reportAttempt();
      return "saved";
    })).resolves.toEqual({ value: "saved", usage: null });

    expect(mocks.settle).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ chargedCredits: 12 }));
    expect(logger).toHaveBeenCalledExactlyOnceWith("[usage] failed to read usage after a charge:", failure);
  });

  it("waives a failed run that asked for it, keeping its tokens and Gemini request", async () => {
    vi.spyOn(console, "info").mockImplementation(() => undefined);
    const failure = new Error("unusable answer");
    await expect(runMetered({ ...writingTurn, waiveOnFailure: true }, async () => {
      reportAttempt();
      throw failure;
    })).rejects.toBe(failure);

    expect(mocks.settle).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      actualCredits: 0, chargedCredits: 0, inputTokens: 200, outputTokens: 300, geminiCalls: 1,
    }));
    expect(mocks.release).not.toHaveBeenCalled();
  });

  it("guard: charges a run that succeeded as usual, waived on failure or not", async () => {
    await runMetered({ ...writingTurn, waiveOnFailure: true }, async () => reportAttempt());

    expect(mocks.settle).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      actualCredits: 14, chargedCredits: 12,
    }));
  });

  it("guard: releases the hold of a waived run that called no provider", async () => {
    await expect(runMetered({ ...writingTurn, waiveOnFailure: true }, async () => {
      throw new Error("nothing answered");
    })).rejects.toThrow("nothing answered");

    expect(mocks.release).toHaveBeenCalledOnce();
    expect(mocks.settle).not.toHaveBeenCalled();
  });

  it("retries an unknown release outcome before returning", async () => {
    mocks.release
      .mockRejectedValueOnce(new Error("connection dropped after query"))
      .mockResolvedValueOnce(false);
    const turn = await beginMeteredTurn({
      startedAt: Date.now(),
      userId: "user-1",
      timeZone: "UTC",
      feature: UsageFeature.CHAT,
      estimate,
    });

    await turn.settle();
    expect(mocks.release).toHaveBeenCalledTimes(2);
    await turn.settle();

    expect(mocks.release).toHaveBeenCalledTimes(2);
  });

  it("retries settlement once and shares that cleanup across repeated calls", async () => {
    mocks.settle
      .mockRejectedValueOnce(new Error("connection lost after settlement"))
      .mockResolvedValueOnce(false);
    const turn = await beginMeteredTurn({ ...writingTurn });
    await turn.run(async () => reportAttempt());

    await Promise.all([turn.settle(), turn.settle()]);
    await turn.settle();

    expect(mocks.settle).toHaveBeenCalledTimes(2);
    expect(mocks.settle.mock.calls[0]).toEqual(mocks.settle.mock.calls[1]);
    expect(mocks.release).not.toHaveBeenCalled();
  });

  it("leaves a hold for expiry when both cleanup attempts fail", async () => {
    const failure = new Error("usage store unavailable");
    const logger = vi.spyOn(console, "error").mockImplementation(() => undefined);
    mocks.release.mockRejectedValue(failure);

    try {
      await expect(runMetered(writingTurn, async () => "result")).resolves.toMatchObject({
        value: "result",
      });
      expect(mocks.release).toHaveBeenCalledTimes(2);
      expect(logger).toHaveBeenCalledExactlyOnceWith("[usage] failed to settle a metered turn:", failure);
    } finally {
      logger.mockRestore();
    }
  });

  it("lets the next request reclaim a crashed turn after the reservation expires", async () => {
    let now = 0;
    let heldUntil: number | undefined;
    mocks.reserveWithEntry.mockImplementation(async ({ entryId, reservationTtlMs }) => {
      if (heldUntil !== undefined) return null;
      heldUntil = now + reservationTtlMs;
      return { id: entryId };
    });
    mocks.sweep.mockImplementation(async () => {
      if (heldUntil !== undefined && heldUntil < now) heldUntil = undefined;
    });

    // The crashed request reserved credits and never reached cleanup.
    await beginMeteredTurn(writingTurn);
    now = RESERVATION_TTL_MS - 1;
    await expect(beginMeteredTurn(writingTurn)).rejects.toMatchObject({ reason: "reserved" });
    now += 2;
    await expect(beginMeteredTurn(writingTurn)).resolves.toHaveProperty("settle");

    expect(mocks.sweep).toHaveBeenCalledTimes(3);
    expect(mocks.sweep.mock.invocationCallOrder[2]).toBeLessThan(mocks.reserveWithEntry.mock.invocationCallOrder[2]);
    expect(mocks.settle).not.toHaveBeenCalled();
    expect(mocks.release).not.toHaveBeenCalled();
  });

  it("rejects the turn before creating an entry when allowance is exhausted", async () => {
    mocks.reserveWithEntry.mockResolvedValue(null);

    await expect(
      beginMeteredTurn({
        startedAt: Date.now(),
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
        startedAt: Date.now(),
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
