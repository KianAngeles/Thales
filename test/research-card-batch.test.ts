import { beforeEach, describe, expect, it, vi } from "vitest";
import { DocumentExtractionStatus, UsageFeature } from "@prisma/client";

// "Generate all missing cards", paced for the free tier.
//
// Groq's free tier accepts about one paper-sized request a minute. A batch that
// stopped at the first 429 — which the old one did — finished one card of
// eleven and reported failure for a limit that reopened seconds later. These
// tests are about the batch waiting that out, moving past what cannot work,
// and stopping for what will fail every card the same way.

const mocks = vi.hoisted(() => ({
  requireUser: vi.fn(),
  revalidatePath: vi.fn(),
  readOwnedProject: vi.fn(),
  listSourcesNeedingCards: vi.fn(),
  listSourceIdsNeedingCards: vi.fn(),
  saveSourceCard: vi.fn(),
  generateSourceCardFromText: vi.fn(),
  runMetered: vi.fn(),
  estimateGeneration: vi.fn(),
  readPreferences: vi.fn(),
  isAnyChatProviderConfigured: vi.fn(),
  getUsageSnapshotForUser: vi.fn(),
  listOwnedSourceCardState: vi.fn(),
}));

vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidatePath }));
vi.mock("@/src/lib/db/client", () => ({ prisma: {} }));
vi.mock("@/src/server/auth/session", () => ({
  requireOnboardedAppUser: mocks.requireUser,
}));
vi.mock("@/src/features/research/server/sources", () => ({
  listSourcesNeedingCards: mocks.listSourcesNeedingCards,
  listSourceIdsNeedingCards: mocks.listSourceIdsNeedingCards,
  listOwnedSourceCardState: mocks.listOwnedSourceCardState,
  saveSourceCard: mocks.saveSourceCard,
}));
vi.mock("@/src/features/research/server/projects", () => ({
  readOwnedProject: mocks.readOwnedProject,
}));
vi.mock("@/src/features/research/server/source-cards", () => ({
  generateSourceCardFromText: mocks.generateSourceCardFromText,
}));
vi.mock("@/src/features/study-partner/server/chain", () => ({
  isAnyChatProviderConfigured: mocks.isAnyChatProviderConfigured,
}));
vi.mock("@/src/lib/ai/gemini/client", () => ({ isGeminiConfigured: () => false }));
vi.mock("@/src/features/settings/server/read", () => ({
  readPreferences: mocks.readPreferences,
}));
vi.mock("@/src/features/usage/domain/estimates", () => ({
  estimateGeneration: mocks.estimateGeneration,
}));
vi.mock("@/src/features/usage/server/period", () => ({
  getUsageSnapshotForUser: mocks.getUsageSnapshotForUser,
}));
vi.mock("@/src/features/documents/server/grounding", () => ({
  buildDocumentGroundingContext: vi.fn(),
  documentGroundingSelect: {},
}));
vi.mock("@/src/lib/supabase/server", () => ({
  createServerSupabaseClient: vi.fn(),
}));
vi.mock("@/src/features/usage/server/meter", async () => {
  const actual = await vi.importActual<
    typeof import("@/src/features/usage/server/meter")
  >("@/src/features/usage/server/meter");

  return { ...actual, runMetered: mocks.runMetered };
});

import { UsageLimitError } from "@/src/features/usage/server/meter";
import { FabricatedCitationError } from "@/src/features/research/domain/question";
import {
  classifyProviderFailure,
  providerChainError,
  ProviderRequestError,
} from "@/src/lib/ai/provider-errors";
import {
  generateNextMissingCardAction,
  planMissingCardsAction,
  type NextCardResult,
} from "@/src/features/research/actions/source-cards";
import { JobOutOfTimeError } from "@/src/lib/ai/job-deadline";
import { MAX_BATCH_WAIT_SECONDS } from "@/src/features/research/domain/limits";
import {
  MAX_WAITS_PER_SOURCE,
  runCardBatch,
  type BatchProgress,
} from "@/src/features/research/ui/card-batch-runner";

function pendingSource(id: string) {
  return {
    id,
    title: `Paper ${id}`,
    document: {
      extractedText: "x".repeat(4000),
      extractionStatus: DocumentExtractionStatus.READY,
    },
  };
}

