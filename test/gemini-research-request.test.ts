import { afterEach, describe, expect, it, vi } from "vitest";

// What the research JSON call actually sends to Gemini.
//
// Thinking tokens come out of `maxOutputTokens` on gemini-2.5-flash. The
// synthesis, outline and coach holds each price a ceiling and pass it here; with
// thinking left on, a capped answer could spend that ceiling thinking, arrive
// truncated, fail to parse, and still be charged.

vi.mock("@/src/lib/db/client", () => ({ prisma: {} }));
vi.mock("@/src/features/usage/server/gemini-day", async () => (await import("./support/open-gemini")).openGeminiDay);
vi.mock("@/src/features/usage/server/gemini-limit", async () => (await import("./support/open-gemini")).openGeminiLimit);
vi.mock("@/src/lib/ai/gemini/client", () => ({
  geminiApiKey: "test-key",
  geminiResearchModel: "gemini-test",
  reportGeminiUsage: vi.fn(),
}));

import { generateGeminiResearchJson } from "@/src/lib/ai/gemini/research";

afterEach(() => {
  vi.unstubAllGlobals();
});

function stubFetch() {
  const fetchMock = vi.fn().mockResolvedValue({
    ok: true,
    json: async () => ({
      candidates: [{ content: { parts: [{ text: '{"ok":true}' }] } }],
    }),
  });

  vi.stubGlobal("fetch", fetchMock);

  return fetchMock;
}

function sentConfig(fetchMock: ReturnType<typeof stubFetch>) {
  const [, init] = fetchMock.mock.calls[0];

  return JSON.parse(init.body).generationConfig;
}

describe("the research request", () => {
  it("turns thinking off, so a capped answer is all answer", async () => {
    const fetchMock = stubFetch();

    await generateGeminiResearchJson({
      prompt: "p",
      schema: { type: "object" },
      maxOutputTokens: 4_096,
    });

    expect(sentConfig(fetchMock)).toMatchObject({
      maxOutputTokens: 4_096,
      thinkingConfig: { thinkingBudget: 0 },
    });
  });

  it("turns thinking off when no ceiling is given, too", async () => {
    const fetchMock = stubFetch();

    await generateGeminiResearchJson({ prompt: "p", schema: { type: "object" } });

    expect(sentConfig(fetchMock).thinkingConfig).toEqual({ thinkingBudget: 0 });
  });
});
