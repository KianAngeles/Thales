import { AiProvider, DocumentExtractionStatus, UsageFeature } from "@prisma/client";
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

// A day whose Gemini requests are all used up. The gate used to
// refuse every AI request from then on, including the ones that only ever
// needed text. The real meter, chain and Groq client run here; what is mocked
// is the database, Gemini itself and the network.

const mocks = vi.hoisted(() => ({
  openPeriod: vi.fn(),
  reserve: vi.fn(),
  settle: vi.fn(),
  release: vi.fn(),
  snapshot: vi.fn(),
  googleAi: vi.fn(),
  groq: vi.fn(),
  openRouter: vi.fn(),
  geminiChat: vi.fn(),
  geminiJson: vi.fn(),
  geminiSummary: vi.fn(),
  geminiText: vi.fn(),
  preferences: vi.fn(),
  saveQuiz: vi.fn(),
  createSession: vi.fn(),
  createMessage: vi.fn(),
}));

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/src/lib/db/client", () => ({
  prisma: {
    chatSession: { create: mocks.createSession },
    chatMessage: { create: mocks.createMessage },
    researchSection: { findMany: async () => [] },
  },
}));
vi.mock("@/src/server/guards/require-api-user", () => ({
  requireApiUser: async () => ({
    ok: true,
    appUser: { id: "owner", timeZone: "UTC" },
    finalizeResponse: (response: Response) => response,
  }),
}));
vi.mock("@/src/server/guards/rate-limit", () => ({
  checkRateLimit: async () => ({ ok: true }),
  rateLimits: { chat: {} },
  retryAfterSeconds: vi.fn(),
}));
vi.mock("@/src/features/research/server/projects", () => ({
  readOwnedProject: async () => ({ id: "project", title: "Project" }),
}));
vi.mock("@/src/features/research/server/research-chat", () => ({
  buildResearchChatContext: async () => ({
    availableCount: 1,
    selection: { ids: ["source-1"], mode: "all", reason: "small-project" },
    notSent: [],
    document: textDocument(),
    sourceCount: 1,
    sourceIds: ["source-1"],
  }),
}));
vi.mock("@/src/features/settings/server/read", () => ({ readPreferences: mocks.preferences }));
vi.mock("@/src/features/quizzes/server/generation", () => ({
  generateAndSaveDocumentQuiz: mocks.saveQuiz, quizGenerationDocumentSelect: {},
}));
vi.mock("@/src/features/usage/server/period", () => ({
  sweepExpiredReservations: vi.fn(),
  openPeriod: mocks.openPeriod,
  reserveCreditsWithEntry: mocks.reserve,
  settleReservation: mocks.settle,
  releaseReservation: mocks.release,
  readUsageSnapshot: mocks.snapshot,
}));
vi.mock("@/src/features/usage/server/gemini-day", () => ({ readGoogleAi: mocks.googleAi }));
vi.mock("@/src/lib/ai/gemini/client", () => ({
  isGeminiConfigured: () => true,
  geminiChatModel: "gemini-test",
  geminiSummaryModel: "gemini-test",
  geminiFlashcardModel: "gemini-test",
  geminiQuizModel: "gemini-test",
  geminiResearchModel: "gemini-test",
  generateGeminiText: mocks.geminiText,
}));
vi.mock("@/src/lib/ai/gemini/chat", () => ({ streamGeminiStudyPartnerReply: mocks.geminiChat }));
vi.mock("@/src/lib/ai/gemini/research", () => ({ generateGeminiResearchJson: mocks.geminiJson }));
vi.mock("@/src/lib/ai/gemini/summary", () => ({ generateGeminiSummary: mocks.geminiSummary }));
vi.mock("@/src/lib/ai/providers/index", async (importActual) => ({
  ...(await importActual<typeof import("@/src/lib/ai/providers/index")>()),
  getGroqProvider: mocks.groq,
  getOpenRouterProvider: mocks.openRouter,
}));