const run = {
  value: { objective: "O", method: {}, findings: [], limitations: [], relevanceToQuestion: "" },
  provider: "GROQ",
  model: "groq-test",
  degradedGrounding: true,
  partialRead: true,
};

function refused(label: string, status: number, message: string, retryAfter?: string) {
  return {
    label,
    error: new ProviderRequestError(
      label,
      message,
      classifyProviderFailure({ status, message, retryAfter: retryAfter ?? null }),
    ),
  };
}

/** One step at the price the student was shown. */
const nextCard = (projectId: string, skip?: string[], only?: string[]) =>
  generateNextMissingCardAction(projectId, skip, only, 100);

beforeEach(() => {
  for (const mock of Object.values(mocks)) {
    mock.mockReset();
  }
  mocks.requireUser.mockResolvedValue({ id: "user-1", timeZone: "Asia/Manila" });
  mocks.isAnyChatProviderConfigured.mockReturnValue(true);
  mocks.readOwnedProject.mockResolvedValue({
    id: "p1",
    researchQuestion: "How does workload relate to burnout?",
    field: "Education",
  });
  mocks.listSourcesNeedingCards.mockResolvedValue([
    pendingSource("s1"),
    pendingSource("s2"),
    pendingSource("s3"),
  ]);
  mocks.listSourceIdsNeedingCards.mockResolvedValue(["s1", "s2", "s3"]);
  mocks.readPreferences.mockResolvedValue({ preferredProvider: "GROQ" });
  mocks.estimateGeneration.mockReturnValue({ credits: 100 });
  mocks.runMetered.mockImplementation(async (_input, work: () => Promise<unknown>) => ({
    value: await work(),
    usage: {},
  }));
  mocks.generateSourceCardFromText.mockResolvedValue(run);
  mocks.saveSourceCard.mockResolvedValue("saved");
  mocks.getUsageSnapshotForUser.mockResolvedValue({
    remainingCredits: 640,
    allowanceCredits: 1000,
    resetsAt: "2026-12-07T00:00:00.000Z",
  });
});

describe("the plan", () => {
  it("states the count and the live allowance, and generates nothing", async () => {
    const formData = new FormData();
    formData.set("projectId", "p1");

    const state = await planMissingCardsAction({}, formData);

    expect(state.plan).toEqual({
      count: 3,
      sourceIds: ["s1", "s2", "s3"],
      cardCredits: expect.any(Number),
      remainingCredits: 640,
      allowanceCredits: 1000,
      resetsAt: "2026-12-07T00:00:00.000Z",
    });
    expect(mocks.runMetered).not.toHaveBeenCalled();
    expect(mocks.generateSourceCardFromText).not.toHaveBeenCalled();
  });

  it("counts only the chosen sources, leaving out one with no readable text", async () => {
    const formData = new FormData();
    formData.set("projectId", "p1");
    formData.append("onlySourceIds", "s1");
    formData.append("onlySourceIds", "s3");
    formData.append("onlySourceIds", "scanned");

    const state = await planMissingCardsAction({}, formData);

    expect(state.plan?.count).toBe(2);
    expect(mocks.listSourceIdsNeedingCards).toHaveBeenCalledWith("user-1", "p1");
  });

  it("never loads a paper's text, and reads the project, papers and allowance together", async () => {
    const order: string[] = [];
    let open!: () => void;
    const gate = new Promise<void>((resolve) => { open = resolve; });
    const held = (name: string, value: unknown) => async () => { order.push(name); await gate; return value; };
    mocks.readOwnedProject.mockImplementation(held("project", { id: "p1" }));
    mocks.listSourceIdsNeedingCards.mockImplementation(held("papers", ["s1"]));
    mocks.getUsageSnapshotForUser.mockImplementation(held("usage", { remainingCredits: 640, allowanceCredits: 1000, resetsAt: "x" }));
    const formData = new FormData();
    formData.set("projectId", "p1");

    const pending = planMissingCardsAction({}, formData);
    await new Promise((resolve) => setTimeout(resolve, 0));
    const started = [...order].sort();
    open();

    expect((await pending).plan?.count).toBe(1);
    expect(started).toEqual(["papers", "project", "usage"]);
    expect(mocks.listSourcesNeedingCards).not.toHaveBeenCalled();
  });

  it("says the chosen papers are already read when each has a card", async () => {
    mocks.listOwnedSourceCardState.mockResolvedValue([{ id: "x", hasCard: true }]);
    const formData = new FormData();
    formData.set("projectId", "p1");
    formData.append("onlySourceIds", "x");

    const state = await planMissingCardsAction({}, formData);

    expect(state).toEqual({ message: "These papers are already read." });
    expect(mocks.listOwnedSourceCardState).toHaveBeenCalledWith("user-1", "p1", ["x"]);
  });

  it("says there is no full text when chosen papers have no card and nothing to read", async () => {
    mocks.listOwnedSourceCardState.mockResolvedValue([{ id: "x", hasCard: false }]);
    const formData = new FormData();
    formData.set("projectId", "p1");
    formData.append("onlySourceIds", "x");

    const state = await planMissingCardsAction({}, formData);

    expect(state).toEqual({
      message:
        "There is no full text to read for these papers yet. Add their PDFs in Sources to read them.",
    });
    expect(state.plan).toBeUndefined();
  });

  it("behaves as before when onlySourceIds is empty", async () => {
    const formData = new FormData();
    formData.set("projectId", "p1");

    expect((await planMissingCardsAction({}, formData)).plan?.count).toBe(3);
    expect(mocks.listOwnedSourceCardState).not.toHaveBeenCalled();
  });
});

