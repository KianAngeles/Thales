import { DocumentExtractionStatus, ResearchLevel, ResearchPaperType } from "@prisma/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// What a student reads when every AI fails, and what only the log says.
//
// The real chains and provider clients run here. Only the network, the meter
// and the database are doubles, so each message below is the one that would
// reach the page.

const mocks = vi.hoisted(() => ({
  env: {} as Record<string, string | undefined>,
  findPreference: vi.fn(),
}));

vi.mock("@/src/lib/config/env", () => ({ env: Object.assign(mocks.env, { geminiApiKey: "gemini-test", groqApiKey: "groq-test", openrouterApiKey: "or-test" }) }));
vi.mock("@/src/lib/config/public-env", () => ({ publicEnv: {} }));
vi.mock("@/src/lib/db/client", () => ({ prisma: { userPreference: { findUnique: mocks.findPreference } } }));
vi.mock("@/src/server/auth/session", () => ({ getOptionalOnboardedAppUser: vi.fn() }));
vi.mock("@/src/features/usage/server/meter", () => ({ recordProviderUsage: vi.fn(), isUsageLimitError: () => false }));

import { runQuestionCoach } from "@/src/features/research/server/question-coach";
import { generateSourceCardFromPdf } from "@/src/features/research/server/source-cards";
import { readPreferences } from "@/src/features/settings/server/read";
import { streamStudyPartnerReply } from "@/src/features/study-partner/server/chain";
import type { AiDocumentContext } from "@/src/lib/ai/grounding/fallback";
import { generateFlashcardsWithFallback, generateQuizWithFallback, generateSummaryWithFallback } from "@/src/lib/ai/pipelines/document-generation";
import { ProviderChainError } from "@/src/lib/ai/provider-errors";
import { getOpenRouterProvider } from "@/src/lib/ai/providers/index";
import { nextProviderLabel } from "@/src/lib/ai/turn-attempts";
import { getErrorMessage } from "@/src/lib/errors";

const BUSY_UNKNOWN = "Thales is busy right now. Nothing was saved. Please come back in a little while.";
const UNREACHABLE = "Thales can't reach its AI right now. Nothing was saved. Please try again later.";
const TOO_LARGE = "This is too much for Thales to read in one go. Nothing was saved, and waiting won't help. Try a shorter document or fewer papers.";
const INTERNALS = /Gemini|Groq|OpenRouter|token|tier|API|key|model|limit|quota/i;

type Reply = { status: number; message: string; retryAfter?: string; details?: unknown };

const badGeminiKey: Reply = { status: 400, message: "API key not valid. Please pass a valid API key.", details: [{ reason: "API_KEY_INVALID" }] };
const retiredModel: Reply = { status: 404, message: "The model does not exist or you do not have access to it." };
const wait = (seconds: number): Reply => ({ status: 429, message: "Rate limit reached.", retryAfter: String(seconds) });
const noAnswer: Reply = { status: 503, message: "Service Unavailable" };
const tooLarge: Reply = { status: 413, message: "Request too large: Limit 8000, Requested 9332" };

const fetchMock = vi.fn();
const askedHosts = () => fetchMock.mock.calls.map(([url]) => new URL(String(url)).host);
let logged: string[] = [];

function answers(gemini: Reply, groq: Reply, openRouter: Reply = noAnswer) {
  fetchMock.mockImplementation(async (url: string) => {
    const reply = url.includes("googleapis") ? gemini : url.includes("groq") ? groq : openRouter;
    return Response.json(
      { error: { message: reply.message, details: reply.details } },
      { status: reply.status, headers: reply.retryAfter ? { "retry-after": reply.retryAfter } : {} },
    );
  });
}

function document(overrides: Partial<AiDocumentContext> = {}): AiDocumentContext {
  return {
    title: "Paper", notes: "Sleep fell as screen time rose.", hasPdfSource: false,
    extractionStatus: DocumentExtractionStatus.READY, extractedText: "", ...overrides,
  };
}

const scanned = () => document({
  title: "Scan", notes: "", hasPdfSource: true, extractionStatus: DocumentExtractionStatus.INSUFFICIENT,
  file: { mimeType: "application/pdf", dataBase64: "JVBERi0=" },
});

