import { beforeEach, describe, expect, it, vi } from "vitest";
import { ProgressEventType, UsageFeature } from "@prisma/client";

// The synthesis action: the threshold refusal, metering, and ownership.
//
// The refusal tests are the ones that matter. §5 makes refusing a first-class
// outcome, and testing.md §5 wants proof the AI call is **not made** — a
// refusal that still spends a request is a bug the error message hides.

const mocks = vi.hoisted(() => ({
  requireUser: vi.fn(),
  revalidatePath: vi.fn(),
  readOwnedProject: vi.fn(),
  assembleSourcePack: vi.fn(),
  runSynthesis: vi.fn(),
  saveSynthesisArtifacts: vi.fn(),
  updateArtifactContent: vi.fn(),
  runMetered: vi.fn(),
  estimatePromptGeneration: vi.fn(),
  synthesisRequestSize: vi.fn(),
  readPreferences: vi.fn(),
  isAnyChatProviderConfigured: vi.fn(),
  recordProgressEvent: vi.fn(),
  count: vi.fn(),
}));

vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidatePath }));
vi.mock("@/src/lib/db/client", () => ({
  prisma: { researchSource: { count: mocks.count } },
}));
vi.mock("@/src/server/auth/session", () => ({
  requireOnboardedAppUser: mocks.requireUser,
}));
vi.mock("@/src/server/progress", () => ({
  recordProgressEvent: mocks.recordProgressEvent,
}));
vi.mock("@/src/features/research/server/projects", () => ({
  readOwnedProject: mocks.readOwnedProject,
}));
vi.mock("@/src/features/research/server/source-pack", () => ({
  assembleSourcePack: mocks.assembleSourcePack,
}));
vi.mock("@/src/features/research/server/synthesis", () => ({
  runSynthesis: mocks.runSynthesis,
  synthesisRequestSize: mocks.synthesisRequestSize,
}));
vi.mock("@/src/features/research/server/artifacts", () => ({
  saveSynthesisArtifacts: mocks.saveSynthesisArtifacts,
  updateArtifactContent: mocks.updateArtifactContent,
}));
vi.mock("@/src/features/study-partner/server/chain", () => ({
  isAnyChatProviderConfigured: mocks.isAnyChatProviderConfigured,
}));
vi.mock("@/src/features/settings/server/read", () => ({
  readPreferences: mocks.readPreferences,
}));
vi.mock("@/src/features/usage/domain/estimates", () => ({
  estimatePromptGeneration: mocks.estimatePromptGeneration,
}));
vi.mock("@/src/features/usage/server/meter", async () => {
  const actual = await vi.importActual<
    typeof import("@/src/features/usage/server/meter")
  >("@/src/features/usage/server/meter");

  return { ...actual, runMetered: mocks.runMetered };
});

import { UsageLimitError } from "@/src/features/usage/server/meter";
import { BareCitationError } from "@/src/features/research/server/citation-validation";
import {
  generateSynthesisAction,
  updateArtifactAction,
} from "@/src/features/research/actions/synthesis";

function packOf(count: number, excluded: Array<{ title: string; reason: string }> = []) {
  const packed = Array.from({ length: count }, (_, index) => ({
    index: index + 1,
    id: `s${index}`,
    title: `Source ${index}`,
    text: "card",
  }));

  return {
    packed,
    excluded,
    pack: { byIndex: new Map(), allowed: new Set<string>() },
    rows: [],
    sourceIds: packed.map((entry) => entry.id),
  };
}

const run = {
  themeMap: { themes: [{ name: "T", claims: [] }], unthemedSourceIds: [] },
  contradictions: { contradictions: [] },
  gapAnalysis: {
    gaps: [],
    justification: "",
    matchesResearchQuestion: true,
    mismatchExplanation: "",
  },
  provider: "GROQ" as const,
  model: "groq-test",
  degradedGrounding: false,
};

function form(overrides: Record<string, string> = {}) {
  const data = new FormData();
  data.set("projectId", "p1");
  data.set("quotedCredits", "1");
  for (const [key, value] of Object.entries(overrides)) {
    data.set(key, value);
  }
  return data;
}

beforeEach(() => {
  for (const mock of Object.values(mocks)) {
    mock.mockReset();
  }
  mocks.requireUser.mockResolvedValue({ id: "user-1", timeZone: "Asia/Manila" });
  mocks.readOwnedProject.mockResolvedValue({
    id: "p1",
    researchQuestion: "How does workload relate to burnout?",
    field: "Education",
  });
  mocks.assembleSourcePack.mockResolvedValue(packOf(5));
  mocks.isAnyChatProviderConfigured.mockReturnValue(true);
  mocks.readPreferences.mockResolvedValue({ preferredProvider: "GROQ" });
  mocks.estimatePromptGeneration.mockReturnValue({ credits: 1 });
  mocks.synthesisRequestSize.mockReturnValue({
    promptChars: 30_000,
    maxOutputTokens: 8_192,
    estimatedOutputTokens: 3_000,
  });
  mocks.runSynthesis.mockResolvedValue(run);
  mocks.saveSynthesisArtifacts.mockResolvedValue(undefined);
  mocks.recordProgressEvent.mockResolvedValue(undefined);
  mocks.count.mockResolvedValue(0);
  mocks.runMetered.mockImplementation(
    async (_options: unknown, work: () => unknown) => ({
      value: await work(),
      usage: {},
    }),
  );
});