describe("one step of the batch", () => {
  it("writes exactly one card, metered, and says how many remain", async () => {
    const result = await nextCard("p1");

    expect(mocks.generateSourceCardFromText).toHaveBeenCalledTimes(1);
    expect(mocks.runMetered).toHaveBeenCalledWith(
      expect.objectContaining({ feature: UsageFeature.RESEARCH_SOURCE_CARD }),
      expect.any(Function),
    );
    expect(mocks.saveSourceCard).toHaveBeenCalledWith("user-1", "s1", run, expect.objectContaining({ id: "s1" }));
    expect(result).toEqual({
      status: "saved",
      sourceId: "s1",
      title: "Paper s1",
      partialRead: true,
      remaining: 2,
    });
  });

  it("passes over the sources the page has already skipped", async () => {
    await nextCard("p1", ["s1"]);

    expect(mocks.saveSourceCard).toHaveBeenCalledWith("user-1", "s2", run, expect.objectContaining({ id: "s2" }));
  });

  it("says done when nothing is left", async () => {
    mocks.listSourcesNeedingCards.mockResolvedValue([]);

    expect(await nextCard("p1")).toEqual({ status: "done" });
  });

  it("reads pending sources owner-scoped, whatever the skip list names", async () => {
    await nextCard("p1", ["someone-elses-source"]);

    expect(mocks.readOwnedProject).toHaveBeenCalledWith("user-1", "p1");
    expect(mocks.listSourcesNeedingCards).toHaveBeenCalledWith("user-1", "p1");
  });

  it("reads only the chosen sources when onlySourceIds is given", async () => {
    const result = await nextCard("p1", [], ["s3", "elsewhere"]);

    expect(mocks.saveSourceCard).toHaveBeenCalledWith("user-1", "s3", run, expect.objectContaining({ id: "s3" }));
    expect(result).toMatchObject({ status: "saved", sourceId: "s3", remaining: 0 });
  });

  it("is done when none of the chosen sources is pending", async () => {
    expect(await nextCard("p1", [], ["nope"])).toEqual({ status: "done" });
  });

  it("treats an empty or malformed onlySourceIds as absent", async () => {
    await nextCard("p1", [], []);
    expect(mocks.saveSourceCard).toHaveBeenLastCalledWith("user-1", "s1", run, expect.objectContaining({ id: "s1" }));
    await nextCard("p1", [], "s3" as unknown as string[]);
    expect(mocks.saveSourceCard).toHaveBeenLastCalledWith("user-1", "s1", run, expect.objectContaining({ id: "s1" }));
  });

  it("refuses a project that is not the caller's, before any provider", async () => {
    mocks.readOwnedProject.mockResolvedValue(null);

    const result = await nextCard("p-stranger");

    expect(result.status).toBe("stopped");
    expect(mocks.runMetered).not.toHaveBeenCalled();
  });

  it("ignores a skip list that is not a list of strings", async () => {
    await nextCard("p1", [42, null, "s1"] as never);

    expect(mocks.saveSourceCard).toHaveBeenCalledWith("user-1", "s2", run, expect.objectContaining({ id: "s2" }));
  });
});