import { POST } from "@/app/api/research/messages/route";
import { generateSourceCardFromPdf } from "@/src/features/research/server/source-cards";
import { generateChatTitle } from "@/src/features/study-partner/server/chain";
import { createChatQuiz } from "@/src/features/study-partner/server/quiz";
import { geminiTurn } from "@/src/features/usage/server/gemini-limit";
import { runMetered } from "@/src/features/usage/server/meter";
import type { AiDocumentContext } from "@/src/lib/ai/grounding/fallback";
import { generateQuizWithFallback, generateSummaryWithFallback } from "@/src/lib/ai/pipelines/document-generation";
import { GeminiLimitReached } from "@/src/lib/ai/provider-errors";

const LIMIT_MESSAGE = /^Google's free AI is used up for today\. Try again after /;
const SCANNED_MESSAGE = /^Google's free AI is used up for today\. Only it can read this scanned PDF\. Try again after /;
const day = (left: number) => ({ used: 1, share: 5, left, leftForScans: left, opensAt: new Date(Date.now() + 3 * 3_600_000) });

function provider(id: AiProvider, label: string) {
  return {
    id, label, apiKey: "fixture", endpoint: `https://${label.toLowerCase()}.invalid/chat`,
    model: `${label}-chat`, structuredModel: `${label}-json`, maxRequestTokens: null, headers: {}, extraBody: {},
  };
}

function textDocument(overrides: Partial<AiDocumentContext> = {}): AiDocumentContext {
  return {
    title: "Paper", notes: "[S1] Sleep fell as screen time rose.", hasPdfSource: false,
    extractionStatus: DocumentExtractionStatus.READY, extractedText: "", ...overrides,
  };
}

const scannedDocument = () => textDocument({
  title: "Scan", notes: "", hasPdfSource: true, extractionStatus: DocumentExtractionStatus.INSUFFICIENT,
  file: { mimeType: "application/pdf", dataBase64: "JVBERi0=" },
});

const metered = <T>(work: () => Promise<T>) => runMetered({
  userId: "owner", timeZone: "UTC", feature: UsageFeature.SUMMARY,
  estimate: { credits: 5, inputTokens: 1, outputTokens: 1, complexityScore: 0 },
}, work);

const fetchMock = vi.fn();
const askedHosts = () => fetchMock.mock.calls.map(([url]) => new URL(String(url)).host);

function ask() {
  return POST(new NextRequest("http://localhost/api/research/messages", {
    method: "POST",
    body: JSON.stringify({ projectId: "project", sessionId: null, message: "What happens to sleep?" }),
  }));
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.spyOn(console, "info").mockImplementation(() => {});
  mocks.openPeriod.mockResolvedValue({ id: "period" });
  mocks.googleAi.mockResolvedValue(day(0));
  mocks.reserve.mockResolvedValue({ id: "entry" });
  mocks.settle.mockResolvedValue(true);
  mocks.release.mockResolvedValue(true);
  mocks.snapshot.mockResolvedValue({
    remainingCredits: 900, allowanceCredits: 1000,
    resetsAt: new Date(Date.now() + 3 * 3_600_000).toISOString(),
  });
  mocks.groq.mockReturnValue(provider(AiProvider.GROQ, "Groq"));
  mocks.openRouter.mockReturnValue(provider(AiProvider.OPENROUTER, "OpenRouter"));
  mocks.preferences.mockResolvedValue({ preferredProvider: "GEMINI" });
  mocks.createSession.mockResolvedValue({ id: "chat", title: "t", updatedAt: new Date() });
  mocks.createMessage.mockResolvedValue({ id: "reply" });
  mocks.geminiChat.mockImplementation(async function* () { yield "From Gemini"; });
  mocks.geminiSummary.mockResolvedValue({ content: "From Gemini" });
  // A project chat reply is one streamed call; a generation is one plain call.
  fetchMock.mockImplementation(async (_url: string, init: RequestInit) =>
    JSON.parse(String(init.body)).stream
      ? new Response([
          { choices: [{ delta: { content: "Sleep fell. [S1]" }, finish_reason: "stop" }] },
          { choices: [], usage: { prompt_tokens: 300, completion_tokens: 200 } },
        ].map((event) => `data: ${JSON.stringify(event)}`).join("\n\n") + "\n\ndata: [DONE]\n\n")
      : Response.json({
          choices: [{ message: { content: "Sleep fell. [S1]" }, finish_reason: "stop" }],
          usage: { prompt_tokens: 1000, completion_tokens: 200 },
        }));
  vi.stubGlobal("fetch", fetchMock);
});

