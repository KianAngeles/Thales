import { AiProvider, DocumentExtractionStatus } from "@prisma/client";
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

// Project chat streams a text-only provider's first answer: no second call to
// rewrite it. The real route, chain, client and meter run here; what is mocked
// is the database and the network.

const mocks = vi.hoisted(() => ({
  settle: vi.fn(), release: vi.fn(), createSession: vi.fn(), updateSession: vi.fn(), findSession: vi.fn(), createMessage: vi.fn(),
  groq: vi.fn(), openRouter: vi.fn(),
}));

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/src/lib/db/client", () => ({
  prisma: {
    chatSession: { create: mocks.createSession, update: mocks.updateSession, findFirst: mocks.findSession },
    chatMessage: { create: mocks.createMessage },
    chatReplyFlag: { findMany: async () => [] },
    researchSection: { findMany: async () => [] },
  },
}));
vi.mock("@/src/server/guards/require-api-user", () => ({
  requireApiUser: async () => ({ ok: true, appUser: { id: "owner", timeZone: "UTC" }, finalizeResponse: (response: Response) => response }),
}));
vi.mock("@/src/server/guards/rate-limit", () => ({
  checkRateLimit: async () => ({ ok: true }), rateLimits: { chat: {} }, retryAfterSeconds: vi.fn(),
}));
vi.mock("@/src/features/research/server/projects", () => ({ readOwnedProject: async () => ({ id: "project", title: "Project" }) }));
vi.mock("@/src/features/research/server/research-chat", () => ({
  buildResearchChatContext: async () => ({
    availableCount: 1, selection: { ids: ["source-1"], mode: "all", reason: "small-project" }, notSent: [],
    document: {
      title: "Paper", notes: "=== [S1] ===\n[S1.1] Sleep fell.", hasPdfSource: false,
      extractionStatus: DocumentExtractionStatus.READY, extractedText: "",
    },
    sourceCount: 1, sourceIds: ["source-1"], findingIdsBySource: { "source-1": ["f1"] },
  }),
}));
vi.mock("@/src/features/settings/server/read", () => ({ readPreferences: async () => ({}) }));
vi.mock("@/src/features/usage/server/period", () => ({
  sweepExpiredReservations: vi.fn(),
  openPeriod: async () => ({ id: "period", geminiRequests: 0, geminiRequestAllowance: 18 }),
  reserveCreditsWithEntry: async () => ({ id: "entry" }),
  settleReservation: mocks.settle,
  releaseReservation: mocks.release,
  readUsageSnapshot: async () => ({ remainingCredits: 900, allowanceCredits: 1000, resetsAt: new Date().toISOString() }),
}));
vi.mock("@/src/lib/ai/gemini/client", () => ({ isGeminiConfigured: () => false, geminiChatModel: "gemini-test", generateGeminiText: vi.fn() }));
vi.mock("@/src/lib/ai/providers/index", async (importActual) => ({
  ...(await importActual<typeof import("@/src/lib/ai/providers/index")>()),
  getGroqProvider: mocks.groq,
  getOpenRouterProvider: mocks.openRouter,
}));

import { POST } from "@/app/api/research/messages/route";
import { continueResearchReply, readResearchReply } from "@/src/features/research/domain/chat-reply";
import { streamStudyPartnerReply } from "@/src/features/study-partner/server/chain";
import { runMetered } from "@/src/features/usage/server/meter";

type Sent = { stream: boolean; temperature: number; max_tokens: number; messages: { role: string; content: string }[] };
const fetchMock = vi.fn();
const calls = () => fetchMock.mock.calls.map(([url, init]) => ({
  host: new URL(String(url)).host, body: JSON.parse(String((init as RequestInit).body)) as Sent,
}));
const hosts = () => calls().map(({ host }) => host);

const usage = { prompt_tokens: 1000, completion_tokens: 200 };
const text = (content: string, finish_reason: string | null = null) => ({ choices: [{ delta: { content }, finish_reason }] });
function sse(...events: object[]) {
  return new Response([...events, { choices: [], usage }].map((event) => `data: ${JSON.stringify(event)}\n\n`).join(""));
}
/** One provider's answers: `streamed` to a streaming request, a plain draft to any other. */
const answer = (streamed: () => Response, draft = "A draft. [S1]") => (body: Sent) => body.stream
  ? streamed()
  : Response.json({ choices: [{ message: { content: draft }, finish_reason: "stop" }], usage });
