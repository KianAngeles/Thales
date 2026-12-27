import { afterEach, describe, expect, it, vi } from "vitest";

// What the research JSON call actually sends to Gemini.
//
// Thinking tokens come out of `maxOutputTokens`. The synthesis, outline and coach
// holds each price a ceiling and pass it here; with thinking left high, a capped
// answer could spend that ceiling thinking, arrive truncated, fail to parse, and
// still be charged. Gemini 3 can't turn it off, so it gets the lowest level.

const asked = vi.hoisted(() => ({ model: "" }));

vi.mock("@/src/lib/db/client", () => ({ prisma: {} }));
vi.mock("@/src/features/usage/server/gemini-day", async () => (await import("./support/open-gemini")).openGeminiDay);
vi.mock("@/src/features/usage/server/gemini-limit", async () => (await import("./support/open-gemini")).openGeminiLimit);
vi.mock("@/src/lib/ai/gemini/client", () => ({
  geminiApiKey: "test-key",
  get geminiResearchModel() { return asked.model; },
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

describe.each([
  ["gemini-3.5-flash-lite", { thinkingLevel: "minimal" }],
  ["gemini-2.5-flash", { thinkingBudget: 0 }],
])("the research request to %s", (model, thinkingConfig) => {
  it("thinks as little as it can, so a capped answer is all answer", async () => {
    asked.model = model;
    const fetchMock = stubFetch();

    await generateGeminiResearchJson({
      prompt: "p",
      schema: { type: "object" },
      maxOutputTokens: 4_096,
    });

    expect(sentConfig(fetchMock)).toMatchObject({
      maxOutputTokens: 4_096,
      thinkingConfig,
    });
  });

  it("does when no ceiling is given, too", async () => {
    asked.model = model;
    const fetchMock = stubFetch();

    await generateGeminiResearchJson({ prompt: "p", schema: { type: "object" } });

    expect(sentConfig(fetchMock).thinkingConfig).toEqual(thinkingConfig);
  });
});
