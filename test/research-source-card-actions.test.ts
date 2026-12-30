import { beforeEach, describe, expect, it, vi } from "vitest";
import { DocumentExtractionStatus, UsageFeature } from "@prisma/client";

// The card actions: metering, ownership, and the cost the opt-in states.
//
// §2 obligation 6 — every AI call goes through runMetered, gated before
// anything is generated. As with the coach, the tests that prove it are the
// negative ones: a refusal that still spends a request is a bug the error
// message hides.

const mocks = vi.hoisted(() => ({
  requireUser: vi.fn(),
  revalidatePath: vi.fn(),
  readOwnedSource: vi.fn(),
  readOwnedProject: vi.fn(),
  saveSourceCard: vi.fn(),
  generateSourceCardFromText: vi.fn(),
  generateSourceCardFromPdf: vi.fn(),
  runMetered: vi.fn(),
  estimateGeneration: vi.fn(),
  readPreferences: vi.fn(),
  isAnyChatProviderConfigured: vi.fn(),
  isGeminiConfigured: vi.fn(),
  buildDocumentGroundingContext: vi.fn(),
  createServerSupabaseClient: vi.fn(),
}));

vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidatePath }));
vi.mock("@/src/lib/db/client", () => ({ prisma: {} }));
vi.mock("@/src/server/auth/session", () => ({
  requireOnboardedAppUser: mocks.requireUser,
}));
vi.mock("@/src/features/research/server/sources", () => ({
  readOwnedSource: mocks.readOwnedSource,
  saveSourceCard: mocks.saveSourceCard,
}));
vi.mock("@/src/features/research/server/projects", () => ({
  readOwnedProject: mocks.readOwnedProject,
}));
vi.mock("@/src/features/research/server/source-cards", () => ({
  generateSourceCardFromText: mocks.generateSourceCardFromText,
  generateSourceCardFromPdf: mocks.generateSourceCardFromPdf,
}));
vi.mock("@/src/features/study-partner/server/chain", () => ({
  isAnyChatProviderConfigured: mocks.isAnyChatProviderConfigured,
}));
vi.mock("@/src/lib/ai/gemini/client", () => ({
  isGeminiConfigured: mocks.isGeminiConfigured,
}));
vi.mock("@/src/features/settings/server/read", () => ({
  readPreferences: mocks.readPreferences,
}));
vi.mock("@/src/features/usage/domain/estimates", () => ({
  estimateGeneration: mocks.estimateGeneration,
}));
vi.mock("@/src/features/documents/server/grounding", () => ({
  buildDocumentGroundingContext: mocks.buildDocumentGroundingContext,
  documentGroundingSelect: {},
}));
vi.mock("@/src/lib/supabase/server", () => ({
  createServerSupabaseClient: mocks.createServerSupabaseClient,
}));
vi.mock("@/src/features/usage/server/meter", async () => {
  const actual = await vi.importActual<
    typeof import("@/src/features/usage/server/meter")
  >("@/src/features/usage/server/meter");

  return { ...actual, runMetered: mocks.runMetered };
});

import { UsageLimitError } from "@/src/features/usage/server/meter";
import {
  generateSourceCardAction,
  generateSourceCardFromPdfAction,
} from "@/src/features/research/actions/source-cards";

const source = {
  id: "s1",
  projectId: "p1",
  title: "Teacher workload and burnout",
  documentId: "d1",
  sourceCard: null,
  cardGeneratedAt: null,
  cardEditedAt: null,
  document: {
    id: "d1",
    extractionStatus: DocumentExtractionStatus.READY,
    extractedText: "x".repeat(4000),
  },
};

const run = {
  value: {
    objective: "Whether workload predicts burnout.",
    method: {
      design: "Survey",
      sample: "412",
      instrument: "MBI",
      setting: "IV-A",
      yearOfData: "2019",
    },
    findings: [{ claim: "It correlated.", pageRef: "p. 12" }],
    limitations: [],
    relevanceToQuestion: "",
  },
  provider: "GROQ" as const,
  model: "groq-test",
  degradedGrounding: true,
};

