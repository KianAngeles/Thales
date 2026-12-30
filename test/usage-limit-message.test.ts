import { UsageFeature } from "@prisma/client";
import { beforeEach, describe, expect, it, vi } from "vitest";

// Why a refusal happened, said out loud.
//
// A turn can be refused for different reasons, and the error reported all of
// them with one sentence: "You have used your daily AI allowance." Most of them
// are not that.
//
// The reported case (flashcards refused with 291 of 1000 credits left and 3 of
// 18 Gemini requests used): the student had plenty of allowance, and the one
// request's estimate was larger than what remained. Being told to wait nine
// hours for an allowance they had not spent is a dead end — the useful reply
// names the size of the request, because a smaller document would have worked.

const mocks = vi.hoisted(() => ({
  sweep: vi.fn(),
  openPeriod: vi.fn(),
  reserveWithEntry: vi.fn(),
  settle: vi.fn(),
  release: vi.fn(),
  snapshot: vi.fn(),
  googleAi: vi.fn(),
}));

vi.mock("@/src/features/usage/server/gemini-day", () => ({ readGoogleAi: mocks.googleAi }));

vi.mock("@/src/features/usage/server/period", () => ({
  sweepExpiredReservations: mocks.sweep,
  openPeriod: mocks.openPeriod,
  reserveCreditsWithEntry: mocks.reserveWithEntry,
  settleReservation: mocks.settle,
  releaseReservation: mocks.release,
  readUsageSnapshot: mocks.snapshot,
}));

import { UsageLimitError, beginMeteredTurn } from "@/src/features/usage/server/meter";

const resetsAt = new Date(Date.now() + 9 * 60 * 60 * 1000).toISOString();

function snapshotWith(over: Partial<Record<string, unknown>> = {}) {
  return {
    spentCredits: 709,
    reservedCredits: 0,
    allowanceCredits: 1000,
    remainingCredits: 291,
    resetsAt,
    percent: 71,
    band: "high" as const,
    estimatedRequestsRemaining: null,
    breakdown: [],
    ...over,
  };
}

async function refusal(estimateCredits: number, snapshot: unknown, over: Pick<Parameters<typeof beginMeteredTurn>[0], "needsGemini"> = {}) {
  mocks.snapshot.mockResolvedValue(snapshot);

  try {
    await beginMeteredTurn({
      startedAt: Date.now(),
      userId: "user-1",
      timeZone: "Asia/Manila",
      feature: UsageFeature.FLASHCARDS,
      estimate: {
        credits: estimateCredits,
        inputTokens: 0,
        outputTokens: 0,
        complexityScore: 1,
      },
      ...over,
    });
  } catch (error) {
    return error as UsageLimitError;
  }

  throw new Error("expected a refusal");
}

/** Google's day, gone for everyone. */
const usedUp = { used: 1, share: 5, left: 0, leftForScans: 0, opensAt: new Date(Date.now() + 3_600_000) };

beforeEach(() => {
  Object.values(mocks).forEach((mock) => mock.mockReset());
  mocks.openPeriod.mockResolvedValue({ id: "period-1" });
  // The gate refused: this is what every case below has in common.
  mocks.reserveWithEntry.mockResolvedValue(null);
});

describe("a refusal says which limit it hit", () => {
  it("does not blame the allowance for a request that was simply too big", async () => {
    const error = await refusal(583, snapshotWith());

    expect(error.reason).toBe("requestTooLarge");
    expect(error.message).not.toContain("used your daily AI allowance");
    // The two numbers that make it actionable.
    expect(error.message).toContain("583");
    expect(error.message).toContain("291");
  });

  it("blames the allowance when there is genuinely nothing left", async () => {
    const error = await refusal(
      12,
      snapshotWith({ spentCredits: 1000, remainingCredits: 0, percent: 100 }),
    );

    expect(error.reason).toBe("allowance");
    expect(error.message).toContain("used your daily AI allowance");
    expect(error.message).toContain("9h");
  });

  it("names the Gemini cap for a request only Gemini can do, without taking a hold", async () => {
    mocks.googleAi.mockResolvedValue(usedUp);
    const error = await refusal(12, snapshotWith(), { needsGemini: { scannedPdf: true } });

    expect(error.reason).toBe("geminiRequests");
    // The credit allowance is untouched here, so saying it is spent is a lie.
    expect(error.message).not.toContain("used your daily AI allowance");
    expect(error.message).toMatch(/^Google's free AI is used up for today\. Only it can read this scanned PDF\. Try again after /);
    expect(mocks.reserveWithEntry).not.toHaveBeenCalled();
  });

  it("never blames the Gemini cap when it was the credits that ran out", async () => {
    // Other providers answer at the cap, so a refused hold is about credits.
    mocks.googleAi.mockResolvedValue(usedUp);

    expect((await refusal(583, snapshotWith())).reason).toBe("requestTooLarge");
    expect((await refusal(12, snapshotWith({ remainingCredits: 0 }))).reason).toBe("allowance");
  });

  it("tells the student to retry when another turn is holding the budget", async () => {
    // #113 review, P2. Credits remain and the request fits, so an in-flight
    // hold is the only thing left that can have refused this — and the
    // snapshot proves it without consulting any balance read before the
    // attempt. An earlier version passed the `reservedCredits` that
    // `openPeriod` saw first; a turn taking the last of the budget in between
    // left that read saying zero, and the student was sent away to wait nine
    // hours for a hold that clears in seconds. Which is this PR's own bug, one
    // branch over.
    //
    // `openPeriod` is mocked here with no balance at all, so a fix that went
    // back to reading one would fail this.
    const error = await refusal(12, snapshotWith());

    expect(error.reason).toBe("reserved");
    expect(error.message).toMatch(/moment|finish/i);
    expect(error.message).not.toContain("used your daily AI allowance");
  });

  it("still carries the snapshot, and defaults to the allowance wording", () => {
    const plain = new UsageLimitError(snapshotWith() as never);

    expect(plain.snapshot).not.toBeUndefined();
    expect(plain.message).toContain("used your daily AI allowance");
  });
});