/** What the page would show. A plain Error comes out as the generic fallback. */
async function shown(work: () => Promise<unknown>) {
  try {
    await work();
  } catch (error) {
    return getErrorMessage(error, "GENERIC FALLBACK");
  }
  throw new Error("expected every AI to fail");
}

const summary = () => shown(() => generateSummaryWithFallback(document()));
const chat = (doc?: AiDocumentContext) => shown(async () => {
  for await (const event of streamStudyPartnerReply({ message: "Why?", history: [], document: doc } as never)) void event;
});
const coach = () => shown(() => runQuestionCoach({
  topic: "Sleep", field: null, paperType: Object.values(ResearchPaperType)[0], level: Object.values(ResearchLevel)[0],
}));

beforeEach(() => {
  delete mocks.env.openrouterChatModel;
  delete mocks.env.openrouterStructuredModel;
  logged = [];
  for (const level of ["warn", "error"] as const) {
    vi.spyOn(console, level).mockImplementation((...parts: unknown[]) => { logged.push(parts.map(String).join(" ")); });
  }
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
  fetchMock.mockReset();
});

describe("when every AI is out of free use, or did not answer", () => {
  it.each([
    [38, "about 1 minute"],
    [20 * 60, "about 20 minutes"],
    [89 * 60, "about 89 minutes"],
  ])("says when to come back after a wait of %i seconds", async (seconds, when) => {
    answers(badGeminiKey, wait(seconds));
    expect(await summary()).toBe(`Thales is busy right now. Nothing was saved. Come back in ${when}.`);
  });

  it.each([
    [90 * 60, "about 2 hours"],
    [5 * 3600, "about 5 hours"],
    [5 * 3600 + 600, "about 6 hours"],
  ])("says the free AI is used up after a wait of %i seconds", async (seconds, when) => {
    answers(badGeminiKey, wait(seconds));
    expect(await summary()).toBe(`Thales has used up its free AI for now. Nothing was saved. Come back in ${when}.`);
  });

  it("gives no time when nobody said how long", async () => {
    answers(noAnswer, noAnswer);
    expect(await summary()).toBe(BUSY_UNKNOWN);
  });

  it("does not send a student away for hours when another AI only failed to answer", async () => {
    answers(noAnswer, wait(5 * 3600));
    expect(await summary()).toBe(BUSY_UNKNOWN);
  });

  it("uses the soonest wait", async () => {
    answers(wait(5 * 3600), wait(20 * 60));
    expect(await summary()).toContain("Come back in about 20 minutes.");
  });

  it("does not blame the size when waiting for another AI would work", async () => {
    answers(wait(20 * 60), tooLarge);
    expect(await summary()).toContain("Come back in about 20 minutes.");
  });

  it("says so in plain words when it is too large, because waiting won't fix that", async () => {
    answers(badGeminiKey, tooLarge);
    expect(await summary()).toBe(TOO_LARGE);
  });

  it.each([
    ["a summary", summary],
    ["flashcards", () => shown(() => generateFlashcardsWithFallback(document(), 8))],
    ["a quiz", () => shown(() => generateQuizWithFallback(document()))],
    ["a chat", () => chat()],
    ["the question coach", coach],
    ["a scanned PDF summary", () => shown(() => generateSummaryWithFallback(scanned()))],
    ["a chat on a scanned PDF", () => chat(scanned())],
    ["a card read from the PDF", () => shown(() => generateSourceCardFromPdf({
      title: "Scan", extractedText: "", extractionStatus: DocumentExtractionStatus.INSUFFICIENT,
      researchQuestion: null, field: null, file: { mimeType: "application/pdf", dataBase64: "JVBERi0=" },
    }))],
  ])("shows it for %s, and keeps the reason in the log", async (_what, run) => {
    answers(wait(20 * 60), wait(30 * 60));
    const message = await run();

    expect(message).toBe("Thales is busy right now. Nothing was saved. Come back in about 20 minutes.");
    expect(message).not.toMatch(INTERNALS);
    expect(logged.join("\n")).toMatch(/provider failures: .*Gemini \[rate_limited 429\]: Rate limit reached/);
  });
});