function form(overrides: Record<string, string> = {}) {
  const data = new FormData();
  data.set("sourceId", "s1");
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
  mocks.readOwnedSource.mockResolvedValue(source);
  mocks.readOwnedProject.mockResolvedValue({ id: "p1", researchQuestion: null, field: null });
  mocks.isAnyChatProviderConfigured.mockReturnValue(true);
  mocks.isGeminiConfigured.mockReturnValue(true);
  mocks.readPreferences.mockResolvedValue({ preferredProvider: "GROQ" });
  mocks.estimateGeneration.mockReturnValue({ credits: 1 });
  mocks.saveSourceCard.mockResolvedValue("saved");
  mocks.generateSourceCardFromText.mockResolvedValue(run);
  mocks.generateSourceCardFromPdf.mockResolvedValue({
    ...run,
    provider: "GEMINI",
    degradedGrounding: false,
  });
  mocks.createServerSupabaseClient.mockResolvedValue({});
  mocks.buildDocumentGroundingContext.mockResolvedValue({
    file: { mimeType: "application/pdf", dataBase64: "JVBERi0=" },
  });
  mocks.runMetered.mockImplementation(
    async (_options: unknown, work: () => unknown) => ({
      value: await work(),
      usage: {},
    }),
  );
});

describe("metering", () => {
  it("charges one card to RESEARCH_SOURCE_CARD", async () => {
    await generateSourceCardAction({}, form());

    expect(mocks.runMetered).toHaveBeenCalledTimes(1);
    expect(mocks.runMetered.mock.calls[0][0]).toEqual(
      expect.objectContaining({
        userId: "user-1",
        feature: UsageFeature.RESEARCH_SOURCE_CARD,
      }),
    );
  });

  it("gates the meter around the generation rather than beside it", async () => {
    mocks.runMetered.mockImplementation(async () => {
      throw new Error("allowance check ran, generation must not have");
    });

    await generateSourceCardAction({}, form());

    expect(mocks.generateSourceCardFromText).not.toHaveBeenCalled();
  });

  it("meters the direct read the same way", async () => {
    // One call per card, whichever path produced it. The batch action in
    // R2-18 is this action many times, which is what lets a mid-batch limit
    // stop cleanly with the finished cards kept.
    mocks.readOwnedSource.mockResolvedValue({
      ...source,
      document: {
        ...source.document,
        extractionStatus: DocumentExtractionStatus.INSUFFICIENT,
        extractedText: "",
      },
    });

    await generateSourceCardFromPdfAction({}, form({ confirmed: "true" }));

    expect(mocks.runMetered.mock.calls[0][0]).toEqual(
      expect.objectContaining({ feature: UsageFeature.RESEARCH_SOURCE_CARD }),
    );
  });
});

describe("the usage limit", () => {
  it("surfaces as the form's normal message rather than a crash", async () => {
    mocks.runMetered.mockRejectedValue(
      new UsageLimitError({
        usedCredits: 100,
        limitCredits: 100,
        resetsAt: new Date("2026-09-06T00:00:00.000Z"),
      } as never),
    );

    const state = await generateSourceCardAction({}, form());

    expect(state.message).toBeTruthy();
    expect(mocks.saveSourceCard).not.toHaveBeenCalled();
  });

  it("does not throw out of the action", async () => {
    mocks.runMetered.mockRejectedValue(new UsageLimitError({} as never));

    await expect(generateSourceCardAction({}, form())).resolves.toBeDefined();
  });
});

describe("refusals that must not reach a provider", () => {
  it("refuses a source that is not the caller's", async () => {
    mocks.readOwnedSource.mockResolvedValue(null);

    const state = await generateSourceCardAction({}, form());

    expect(state.message).toBeTruthy();
    expect(mocks.runMetered).not.toHaveBeenCalled();
    expect(mocks.generateSourceCardFromText).not.toHaveBeenCalled();
  });

  it("refuses when no provider is configured", async () => {
    mocks.isAnyChatProviderConfigured.mockReturnValue(false);

    const state = await generateSourceCardAction({}, form());

    expect(state.message).toBe("Thales can't reach its AI right now. Nothing was saved. Please try again later.");
    expect(mocks.runMetered).not.toHaveBeenCalled();
  });

  it("refuses a scanned source on the default path, unmetered", async () => {
    // The blocker is known before anything is generated, so the allowance is
    // never touched to discover it.
    mocks.readOwnedSource.mockResolvedValue({
      ...source,
      document: {
        ...source.document,
        extractionStatus: DocumentExtractionStatus.INSUFFICIENT,
        extractedText: "",
      },
    });

    const state = await generateSourceCardAction({}, form());

    expect(state.message).toBeTruthy();
    expect(mocks.runMetered).not.toHaveBeenCalled();
    expect(mocks.generateSourceCardFromText).not.toHaveBeenCalled();
  });
});