describe("research chat once the day's Gemini requests are used up", () => {
  it("answers with Groq and charges the reply as usual", async () => {
    const response = await ask();
    const events = (await response.text()).trim().split("\n").map((line) => JSON.parse(line));

    expect(response.status).toBe(200);
    expect(events).toContainEqual(expect.objectContaining({ type: "meta", provider: "GROQ" }));
    expect(events).toContainEqual(expect.objectContaining({ type: "saved" }));
    expect(mocks.geminiChat).not.toHaveBeenCalled();
    expect(askedHosts()).toEqual(["groq.invalid"]);
    // (300 + 4×200) × 0.6 / 100 = 7.
    expect(mocks.settle).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      entryId: "entry", provider: "GROQ", geminiCalls: 0, actualCredits: 7, chargedCredits: 7,
      inputTokens: 300, outputTokens: 200,
    }));
  });

  it("keeps the student's order among the providers that are left", async () => {
    mocks.preferences.mockResolvedValue({ preferredProvider: "OPENROUTER" });
    expect(await (await ask()).text()).toContain('"provider":"OPENROUTER"');
    expect(new Set(askedHosts())).toEqual(new Set(["openrouter.invalid"]));
  });

  it("moves on to OpenRouter when Groq fails", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const answer = fetchMock.getMockImplementation()!;
    fetchMock.mockImplementation(async (url: string, init: RequestInit) =>
      url.includes("groq") ? Response.json({ error: { message: "busy" } }, { status: 429 }) : answer(url, init));
    expect(await (await ask()).text()).toContain('"provider":"OPENROUTER"');
    expect(mocks.geminiChat).not.toHaveBeenCalled();
  });

  it("refuses with the limit message, saving nothing, when Gemini is the only provider", async () => {
    mocks.groq.mockReturnValue(null);
    mocks.openRouter.mockReturnValue(null);
    const response = await ask();

    expect(response.status).toBe(429);
    expect((await response.json()).message).toMatch(LIMIT_MESSAGE);
    expect(mocks.reserve).not.toHaveBeenCalled();
    expect(mocks.createSession).not.toHaveBeenCalled();
    expect(mocks.geminiChat).not.toHaveBeenCalled();
  });

  it("still uses Gemini on the last request of the day", async () => {
    mocks.googleAi.mockResolvedValue(day(1));
    expect(await (await ask()).text()).toContain('"provider":"GEMINI"');
  });

  it("does not name a chat with Gemini", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    mocks.groq.mockReturnValue(null);
    mocks.openRouter.mockReturnValue(null);
    await metered(() => generateChatTitle({ message: "Q", reply: "A" }));
    expect(mocks.geminiText).not.toHaveBeenCalled();
  });
});