describe("what a step tells the page to do after a refusal", () => {
  it("waits out a rate limit that reopens soon, rather than failing", async () => {
    mocks.generateSourceCardFromText.mockRejectedValue(
      providerChainError([refused("Groq", 429, "Rate limit reached.", "42")]),
    );

    const result = await nextCard("p1");

    expect(result).toMatchObject({ status: "wait", sourceId: "s1", retryAfterSeconds: 42 });
    expect(mocks.saveSourceCard).not.toHaveBeenCalled();
  });

  it("stops rather than counting down a daily cap", async () => {
    mocks.generateSourceCardFromText.mockRejectedValue(
      providerChainError(
        [refused("Groq", 429, "Rate limit reached on tokens per day.", String(MAX_BATCH_WAIT_SECONDS + 1))],
      ),
    );

    expect((await nextCard("p1")).status).toBe("stopped");
  });

  it("skips a paper too large for every provider, so the rest can still run", async () => {
    mocks.generateSourceCardFromText.mockRejectedValue(
      providerChainError(
        [refused("Groq", 413, "Request too large: Limit 8000, Requested 9332")],
      ),
    );

    const result = await nextCard("p1");

    expect(result).toMatchObject({ status: "skipped", sourceId: "s1", remaining: 2 });
    expect((result as { message: string }).message).toMatch(/waiting won't help/);
  });

  it("skips a source whose card kept citing other papers", async () => {
    mocks.generateSourceCardFromText.mockRejectedValue(
      new FabricatedCitationError(["Reyes (2019)"]),
    );

    expect((await nextCard("p1")).status).toBe("skipped");
  });

  it("stops when every provider is misconfigured, since every card would fail", async () => {
    mocks.generateSourceCardFromText.mockRejectedValue(
      providerChainError(
        [
          refused("Groq", 404, "The model does not exist or you do not have access to it."),
          refused("OpenRouter", 404, "This model is unavailable for free."),
        ],
      ),
    );

    expect((await nextCard("p1")).status).toBe("stopped");
  });

  it("stops at the usage limit with the meter's own message", async () => {
    mocks.runMetered.mockRejectedValue(
      new UsageLimitError({
        resetsAt: new Date(Date.now() + 3 * 3_600_000).toISOString(),
      } as never),
    );

    const result = await nextCard("p1");

    expect(result.status).toBe("stopped");
    expect((result as { message: string }).message).toMatch(/daily AI allowance/);
    expect(result).toMatchObject({ reason: "out-of-credits" });
  });

  it("gives no reason for other stops", async () => {
    mocks.readOwnedProject.mockResolvedValue(null);

    expect(await nextCard("p1")).not.toHaveProperty("reason");
  });
});

it("lists a paper that ran out of time as skipped, with the reason, and goes on with the rest", async () => {
  const written: string[] = [];
  mocks.saveSourceCard.mockImplementation(async (_user: string, id: string) => { written.push(id); return "saved"; });
  mocks.listSourcesNeedingCards.mockImplementation(async () =>
    ["s1", "s2", "s3"].filter((id) => !written.includes(id)).map(pendingSource));
  mocks.generateSourceCardFromText.mockImplementation(async ({ title }: { title: string }) => {
    if (title === "Paper s2") throw new JobOutOfTimeError({ sent: true });
    return run;
  });

  const result = await runCardBatch({
    generateNext: (skip) => nextCard("p1", skip),
    sleep: async () => undefined, onProgress: () => undefined, shouldStop: () => false,
  });

  expect(written).toEqual(["s1", "s3"]);
  expect(result).toMatchObject({ phase: "finished", completed: 2, skipped: [{
    title: "Paper s2",
    message: "That took too long, so it was stopped. You weren't charged. Try again in a moment.",
  }] });
  expect(result.stoppedReason).toBeUndefined();
});

describe("the batch loop", () => {
  function scripted(steps: NextCardResult[]) {
    const calls: string[][] = [];
    const generateNext = vi.fn(async (skip: string[]) => {
      calls.push(skip);
      return steps.shift() ?? { status: "done" as const };
    });

    return { generateNext, calls };
  }

  function harness(steps: NextCardResult[], stopAfterSleeps = Infinity) {
    const { generateNext, calls } = scripted(steps);
    const sleeps: number[] = [];
    const updates: BatchProgress[] = [];

    return {
      calls,
      sleeps,
      updates,
      run: () =>
        runCardBatch({
          generateNext,
          sleep: async (ms) => {
            sleeps.push(ms);
          },
          onProgress: (progress) => updates.push(progress),
          shouldStop: () => sleeps.length >= stopAfterSleeps,
        }),
    };
  }

  const saved = (id: string, partialRead = false): NextCardResult => ({
    status: "saved",
    sourceId: id,
    title: `Paper ${id}`,
    partialRead,
    remaining: 0,
  });

  const wait = (id: string, seconds: number): NextCardResult => ({
    status: "wait",
    sourceId: id,
    title: `Paper ${id}`,
    retryAfterSeconds: seconds,
    message: "Thales is busy right now.",
    remaining: 1,
  });

  it("waits out a free-tier limit and finishes the batch", async () => {
    // The whole point: card, limit, wait, card, limit, wait, card.
    const h = harness([saved("s1"), wait("s2", 3), saved("s2"), wait("s3", 2), saved("s3")]);

    const result = await h.run();

    expect(result.phase).toBe("finished");
    expect(result.completed).toBe(3);
    expect(result.stoppedReason).toBeUndefined();
    expect(h.sleeps).toEqual([1000, 1000, 1000, 1000, 1000]);
  });

  it("counts the wait down, second by second, naming the source it is waiting on", async () => {
    const h = harness([wait("s2", 3), saved("s2")]);

    await h.run();

    const waiting = h.updates.filter((update) => update.phase === "waiting");
    expect(waiting.map((update) => update.waitSeconds)).toEqual([3, 2, 1]);
    expect(waiting[0].currentTitle).toBe("Paper s2");
  });

  it("counts partial reads, so the student knows which cards to check", async () => {
    const h = harness([saved("s1", true), saved("s2"), saved("s3", true)]);

    expect((await h.run()).partialReads).toBe(2);
  });

  it("moves past a skipped source and does not ask for it again", async () => {
    const h = harness([
      { status: "skipped", sourceId: "s1", title: "Paper s1", message: "Too large.", remaining: 1 },
      saved("s2"),
    ]);

    const result = await h.run();

    expect(h.calls[1]).toEqual(["s1"]);
    expect(result.skipped).toEqual([{ title: "Paper s1", message: "Too large." }]);
    expect(result.completed).toBe(1);
  });

  it("stops when the server says every card would fail the same way", async () => {
    const h = harness([saved("s1"), { status: "stopped", message: "You have used your daily AI allowance." }]);

    const result = await h.run();

    expect(result.completed).toBe(1);
    expect(result.stoppedReason).toMatch(/daily AI allowance/);
  });

  it("carries an out-of-credits stop into the progress, and no kind otherwise", async () => {
    const out = await harness([
      saved("s1"),
      { status: "stopped", message: "Out.", reason: "out-of-credits" },
    ]).run();
    expect(out.stoppedKind).toBe("out-of-credits");
    expect(out.completed).toBe(1);

    const other = await harness([{ status: "stopped", message: "Broken." }]).run();
    expect(other.stoppedKind).toBeUndefined();
  });

  it("gives up on a limit that keeps not reopening", async () => {
    const steps = Array.from({ length: MAX_WAITS_PER_SOURCE + 1 }, () => wait("s1", 1));
    const h = harness(steps);

    const result = await h.run();

    expect(result.stoppedReason).toBeTruthy();
    expect(h.calls).toHaveLength(MAX_WAITS_PER_SOURCE + 1);
  });

  it("stops during a countdown when the student presses Stop", async () => {
    const h = harness([wait("s1", 30), saved("s1")], 2);

    const result = await h.run();

    expect(result.cancelled).toBe(true);
    // Stopped mid-wait: the retry was never sent.
    expect(h.calls).toHaveLength(1);
  });

  it("keeps what finished when the connection drops", async () => {
    const generateNext = vi
      .fn()
      .mockResolvedValueOnce(saved("s1"))
      .mockRejectedValueOnce(new TypeError("Failed to fetch"));

    const result = await runCardBatch({
      generateNext,
      sleep: async () => undefined,
      onProgress: () => undefined,
      shouldStop: () => false,
    });

    expect(result.completed).toBe(1);
    expect(result.stoppedReason).toMatch(/connection/i);
  });
});