describe("the threshold refusal", () => {
  it("makes no provider call below three qualifying sources", async () => {
    mocks.assembleSourcePack.mockResolvedValue(packOf(2));

    const state = await generateSynthesisAction({}, form());

    expect(state.message).toBeTruthy();
    expect(mocks.runSynthesis).not.toHaveBeenCalled();
    expect(mocks.runMetered).not.toHaveBeenCalled();
  });

  it("names how many qualify", async () => {
    mocks.assembleSourcePack.mockResolvedValue(packOf(2));

    const state = await generateSynthesisAction({}, form());

    expect(state.message).toContain("3");
    expect(state.message).toContain("2 of yours");
  });

  it("says none qualify rather than zero of yours", async () => {
    mocks.assembleSourcePack.mockResolvedValue(packOf(0));

    expect((await generateSynthesisAction({}, form())).message).toMatch(
      /none of yours/i,
    );
  });

  it("still names why the others did not qualify", async () => {
    // §5: excluded and named, never silently skipped.
    mocks.assembleSourcePack.mockResolvedValue(
      packOf(2, [{ title: "A scan", reason: "No readable text is held for it." }]),
    );

    const state = await generateSynthesisAction({}, form());

    expect(state.excluded).toEqual([
      { title: "A scan", reason: "No readable text is held for it." },
    ]);
  });

  it("proceeds at exactly three", async () => {
    mocks.assembleSourcePack.mockResolvedValue(packOf(3));

    await generateSynthesisAction({}, form());

    expect(mocks.runSynthesis).toHaveBeenCalledTimes(1);
  });
});

describe("refusals that must not reach a provider", () => {
  it("refuses with no provider configured", async () => {
    mocks.isAnyChatProviderConfigured.mockReturnValue(false);

    const state = await generateSynthesisAction({}, form());

    expect(state.message).toBe("Thales can't reach its AI right now. Nothing was saved. Please try again later.");
    expect(mocks.assembleSourcePack).not.toHaveBeenCalled();
    expect(mocks.runMetered).not.toHaveBeenCalled();
  });

  it("refuses a project that is not the caller's", async () => {
    mocks.readOwnedProject.mockResolvedValue(null);

    const state = await generateSynthesisAction({}, form());

    expect(state.message).toBeTruthy();
    expect(mocks.assembleSourcePack).not.toHaveBeenCalled();
    expect(mocks.runMetered).not.toHaveBeenCalled();
  });
});

describe("metering", () => {
  it("charges one run to RESEARCH_SYNTHESIS", async () => {
    await generateSynthesisAction({}, form());

    expect(mocks.runMetered).toHaveBeenCalledTimes(1);
    expect(mocks.runMetered.mock.calls[0][0]).toEqual(
      expect.objectContaining({
        userId: "user-1",
        feature: UsageFeature.RESEARCH_SYNTHESIS,
      }),
    );
  });

  it("holds for the prompt the run sends, not a flat overhead — #101", async () => {
    // `documents: []` used to price a 1,200-character prompt against a request
    // that carries the whole pack.
    mocks.estimatePromptGeneration.mockReturnValue({ credits: 180 });

    await generateSynthesisAction({}, form({ quotedCredits: "180" }));

    const sent = mocks.runSynthesis.mock.calls[0][0];

    expect(mocks.synthesisRequestSize).toHaveBeenCalledWith(sent);
    expect(mocks.estimatePromptGeneration).toHaveBeenCalledWith({
      promptChars: 30_000,
      maxOutputTokens: 8_192,
      estimatedOutputTokens: 3_000,
    });
    expect(mocks.runMetered.mock.calls[0][0].estimate).toEqual({ credits: 180 });
  });

  it("gates the meter around the generation rather than beside it", async () => {
    mocks.runMetered.mockImplementation(async () => {
      throw new Error("allowance check ran, generation must not have");
    });

    await generateSynthesisAction({}, form());

    expect(mocks.runSynthesis).not.toHaveBeenCalled();
  });

  it("surfaces a usage limit as the form's normal message", async () => {
    mocks.runMetered.mockRejectedValue(new UsageLimitError({} as never));

    const state = await generateSynthesisAction({}, form());

    expect(state.message).toBeTruthy();
    expect(mocks.saveSynthesisArtifacts).not.toHaveBeenCalled();
  });

  it("meters once for three artifacts, not once each", async () => {
    // One call, three artifacts. Splitting them would triple the cost for no
    // gain — the model needs the same pack in context for all three.
    await generateSynthesisAction({}, form());

    expect(mocks.runMetered).toHaveBeenCalledTimes(1);
    expect(mocks.runSynthesis).toHaveBeenCalledTimes(1);
    expect(mocks.saveSynthesisArtifacts.mock.calls[0][2]).toHaveLength(3);
  });
});