describe("when Gemini refuses", () => {
  const quota = (quotaId: string): Reply => ({
    status: 429,
    message: "You exceeded your current quota, please check your plan and billing details. Please retry in 38.2s.",
    details: [{ violations: [{ quotaId }] }],
  });

  it("reads the wait in its message", async () => {
    answers(quota("GenerateRequestsPerMinutePerProjectPerModel-FreeTier"), retiredModel);
    expect(await summary()).toContain("Come back in about 1 minute.");
  });

  it("waits for midnight in California when the day's requests are gone, whatever the message says", async () => {
    // 19:00 in Los Angeles, five hours before Google resets a daily quota.
    vi.useFakeTimers({ now: new Date("2026-12-24T03:00:00Z"), toFake: ["Date"] });
    answers(quota("GenerateRequestsPerDayPerProjectPerModel-FreeTier"), retiredModel);
    expect(await summary()).toBe("Thales has used up its free AI for now. Nothing was saved. Come back in about 5 hours.");
  });
});

describe("when only a retired model or a bad key is to blame", () => {
  it.each([["a summary", summary], ["a chat", () => chat()], ["the question coach", coach]])(
    "says Thales can't reach its AI for %s, and logs why", async (_what, run) => {
      answers(badGeminiKey, retiredModel);

      expect(await run()).toBe(UNREACHABLE);
      expect(logged.join("\n")).toMatch(/Gemini \[auth 400\]: API key not valid/);
      expect(logged.join("\n")).toMatch(/Groq \[model_unavailable 404\]: The model does not exist/);
    },
  );

  it("never logs a key a provider quoted back", async () => {
    const key = "AIza" + "x".repeat(35);
    answers({ status: 403, message: `Consumer 'api_key:${key}' has been suspended.` }, retiredModel);

    await summary();
    expect(logged.join("\n")).toContain("has been suspended");
    expect(logged.join("\n")).not.toContain(key);
  });

  it("still stops a batch, because every card would fail the same way", async () => {
    answers(badGeminiKey, retiredModel);
    const error = await generateSummaryWithFallback(document()).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(ProviderChainError);
    expect(error).toMatchObject({ misconfigured: true, transient: false });
  });
});

describe("OpenRouter", () => {
  it("is off with only a key, and is never asked", async () => {
    answers(noAnswer, noAnswer);
    await summary();

    expect(getOpenRouterProvider()).toBeNull();
    expect(new Set(askedHosts())).toEqual(new Set(["generativelanguage.googleapis.com", "api.groq.com"]));
  });

  it.each([
    [{ openrouterChatModel: "chat/model" }, "chat/model", "chat/model"],
    [{ openrouterStructuredModel: "json/model" }, "json/model", "json/model"],
    [{ openrouterChatModel: "chat/model", openrouterStructuredModel: "json/model" }, "chat/model", "json/model"],
  ])("is on once a model is set: %o", (set, model, structuredModel) => {
    Object.assign(mocks.env, set);
    expect(getOpenRouterProvider()).toMatchObject({ model, structuredModel });
  });

  it("stays off when the setting is blank", () => {
    mocks.env.openrouterChatModel = "  ";
    expect(getOpenRouterProvider()).toBeNull();
  });

  it("gives a student who chose it the normal order while it is off", async () => {
    mocks.findPreference.mockResolvedValue({ preferredProvider: "OPENROUTER" });
    const { preferredProvider } = await readPreferences("student-off");

    // GEMINI is what everyone starts with, so replies aren't marked as a backup.
    expect(preferredProvider).toBe("GEMINI");
    expect(nextProviderLabel(preferredProvider)).toBe("Groq");
  });

  it("honours the choice again once it is back on", async () => {
    mocks.env.openrouterChatModel = "chat/model";
    mocks.findPreference.mockResolvedValue({ preferredProvider: "OPENROUTER" });
    expect((await readPreferences("student-on")).preferredProvider).toBe("OPENROUTER");
  });
});