const complete = (reply: string) => answer(() => sse(text(reply), text("", "stop")));

function serve(byHost: Record<string, (body: Sent) => Response>) {
  fetchMock.mockImplementation(async (url: string, init: RequestInit) =>
    byHost[new URL(url).host.split(".")[0]](JSON.parse(String(init.body)) as Sent));
}

function provider(id: AiProvider, label: string) {
  return {
    id, label, apiKey: "fixture", endpoint: `https://${label.toLowerCase()}.invalid/chat`,
    model: `${label}-chat`, structuredModel: `${label}-json`, maxRequestTokens: null, headers: {}, extraBody: {},
  };
}

async function ask(message = "What happens to sleep?", sessionId: string | null = null) {
  const response = await POST(new NextRequest("http://localhost/api/research/messages", {
    method: "POST", body: JSON.stringify({ projectId: "project", sessionId, message }),
  }));
  return (await response.text()).trim().split("\n").map((line) => JSON.parse(line) as Record<string, unknown>);
}

beforeEach(() => {
  vi.resetAllMocks();
  for (const level of ["info", "warn", "error"] as const) vi.spyOn(console, level).mockImplementation(() => {});
  vi.stubGlobal("fetch", fetchMock);
  mocks.settle.mockResolvedValue(true);
  mocks.release.mockResolvedValue(true);
  mocks.groq.mockReturnValue(provider(AiProvider.GROQ, "Groq"));
  mocks.openRouter.mockReturnValue(provider(AiProvider.OPENROUTER, "OpenRouter"));
  mocks.createSession.mockResolvedValue({ id: "chat", title: "t", updatedAt: new Date() });
  mocks.updateSession.mockResolvedValue({ id: "chat", title: "t", updatedAt: new Date() });
  mocks.createMessage.mockResolvedValue({ id: "reply" });
});

/** A stream that sends these events, then loses its connection. */
function dropped(...events: object[]) {
  let sent = false;
  return new Response(new ReadableStream({
    pull(controller) {
      if (sent) return controller.error(new Error("connection reset"));
      sent = true;
      controller.enqueue(new TextEncoder().encode(events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join("")));
    },
  }));
}