describe("research chat when every AI fails", () => {
  const errorShown = async () => (await (await ask()).text()).trim().split("\n").map((line) => JSON.parse(line))
    .find((event) => event.type === "error")?.message;

  beforeEach(() => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
    mocks.openRouter.mockReturnValue(null);
  });

  it("says Google's day is used up when that is why the only AI there is stopped, and charges nothing", async () => {
    mocks.googleAi.mockResolvedValue(day(1));
    mocks.groq.mockReturnValue(null);
    // The last request went to someone else after this turn began.
    mocks.geminiChat.mockImplementation(async function* () {
      const opensAt = new Date(Date.now() + 3 * 3_600_000);
      throw new GeminiLimitReached(opensAt, await geminiTurn()!.limitError({ reason: "day", opensAt }, false));
    });
    expect(await errorShown()).toMatch(LIMIT_MESSAGE);
    expect(JSON.stringify(mocks.createSession.mock.calls[0])).toContain("What happens to sleep?");
    expect(mocks.createMessage).not.toHaveBeenCalled();
    expect(mocks.release).toHaveBeenCalledOnce();
    expect(mocks.settle).not.toHaveBeenCalled();
  });

  it("says when to come back", async () => {
    fetchMock.mockImplementation(async () =>
      Response.json({ error: { message: "busy" } }, { status: 429, headers: { "retry-after": "1200" } }));
    expect(await errorShown()).toBe("Thales is busy right now. Your question is saved. Come back in about 20 minutes.");
    // True: the question went in before any AI was asked.
    expect(JSON.stringify(mocks.createSession.mock.calls[0])).toContain("What happens to sleep?");
  });

  it("says so when the free AI is used up for hours", async () => {
    fetchMock.mockImplementation(async () =>
      Response.json({ error: { message: "busy" } }, { status: 429, headers: { "retry-after": "18000" } }));
    expect(await errorShown()).toBe("Thales has used up its free AI for now. Your question is saved. Come back in about 5 hours.");
  });

  it("says so when no AI answers", async () => {
    fetchMock.mockImplementation(async () => Response.json({ error: { message: "down" } }, { status: 503 }));
    expect(await errorShown()).toBe("Thales is busy right now. Your question is saved. Please come back in a little while.");
  });

  it("says Thales can't reach its AI when the key is bad", async () => {
    fetchMock.mockImplementation(async () => Response.json({ error: { message: "Invalid API Key" } }, { status: 401 }));
    expect(await errorShown()).toBe("Thales can't reach its AI right now. Your question is saved. Please try again later.");
  });
});

describe("documents once the day's Gemini requests are used up", () => {
  it("summarises a document that has text with Groq", async () => {
    const { value } = await metered(() => generateSummaryWithFallback(textDocument()));
    expect(value.provider).toBe("GROQ");
    expect(mocks.geminiSummary).not.toHaveBeenCalled();
  });

  it("refuses a scanned PDF with the limit message and charges nothing", async () => {
    await expect(metered(() => generateSummaryWithFallback(scannedDocument()))).rejects.toThrow(SCANNED_MESSAGE);
    expect(mocks.geminiSummary).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(mocks.release).toHaveBeenCalledOnce();
    expect(mocks.settle).not.toHaveBeenCalled();
  });

  it("never rewrites a scanned PDF's saved summary from that summary", async () => {
    const summarised = { ...scannedDocument(), summary: "What Gemini read in the PDF." };
    await expect(metered(() => generateSummaryWithFallback(summarised))).rejects.toThrow(SCANNED_MESSAGE);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("refuses a chat quiz on a scanned PDF instead of replying with a failed quiz", async () => {
    mocks.saveQuiz.mockImplementation(() => generateQuizWithFallback(scannedDocument()));
    await expect(metered(() => createChatQuiz({
      userId: "owner", document: { id: "doc" } as never, intent: {} as never, supabase: {} as never,
      offer: { messageId: "offer", content: "" }, warnedVersion: undefined, count: 10,
    }))).rejects.toThrow(SCANNED_MESSAGE);
    // Nothing spent, so the hold goes back and no chat title is paid for.
    expect(mocks.release).toHaveBeenCalledOnce();
  });

  it("refuses a source card that needs Gemini to read the PDF itself", async () => {
    await expect(metered(() => generateSourceCardFromPdf({
      title: "Scan", extractedText: "", extractionStatus: DocumentExtractionStatus.INSUFFICIENT,
      researchQuestion: null, field: null, file: { mimeType: "application/pdf", dataBase64: "JVBERi0=" },
    }))).rejects.toThrow(SCANNED_MESSAGE);
    expect(mocks.geminiJson).not.toHaveBeenCalled();
    expect(mocks.release).toHaveBeenCalledOnce();
  });
});
