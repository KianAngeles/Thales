import { beforeEach, describe, expect, it, vi } from "vitest";
import { ResearchLevel, ResearchPaperType, ResearchPhase, UsageFeature } from "@prisma/client";

// The action boundary: metering, refusals, and ownership.
//
// §2 obligation 6 says every AI call goes through runMetered, gated *before*
// anything is generated. The tests that prove it are the negative ones — a
// refusal that still spends a request is a bug the error message hides.

const mocks = vi.hoisted(() => ({
  requireUser: vi.fn(),
  revalidatePath: vi.fn(),
  readOwnedProject: vi.fn(),
  saveQuestion: vi.fn(),
  saveTopic: vi.fn(),
  saveCoachRun: vi.fn(),
  clearCoachRun: vi.fn(),
  runQuestionCoach: vi.fn(),
  runMetered: vi.fn(),
  isAnyChatProviderConfigured: vi.fn(),
  readPreferences: vi.fn(),
  estimatePromptGeneration: vi.fn(),
  coachRequestSize: vi.fn(),
}));

vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidatePath }));
vi.mock("@/src/lib/db/client", () => ({ prisma: {} }));
vi.mock("@/src/server/auth/session", () => ({
  requireOnboardedAppUser: mocks.requireUser,
}));
vi.mock("@/src/features/research/server/projects", () => ({
  readOwnedProject: mocks.readOwnedProject,
  saveQuestion: mocks.saveQuestion,
  saveTopic: mocks.saveTopic,
  saveCoachRun: mocks.saveCoachRun,
  clearCoachRun: mocks.clearCoachRun,
}));
// A plain factory, not importActual: the real module imports the provider
// chain, which reads the server env at load. The action does not branch on
// the coach error type — the message on the error is what a student reads —
// so the class it needs comes from the domain module instead.
vi.mock("@/src/features/research/server/question-coach", () => ({
  runQuestionCoach: mocks.runQuestionCoach,
  coachRequestSize: mocks.coachRequestSize,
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
import { FabricatedCitationError } from "@/src/features/research/domain/question";
import {
  discardCoachRunAction,
  runQuestionCoachAction,
  saveQuestionAction,
} from "@/src/features/research/actions/question";

const project = {
  id: "p1",
  field: "Education",
  paperType: ResearchPaperType.THESIS,
  level: ResearchLevel.UNDERGRADUATE,
  phase: ResearchPhase.QUESTION,
};

const coachResult = {
  value: {
    critique: "Too broad.",
    candidates: [
      { question: "Q1?", tradeOff: "t", feasibility: "STRONG" as const },
      { question: "Q2?", tradeOff: "t", feasibility: "MODERATE" as const },
      { question: "Q3?", tradeOff: "t", feasibility: "WEAK" as const },
    ],
    warnings: [],
  },
  provider: "GROQ" as const,
  model: "groq-test",
};

function coachForm(overrides: Record<string, string> = {}) {
  const form = new FormData();
  form.set("projectId", "p1");
  form.set("topic", "Teacher workload and burnout");
  form.set("quotedCredits", "1");
  for (const [key, value] of Object.entries(overrides)) {
    form.set(key, value);
  }
  return form;
}

beforeEach(() => {
  for (const mock of Object.values(mocks)) {
    mock.mockReset();
  }
  mocks.requireUser.mockResolvedValue({ id: "user-1", timeZone: "Asia/Manila" });
  mocks.readOwnedProject.mockResolvedValue(project);
  mocks.isAnyChatProviderConfigured.mockReturnValue(true);
  mocks.readPreferences.mockResolvedValue({ preferredProvider: "GEMINI" });
  mocks.coachRequestSize.mockReturnValue({ promptChars: 3_000, maxOutputTokens: 4_096 });
  mocks.estimatePromptGeneration.mockReturnValue({ credits: 1 });
  mocks.saveTopic.mockResolvedValue(true);
  mocks.saveCoachRun.mockResolvedValue(true);
  mocks.clearCoachRun.mockResolvedValue(true);
  mocks.saveQuestion.mockResolvedValue(true);
  mocks.runQuestionCoach.mockResolvedValue(coachResult);
  // Pass-through by default, wrapped the way the real runMetered wraps it:
  // it returns { value, usage }, and a mock that handed the callback result
  // back bare would let the action read a shape production never sees. The
  // gating itself is exercised in test/usage-meter.test.ts.
  mocks.runMetered.mockImplementation(async (_options: unknown, run: () => unknown) => ({
    value: await run(),
    usage: {},
  }));
});

describe("running the coach", () => {
  it("meters the call as RESEARCH_WRITING", async () => {
    await runQuestionCoachAction({}, coachForm());

    expect(mocks.runMetered).toHaveBeenCalledTimes(1);
    expect(mocks.runMetered.mock.calls[0][0]).toEqual(
      expect.objectContaining({
        userId: "user-1",
        feature: UsageFeature.RESEARCH_WRITING,
      }),
    );
  });

  it("holds for the prompt the coach sends, not a flat guess (#101)", async () => {
    // The hold used to be `estimateGeneration({ documents: [] })`, a flat
    // 1,200-character prompt, and RESEARCH_WRITING settled above its hold on
    // every run measured. It is sized from the input the run is given, with
    // the longest topic allowed so the shown price holds for any topic.
    await runQuestionCoachAction({}, coachForm());

    const [coachInput] = mocks.runQuestionCoach.mock.calls[0];
    expect(mocks.coachRequestSize).toHaveBeenCalledWith({ ...coachInput, topic: "x".repeat(500) });
    expect(mocks.estimatePromptGeneration).toHaveBeenCalledWith({
      promptChars: 3_000,
      maxOutputTokens: 4_096,
    });
    expect(mocks.runMetered.mock.calls[0][0].estimate).toEqual({ credits: 1 });
  });

  it("gates the meter around the generation rather than beside it", async () => {
    // The generation must happen *inside* the metered callback. Called next to
    // it, the allowance would be checked while the request was already away.
    mocks.runMetered.mockImplementation(async () => {
      throw new Error("allowance check ran, generation must not have");
    });

    await runQuestionCoachAction({}, coachForm());

    expect(mocks.runQuestionCoach).not.toHaveBeenCalled();
  });

  it("returns the coach result and the provider that answered", async () => {
    const state = await runQuestionCoachAction({}, coachForm());

    expect(state.result?.candidates).toHaveLength(3);
    expect(state.provider).toBe("GROQ");
    expect(state.model).toBe("groq-test");
  });

  it("remembers the topic so a reload does not blank the box", async () => {
    await runQuestionCoachAction({}, coachForm());

    expect(mocks.saveTopic).toHaveBeenCalledWith(
      "user-1",
      "p1",
      "Teacher workload and burnout",
    );
  });
});

describe("keeping the run across a reload", () => {
  it("persists the output with the topic it was generated for", async () => {
    // A run spends one of eighteen daily Gemini requests. Losing it to a
    // refresh costs the student allowance, not just convenience.
    await runQuestionCoachAction({}, coachForm());

    expect(mocks.saveCoachRun).toHaveBeenCalledWith(
      "user-1",
      "p1",
      expect.objectContaining({
        topic: "Teacher workload and burnout",
        critique: coachResult.value.critique,
      }),
    );
  });

  it("persists nothing when the run failed", async () => {
    // There is no output to keep, and writing a timestamp without one would
    // leave a half-run the reader has to have an opinion about.
    mocks.runQuestionCoach.mockRejectedValue(new Error("provider down"));

    await runQuestionCoachAction({}, coachForm());

    expect(mocks.saveCoachRun).not.toHaveBeenCalled();
  });

  it("shows the fresh run even if persisting it failed", async () => {
    // A failed write loses the reload, which is bad; refusing to render what
    // was already generated is worse.
    mocks.saveCoachRun.mockRejectedValue(new Error("write failed"));

    const state = await runQuestionCoachAction({}, coachForm());

    expect(state.result?.candidates).toHaveLength(3);
  });

  it("gives no answer, for free, when the project was deleted meanwhile", async () => {
    // Shown anyway, the coach could be used again and again without paying.
    mocks.saveCoachRun.mockResolvedValue(false);
    let ended = "";
    mocks.runMetered.mockImplementation(async (options: { waiveOnFailure?: boolean }, run: () => unknown) => {
      try {
        return { value: await run(), usage: {} };
      } catch (error) {
        ended = options.waiveOnFailure ? "free" : "charged";
        throw error;
      }
    });

    expect(await runQuestionCoachAction({}, coachForm())).toEqual({
      topic: "Teacher workload and burnout", message: "That project could not be found.",
    });
    expect(ended).toBe("free");
  });
});

describe("discarding a run", () => {
  function discardForm(projectId = "p1") {
    const form = new FormData();
    form.set("projectId", projectId);
    return form;
  }

  it("clears the run and refreshes the workspace", async () => {
    await discardCoachRunAction({}, discardForm());

    expect(mocks.clearCoachRun).toHaveBeenCalledWith("user-1", "p1");
    expect(mocks.revalidatePath).toHaveBeenCalledWith("/research/p1");
  });

  it("refuses a project that is not the caller’s", async () => {
    mocks.readOwnedProject.mockResolvedValue(null);

    const state = await discardCoachRunAction({}, discardForm());

    expect(state.message).toBeTruthy();
    expect(mocks.clearCoachRun).not.toHaveBeenCalled();
  });
});

describe("refusals that must not reach a provider", () => {
  it("refuses with no provider configured, without generating", async () => {
    mocks.isAnyChatProviderConfigured.mockReturnValue(false);

    const state = await runQuestionCoachAction({}, coachForm());

    expect(state.message).toBe("Thales can't reach its AI right now. Nothing was saved. Please try again later.");
    expect(mocks.runQuestionCoach).not.toHaveBeenCalled();
    expect(mocks.runMetered).not.toHaveBeenCalled();
  });

  it("refuses an empty topic, without generating", async () => {
    const state = await runQuestionCoachAction({}, coachForm({ topic: "   " }));

    expect(state.fieldErrors?.topic).toBeTruthy();
    expect(mocks.runQuestionCoach).not.toHaveBeenCalled();
    expect(mocks.runMetered).not.toHaveBeenCalled();
  });

  it("refuses a project that is not the caller's, without generating", async () => {
    mocks.readOwnedProject.mockResolvedValue(null);

    const state = await runQuestionCoachAction({}, coachForm());

    expect(state.message).toBeTruthy();
    expect(mocks.runQuestionCoach).not.toHaveBeenCalled();
    expect(mocks.runMetered).not.toHaveBeenCalled();
  });

  it("keeps the typed topic on the state when it refuses", async () => {
    // §4: an honest failure "does not lose the student's typed topic".
    mocks.isAnyChatProviderConfigured.mockReturnValue(false);

    const state = await runQuestionCoachAction({}, coachForm());

    expect(state.topic).toBe("Teacher workload and burnout");
  });
});

describe("a coach failure", () => {
  it("reports the citation backstop in the coach own words", async () => {
    // The error already carries the sentence a student needs — that the run
    // was discarded and nothing was saved. Rewriting it here would drop the
    // only explanation of why an apparently fine request produced nothing.
    mocks.runQuestionCoach.mockRejectedValue(
      new FabricatedCitationError(["(Smith, 2019)"]),
    );

    const state = await runQuestionCoachAction({}, coachForm());

    expect(state.message).toBe(new FabricatedCitationError([]).message);
    expect(state.result).toBeUndefined();
    expect(mocks.saveQuestion).not.toHaveBeenCalled();
  });
});

describe("the usage limit", () => {
  it("surfaces as the form's normal message rather than a crash", async () => {
    const snapshot = {
      usedCredits: 100,
      limitCredits: 100,
      resetsAt: new Date("2026-09-05T00:00:00.000Z"),
    };
    mocks.runMetered.mockRejectedValue(
      new UsageLimitError(snapshot as never),
    );

    const state = await runQuestionCoachAction({}, coachForm());

    expect(state.message).toBeTruthy();
    expect(state.topic).toBe("Teacher workload and burnout");
  });

  it("does not throw out of the action", async () => {
    mocks.runMetered.mockRejectedValue(new UsageLimitError({} as never));

    await expect(runQuestionCoachAction({}, coachForm())).resolves.toBeDefined();
  });
});

describe("saving the question", () => {
  function saveForm(overrides: Record<string, string> = {}) {
    const form = new FormData();
    form.set("projectId", "p1");
    form.set("researchQuestion", "How does workload relate to burnout?");
    form.set("source", "manual");
    for (const [key, value] of Object.entries(overrides)) {
      form.set(key, value);
    }
    return form;
  }

  it("passes the project's current phase through so it can advance", async () => {
    await saveQuestionAction({}, saveForm());

    expect(mocks.saveQuestion).toHaveBeenCalledWith(
      "user-1",
      expect.objectContaining({ currentPhase: ResearchPhase.QUESTION }),
    );
  });

  it("rejects an empty question at the action, not only in the form", async () => {
    const state = await saveQuestionAction({}, saveForm({ researchQuestion: " " }));

    expect(state.fieldErrors?.researchQuestion).toBeTruthy();
    expect(mocks.saveQuestion).not.toHaveBeenCalled();
  });

  it("refuses a project that is not the caller's", async () => {
    mocks.readOwnedProject.mockResolvedValue(null);

    const state = await saveQuestionAction({}, saveForm());

    expect(state.message).toBeTruthy();
    expect(mocks.saveQuestion).not.toHaveBeenCalled();
  });

  it("treats an unrecognised source as a hand edit", async () => {
    // The stamp says "a human changed this". Defaulting the other way would
    // let a forged field erase the record of an edit.
    await saveQuestionAction({}, saveForm({ source: "nonsense" }));

    expect(mocks.saveQuestion).toHaveBeenCalledWith(
      "user-1",
      expect.objectContaining({ source: "manual" }),
    );
  });

  it("carries the optional lists through as parsed JSON", async () => {
    await saveQuestionAction(
      {},
      saveForm({
        subQuestions: JSON.stringify([{ question: "Sub?", rationale: "Why." }]),
        scope: JSON.stringify({ inScope: ["Region IV-A"], delimitations: [] }),
      }),
    );

    expect(mocks.saveQuestion).toHaveBeenCalledWith(
      "user-1",
      expect.objectContaining({
        subQuestions: [{ question: "Sub?", rationale: "Why." }],
        scope: { inScope: ["Region IV-A"], delimitations: [] },
      }),
    );
  });

  it("does not lose the question to a hidden field that arrived broken", async () => {
    // The lists ride in hidden JSON fields. Unreadable JSON costs the lists,
    // which are optional anyway — it must not cost the one thing the student
    // typed in the box above them.
    const state = await saveQuestionAction(
      {},
      saveForm({ scope: "{not json", variables: "<broken>" }),
    );

    expect(state.saved).toBe(true);
    expect(mocks.saveQuestion).toHaveBeenCalledWith(
      "user-1",
      expect.objectContaining({
        researchQuestion: "How does workload relate to burnout?",
        scope: { inScope: [], delimitations: [] },
      }),
    );
  });

  it("refreshes the workspace after a save", async () => {
    await saveQuestionAction({}, saveForm());

    expect(mocks.revalidatePath).toHaveBeenCalledWith("/research/p1");
  });
});

describe("which AI answered question help", () => {
  it("is saved inside the answer and returned with it", async () => {
    const state = await runQuestionCoachAction({}, coachForm());

    expect(mocks.saveCoachRun.mock.calls[0][2]).toMatchObject({ provider: "GROQ", wasBackup: true });
    expect(state).toMatchObject({ provider: "GROQ", wasBackup: true });
  });

  it("is not a backup when the student chose it", async () => {
    mocks.readPreferences.mockResolvedValue({ preferredProvider: "GROQ" });
    const state = await runQuestionCoachAction({}, coachForm());

    expect(state.wasBackup).toBe(false);
  });
});