describe("a project chat reply from a text-only provider", () => {
  it("streams the first answer, with exactly one provider call made and charged", async () => {
    serve({ groq: answer(() => sse(text("Sleep "), text("fell [S1.F1]."), text("", "stop"))) });
    const events = await ask();

    expect(hosts()).toEqual(["groq.invalid"]);
    // The draft request itself, with the same limits it had before.
    expect(calls()[0].body).toMatchObject({ stream: true, temperature: 0.5, max_tokens: 2048 });
    expect(calls()[0].body.messages[0].content).toContain("[S1.1] Sleep fell.");
    expect(events.filter((event) => event.type === "chunk").map((event) => event.text)).toEqual(["Sleep ", "fell [S1.F1]."]);
    expect(events).toContainEqual(expect.objectContaining({ type: "saved", text: "Sleep fell [@source-1#f1]." }));
    // (1000 + 4×200) × 0.6 / 100 = 11, once.
    expect(mocks.settle).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      provider: "GROQ", actualCredits: 11, chargedCredits: 11, inputTokens: 1000, outputTokens: 200,
    }));
  });

  it.each([
    ["refuses the request", () => Response.json({ error: { message: "busy" } }, { status: 429 })],
    ["fails before any text", () => sse({ error: { message: "overloaded" } })],
    ["replies with nothing", () => sse(text("", "stop"))],
    ["replies with only blank space", () => sse(text("\n"), text("  "), text("", "stop"))],
  ])("moves to the next provider when one %s", async (_, failed) => {
    serve({ groq: failed, openrouter: complete("Sleep fell [S1.1].") });
    const events = await ask();

    expect(hosts()).toEqual(["groq.invalid", "openrouter.invalid"]);
    expect(events.filter((event) => event.type === "meta")).toEqual([expect.objectContaining({ provider: "OPENROUTER" })]);
    expect(events).toContainEqual(expect.objectContaining({ type: "saved", text: "Sleep fell [@source-1#f1]." }));
  });

  it("reports a failure and saves no reply when every provider's answer is empty", async () => {
    serve({ groq: () => sse(text(" ", "stop")), openrouter: () => sse(text("", "stop")) });
    const events = await ask();

    expect(hosts()).toEqual(["groq.invalid", "openrouter.invalid"]);
    expect(events).toContainEqual(expect.objectContaining({ type: "error", clearReply: true }));
    expect(mocks.createMessage).not.toHaveBeenCalled();
  });

  it.each([
    ["the provider reports an error", () => sse(text("Sleep fell [S1.F1]. Attention"), { error: { message: "overloaded" } })],
    ["the connection is lost", () => dropped(text("Sleep fell [S1.F1]. Attention"))],
  ])("keeps and charges the one call when %s after text", async (_, failed) => {
    serve({ groq: failed });
    const events = await ask();

    expect(hosts()).toEqual(["groq.invalid"]);
    expect(events).toContainEqual(expect.objectContaining({ type: "interrupted", text: "Sleep fell [@source-1#f1]." }));
    expect(mocks.release).not.toHaveBeenCalled();
    expect(mocks.settle).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ provider: "GROQ", outputTokens: 8 }));
  });

  it("does not charge a provider that fails after only blank space", async () => {
    serve({ groq: () => dropped(text("\n")), openrouter: complete("Sleep fell [S1].") });
    await ask();

    expect(hosts()).toEqual(["groq.invalid", "openrouter.invalid"]);
    expect(mocks.settle).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ inputTokens: 1000, outputTokens: 200 }));
  });

  it("starts with the answer, not the blank space before it", async () => {
    serve({ groq: () => sse(text("\n\n"), text("  Sleep fell."), text(" It did.", "stop")) });
    expect((await ask()).filter((event) => event.type === "chunk").map((event) => event.text)).toEqual(["Sleep fell.", " It did."]);
  });

  it.each([
    ["at the output limit", () => sse(text("Sleep fell.【S1.F1】 Attention also", "length"))],
    ["without finishing", () => sse(text("Sleep fell.【S1.F1】 Attention also"))],
  ])("marks a reply cut off %s as interrupted, and Continue carries on from it", async (_, cutOff) => {
    serve({ groq: cutOff });
    const events = await ask();

    expect(hosts()).toEqual(["groq.invalid"]);
    expect(events).toContainEqual(expect.objectContaining({ type: "interrupted", text: "Sleep fell.[@source-1#f1]" }));
    expect(events.some((event) => event.type === "error")).toBe(false);
    const stored = mocks.createMessage.mock.calls[0][0].data;
    expect(readResearchReply(stored.content)).toEqual({ text: "Sleep fell.[@source-1#f1]", interrupted: true });

    fetchMock.mockClear();
    mocks.findSession.mockResolvedValue({
      id: "chat", title: "t", messages: [{ ...stored, id: "a1" }, { id: "u1", role: "USER", content: "What happens to sleep?" }],
    });
    serve({ groq: complete("Attention fell too [S1].") });
    const continued = await ask(continueResearchReply, "chat");

    expect(hosts()).toEqual(["groq.invalid"]);
    expect(calls()[0].body.messages.slice(-3)).toEqual([
      { role: "user", content: "What happens to sleep?" },
      { role: "assistant", content: "Sleep fell.[S1.1]" },
      { role: "user", content: continueResearchReply },
    ]);
    expect(continued).toContainEqual(expect.objectContaining({ type: "saved", text: "Attention fell too [S1]." }));
  });
});

it("guard: Study Partner chat still rewrites the draft into house style", async () => {
  serve({ groq: answer(() => sse(text("**Rewritten**"), text("", "stop")), "Okay so a draft") });
  let reply = "";
  await runMetered({
    userId: "owner", timeZone: "UTC", feature: "CHAT", estimate: { credits: 5, inputTokens: 1, outputTokens: 1, complexityScore: 0 },
  }, async () => {
    for await (const event of streamStudyPartnerReply({ message: "What is sleep?", history: [] })) {
      if (event.type === "chunk") reply += event.text;
    }
  });

  expect(reply).toBe("**Rewritten**");
  expect(calls().map(({ body }) => body.stream)).toEqual([false, true]);
  expect(calls()[1].body.messages[0].content).toContain("fixed Markdown house style");
  expect(calls()[1].body.messages.at(-1)?.content).toBe("BEFORE:\nOkay so a draft");
});