describe("what gets written", () => {
  it("writes themes, contradictions and the gap analysis together", async () => {
    await generateSynthesisAction({}, form());

    const kinds = mocks.saveSynthesisArtifacts.mock.calls[0][2].map(
      (write: { kind: string }) => write.kind,
    );

    expect(kinds).toEqual(["THEME_MAP", "CONTRADICTIONS", "GAP_ANALYSIS"]);
  });

  it("records the sources it was built from, for staleness", async () => {
    // The whole staleness mechanism: comparing this against the project's
    // current qualifying sources on read, with no job and no stored flag.
    await generateSynthesisAction({}, form());

    for (const write of mocks.saveSynthesisArtifacts.mock.calls[0][2]) {
      expect(write.sourceIds).toEqual(["s0", "s1", "s2", "s3", "s4"]);
    }
  });

  it("carries degraded grounding forward from the cards", async () => {
    // A synthesis is only as grounded as what it read.
    mocks.count.mockResolvedValue(2);

    await generateSynthesisAction({}, form());

    expect(mocks.runSynthesis.mock.calls[0][2]).toBe(true);
  });

  it("records a progress event", async () => {
    await generateSynthesisAction({}, form());

    expect(mocks.recordProgressEvent.mock.calls[0][1]).toEqual(
      expect.objectContaining({
        type: ProgressEventType.RESEARCH_SYNTHESIS_SAVED,
      }),
    );
  });

  it("does not fail the run when the progress row cannot be written", async () => {
    mocks.recordProgressEvent.mockRejectedValue(new Error("write failed"));

    expect((await generateSynthesisAction({}, form())).saved).toBe(true);
  });
});

describe("a fabricated citation", () => {
  it("leaves the previous artifacts untouched", async () => {
    // §8 rule 5 is all-or-nothing: a response that invented one citation has
    // no claim on being trusted for the rest, so nothing is written.
    mocks.runSynthesis.mockRejectedValue(
      new BareCitationError(["Smith (2019)"]),
    );

    const state = await generateSynthesisAction({}, form());

    expect(state.message).toBeTruthy();
    expect(mocks.saveSynthesisArtifacts).not.toHaveBeenCalled();
  });

  it("reports it in the model's own words rather than a generic failure", async () => {
    mocks.runSynthesis.mockRejectedValue(
      new BareCitationError(["Smith (2019)"]),
    );

    expect((await generateSynthesisAction({}, form())).message).toBe(
      new BareCitationError([]).message,
    );
  });
});

describe("editing an artifact", () => {
  it("is free — no meter, no provider", async () => {
    mocks.updateArtifactContent.mockResolvedValue(true);

    await updateArtifactAction(
      {},
      form({ artifactId: "a1", content: JSON.stringify({ themes: [] }) }),
    );

    expect(mocks.runMetered).not.toHaveBeenCalled();
    expect(mocks.runSynthesis).not.toHaveBeenCalled();
  });

  it("refuses an artifact that is not the caller's", async () => {
    mocks.updateArtifactContent.mockResolvedValue(false);

    const state = await updateArtifactAction(
      {},
      form({ artifactId: "a1", content: JSON.stringify({ themes: [] }) }),
    );

    expect(state.message).toBeTruthy();
  });

  it("refuses unreadable content rather than storing it", async () => {
    const state = await updateArtifactAction(
      {},
      form({ artifactId: "a1", content: "{not json" }),
    );

    expect(state.message).toBeTruthy();
    expect(mocks.updateArtifactContent).not.toHaveBeenCalled();
  });
});

describe("which AI wrote the synthesis", () => {
  const saved = () => mocks.saveSynthesisArtifacts.mock.calls[0][2];

  it("saves all three as a backup's when the student had chosen another AI", async () => {
    mocks.readPreferences.mockResolvedValue({ preferredProvider: "GEMINI" });
    await generateSynthesisAction({}, form());
    expect(saved().map((write: { wasBackup: boolean }) => write.wasBackup)).toEqual([true, true, true]);
  });

  it("saves them as not a backup's when the chosen AI answered", async () => {
    await generateSynthesisAction({}, form());
    expect(saved().map((write: { wasBackup: boolean }) => write.wasBackup)).toEqual([false, false, false]);
  });
});
