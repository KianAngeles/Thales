import { AiProvider } from "@prisma/client";
import { afterEach, expect, it, vi } from "vitest";
import { ChatStreamInterrupted } from "@/src/lib/ai/chat-stream-interruption";
import { streamGeminiStudyPartnerReply } from "@/src/lib/ai/gemini/chat";
import { completeChat, streamChat, type OpenAiCompatibleProvider } from "@/src/lib/ai/providers/index";

vi.mock("@/src/lib/ai/gemini/client", () => ({
  geminiApiKey: "fixture",
  geminiChatModel: "fixture",
  reportGeminiUsage: vi.fn(),
}));
vi.mock("@/src/lib/config/env", () => ({ env: {} }));
vi.mock("@/src/lib/config/public-env", () => ({ publicEnv: {} }));
vi.mock("@/src/features/usage/server/gemini-day", async () => (await import("./support/open-gemini")).openGeminiDay);
vi.mock("@/src/features/usage/server/gemini-limit", async () => (await import("./support/open-gemini")).openGeminiLimit);
vi.mock("@/src/features/usage/server/meter", () => ({ recordProviderUsage: vi.fn() }));

const provider: OpenAiCompatibleProvider = {
  id: AiProvider.GROQ, label: "Fixture", apiKey: "fixture", endpoint: "https://fixture.invalid",
  model: "fixture", structuredModel: "fixture", headers: {}, extraBody: {},
};

afterEach(() => vi.unstubAllGlobals());

function mockEvents(...events: (string | object)[]) {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(
    events.map((event) => "data: " + (typeof event === "string" ? event : JSON.stringify(event))).join("\n\n"),
  )));
}

async function collect(stream: AsyncIterable<string>, seen: string[]) {
  for await (const chunk of stream) seen.push(chunk);
}

it.each(["MAX_TOKENS", undefined])("reports Gemini's %s finish as an interruption after yielding text", async (finishReason) => {
  mockEvents({ candidates: [{ content: { parts: [{ text: "A complete point. An incomplete" }] }, finishReason }] });
  const seen: string[] = [];
  const stream = streamGeminiStudyPartnerReply({ message: "Question", history: [] }, { checkCompletion: true });
  await expect(collect(stream, seen)).rejects.toBeInstanceOf(ChatStreamInterrupted);
  expect(seen).toEqual(["A complete point. An incomplete"]);
});

it.each(["length", undefined])("reports a compatible provider's %s finish as an interruption", async (finish_reason) => {
  mockEvents({ choices: [{ delta: { content: "A complete point. An incomplete" }, finish_reason }] });
  const seen: string[] = [];
  await expect(collect(streamChat(provider, [], { checkCompletion: true }), seen)).rejects.toBeInstanceOf(ChatStreamInterrupted);
  expect(seen).toEqual(["A complete point. An incomplete"]);
});

it("accepts an explicit stream terminator and exposes a draft's finish reason", async () => {
  mockEvents({ choices: [{ delta: { content: "Done." } }] }, "[DONE]");
  const seen: string[] = [];
  await expect(collect(streamChat(provider, [], { checkCompletion: true }), seen)).resolves.toBeUndefined();
  expect(seen).toEqual(["Done."]);

  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({
    choices: [{ message: { content: "A partial draft" }, finish_reason: "length" }],
  })));
  const onFinish = vi.fn();
  await expect(completeChat(provider, [], { onFinish })).resolves.toBe("A partial draft");
  expect(onFinish).toHaveBeenCalledExactlyOnceWith("length");
});