describe("the card is cached, and never regenerated implicitly", () => {
  it("stores the card with the provider that wrote it", async () => {
    await generateSourceCardAction({}, form());

    expect(mocks.saveSourceCard).toHaveBeenCalledWith(
      "user-1",
      "s1",
      expect.objectContaining({
        provider: "GROQ",
        model: "groq-test",
        degradedGrounding: true,
      }),
      source,
    );
  });

  it("refuses to overwrite an existing card unless asked", async () => {
    // "Cards are cached forever and never regenerated implicitly." A second
    // press that silently rewrote the card would also silently spend a second
    // generation and discard any hand-edit.
    mocks.readOwnedSource.mockResolvedValue({
      ...source,
      sourceCard: { objective: "Already here." },
    });

    const state = await generateSourceCardAction({}, form());

    expect(state.message).toBeTruthy();
    expect(mocks.runMetered).not.toHaveBeenCalled();
  });

  it("regenerates when the student says so explicitly", async () => {
    mocks.readOwnedSource.mockResolvedValue({
      ...source,
      sourceCard: { objective: "Already here." },
    });

    await generateSourceCardAction({}, form({ regenerate: "true", cardVersion: "none-none" }));

    expect(mocks.runMetered).toHaveBeenCalledTimes(1);
  });

  it("refreshes the source detail after a save", async () => {
    await generateSourceCardAction({}, form());

    expect(mocks.revalidatePath).toHaveBeenCalledWith("/research/p1");
  });
});

describe("the Gemini opt-in states its cost first", () => {
  beforeEach(() => {
    mocks.readOwnedSource.mockResolvedValue({
      ...source,
      document: {
        ...source.document,
        extractionStatus: DocumentExtractionStatus.INSUFFICIENT,
        extractedText: "",
      },
    });
  });

  it("does nothing but state the cost when unconfirmed", async () => {
    // Property 4: this is asked-for work and may spend a Gemini request —
    // but the student is told it will before it does, not after.
    const state = await generateSourceCardFromPdfAction({}, form());

    expect(state.confirmationRequired).toBe(true);
    expect(state.message).toMatch(/Google AI/);
    expect(mocks.runMetered).not.toHaveBeenCalled();
    expect(mocks.generateSourceCardFromPdf).not.toHaveBeenCalled();
  });

  it("proceeds once confirmed", async () => {
    await generateSourceCardFromPdfAction({}, form({ confirmed: "true" }));

    expect(mocks.generateSourceCardFromPdf).toHaveBeenCalledTimes(1);
  });

  it("refuses when Gemini is not configured, before asking for confirmation", async () => {
    mocks.isGeminiConfigured.mockReturnValue(false);

    const state = await generateSourceCardFromPdfAction({}, form());

    expect(state.confirmationRequired).toBeFalsy();
    expect(state.message).toBe("Thales can't reach its AI right now. Nothing was saved. Please try again later.");
    expect(mocks.generateSourceCardFromPdf).not.toHaveBeenCalled();
  });

  it("refuses for a source whose extraction was fine", async () => {
    mocks.readOwnedSource.mockResolvedValue(source);

    const state = await generateSourceCardFromPdfAction(
      {},
      form({ confirmed: "true" }),
    );

    expect(state.message).toBe("This PDF extracted cleanly, so its card can be built from text without spending a Google AI request. Use the ordinary card action.");
    expect(mocks.runMetered).not.toHaveBeenCalled();
    expect(mocks.generateSourceCardFromPdf).not.toHaveBeenCalled();
  });

  it("says Google AI, like the page, when the read fails", async () => {
    mocks.generateSourceCardFromPdf.mockRejectedValue(new Error("internal"));
    vi.spyOn(console, "error").mockImplementation(() => {});

    const state = await generateSourceCardFromPdfAction({}, form({ confirmed: "true" }));

    expect(state.message).toMatch(/^Google AI could not read this PDF\. Nothing was saved\./);
  });

  it("records the card as not degraded, because Gemini read the file", async () => {
    await generateSourceCardFromPdfAction({}, form({ confirmed: "true" }));

    expect(mocks.saveSourceCard).toHaveBeenCalledWith(
      "user-1",
      "s1",
      expect.objectContaining({ provider: "GEMINI", degradedGrounding: false }),
      expect.objectContaining({ id: "s1", cardGeneratedAt: null, cardEditedAt: null }),
    );
  });
});
