import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { formatModelName } from "@/src/features/study-partner/ui/reply-provider-badge";

// Which model is asked, with which settings, and which one is said to have
// answered. The senders, the chains and the client run for real; only the
// count, the meter and the network are faked.

const mocks = vi.hoisted(() => ({ env: {} as Record<string, unknown>, record: vi.fn() }));

vi.mock("@/src/lib/config/env", () => ({ env: mocks.env }));
vi.mock("@/src/lib/config/public-env", () => ({ publicEnv: {} }));
vi.mock("@/src/lib/db/client", () => ({ prisma: {} }));
vi.mock("@/src/features/usage/server/gemini-day", async () => (await import("./support/open-gemini")).openGeminiDay);
vi.mock("@/src/features/usage/server/gemini-limit", async () => (await import("./support/open-gemini")).openGeminiLimit);
vi.mock("@/src/features/usage/server/meter", () => ({
  recordProviderUsage: mocks.record, isUsageLimitError: () => false, UsageLimitError: class extends Error {},
}));

const fetchMock = vi.fn();
const asked = (call = 0) => {
  const [url, init] = fetchMock.mock.calls[call]!;
  return {
    model: /models\/([^:]+):/.exec(String(url))![1],
    config: JSON.parse(String((init as RequestInit).body)).generationConfig as Record<string, unknown>,
  };
};

type Chunk = { text?: string; modelVersion?: unknown; finishReason?: string; error?: string };
const usageMetadata = { promptTokenCount: 10, candidatesTokenCount: 5 };
const payload = ({ text, modelVersion, finishReason, error }: Chunk) => error ? { error: { message: error } } : {
  candidates: [{ ...(text === undefined ? {} : { content: { parts: [{ text }] } }), finishReason }], usageMetadata,
  ...(modelVersion === undefined ? {} : { modelVersion }),
};
const streamed = (...chunks: Chunk[]) =>
  new Response(chunks.map((chunk) => `data: ${JSON.stringify(payload(chunk))}\n\n`).join(""));
const answers = (response: () => Response) => fetchMock.mockImplementation(async () => response());

/** The modules again, with this model set for every feature. None: the defaults. */
async function load(model?: string) {
  vi.resetModules();
  for (const key of Object.keys(mocks.env)) delete mocks.env[key];
  Object.assign(mocks.env, { geminiApiKey: "gemini-test" });
  if (model) {
    for (const feature of ["Summary", "Flashcard", "Quiz", "Chat", "Research"]) mocks.env[`gemini${feature}Model`] = model;
  }
  const [chat, flashcards, quiz, research, summary] = await Promise.all([
    import("@/src/lib/ai/gemini/chat"), import("@/src/lib/ai/gemini/flashcards"), import("@/src/lib/ai/gemini/quiz"),
    import("@/src/lib/ai/gemini/research"), import("@/src/lib/ai/gemini/summary"),
  ]);
  return {
    chat: async () => {
      for await (const chunk of chat.streamGeminiStudyPartnerReply({ message: "Hi", history: [] })) void chunk;
    },
    flashcards: () => flashcards.generateGeminiFlashcards({ title: "T", content: "C", count: 5 }),
    quiz: () => quiz.generateGeminiQuiz({ title: "T", content: "C" }),
    research: () => research.generateGeminiResearchJson({ prompt: "P", schema: { type: "object" }, temperature: 0.2, maxOutputTokens: 4_096 }),
    summary: () => summary.generateGeminiSummary({ title: "T", content: "C" }),
  };
}

const features = ["chat", "flashcards", "quiz", "research", "summary"] as const;

beforeEach(() => {
  vi.resetAllMocks();
  for (const level of ["info", "warn", "error"] as const) vi.spyOn(console, level).mockImplementation(() => {});
  vi.stubGlobal("fetch", fetchMock);
  answers(() => Response.json({ error: { message: "down" } }, { status: 503 }));
});
afterEach(() => { vi.unstubAllGlobals(); });

describe("the model asked for", () => {
  it.each(features)("is gemini-3.5-flash-lite unless set: %s", async (feature) => {
    const send = (await load())[feature];
    await send().catch(() => {});
    expect(asked().model).toBe("gemini-3.5-flash-lite");
  });
});

describe("the settings sent", () => {
  /** Today's, from before Gemini 3: summaries never turned thinking off. */
  const old = {
    chat: { temperature: 0.5, thinkingConfig: { thinkingBudget: 0 } },
    flashcards: { temperature: 0.4, thinkingConfig: { thinkingBudget: 0 }, responseMimeType: "application/json" },
    quiz: { temperature: 0.4, thinkingConfig: { thinkingBudget: 0 }, responseMimeType: "application/json" },
    research: { temperature: 0.2, thinkingConfig: { thinkingBudget: 0 }, maxOutputTokens: 4_096, responseMimeType: "application/json" },
    summary: { temperature: 0.3 },
  };
  async function configFor(model: string, feature: (typeof features)[number]) {
    await (await load(model))[feature]().catch(() => {});
    const { responseJsonSchema, ...config } = asked().config;
    // JSON answers keep their schema, whichever model it is.
    expect(responseJsonSchema !== undefined).toBe("responseMimeType" in old[feature]);
    return config;
  }

  it.each(features.flatMap((feature) => ["gemini-2.5-flash", "gemini-2.5-flash-lite-preview-09-2025", "gemini-2.0-flash-001"]
    .map((model) => [model, feature] as const)))("%s keeps the old ones: %s", async (model, feature) => {
    expect(await configFor(model, feature)).toEqual(old[feature]);
  });

  it.each(features.flatMap((feature) => ["gemini-3.5-flash-lite", "gemini-3-flash-preview", "gemini-flash-latest", "gemini-flash-lite-latest", "gemini-10-flash"]
    .map((model) => [model, feature] as const)))("%s gets the lowest thinking level and no temperature: %s", async (model, feature) => {
    const { temperature, thinkingConfig, ...rest } = { thinkingConfig: undefined, ...old[feature] };
    void temperature; void thinkingConfig;
    expect(await configFor(model, feature)).toEqual({ ...rest, thinkingConfig: { thinkingLevel: "minimal" } });
  });

  it.each(features)("a name that isn't Gemini's gets neither, since either could be refused: %s", async (feature) => {
    const config = await configFor("gemma-4-31b-it", feature);
    expect(config).not.toHaveProperty("temperature");
    expect(config).not.toHaveProperty("thinkingConfig");
  });

  it("are written in one place", () => {
    for (const name of ["chat", "flashcards", "quiz", "research", "summary"]) {
      expect(readFileSync(`src/lib/ai/gemini/${name}.ts`, "utf8")).not.toMatch(/thinkingConfig|thinkingLevel/);
    }
  });
});

const card = { prompt: "Q", answer: "A" };
const question = { prompt: "Q", choices: ["a", "b", "c", "d"], correctChoice: 0, explanation: "E" };
const items = <T extends { prompt: string }>(item: T) => Array.from({ length: 5 }, (_, i) => ({ ...item, prompt: `Question ${i}` }));
const text = { chat: "Hello.", flashcards: JSON.stringify({ cards: items(card) }), quiz: JSON.stringify({ questions: items(question) }), research: "{}", summary: "A summary." };
const usedModel = () => mocks.record.mock.calls.at(-1)![0].model as string;

/** What Google may put in `modelVersion`, and the name that is kept. */
const versions: [string, unknown, string][] = [
  ["names another", "gemini-3.5-flash-lite", "gemini-3.5-flash-lite"],
  ["puts models/ in front", "models/gemini-3.5-flash-lite", "gemini-3.5-flash-lite"],
  ["is missing", undefined, "gemini-2.5-flash"],
  ["is empty", "  ", "gemini-2.5-flash"],
  ["isn't text", { name: "gemini" }, "gemini-2.5-flash"],
  ["is null", null, "gemini-2.5-flash"],
  ["has strange characters", "gemini<script>\u202e", "gemini-2.5-flash"],
  ["is far too long", "g".repeat(5_000), "gemini-2.5-flash"],
];

describe.each(versions)("when the answer's modelVersion %s", (_what, modelVersion, expected) => {
  it.each(features)("the usage entry has the right model: %s", async (feature) => {
    const send = (await load("gemini-2.5-flash"))[feature];
    const chunk = { text: text[feature], modelVersion, finishReason: "STOP" };
    answers(() => feature === "chat" ? streamed(chunk) : Response.json(payload(chunk)));
    const result = await send() as { model?: string } | undefined;
    expect(usedModel()).toBe(expected);
    if (feature === "summary" || feature === "flashcards" || feature === "quiz") expect(result!.model).toBe(expected);
  });

  it("a saved summary, deck and quiz have it", async () => {
    await load("gemini-2.5-flash");
    const chain = await import("@/src/lib/ai/pipelines/document-generation");
    const document = { title: "T", notes: "Sleep helps memory.", hasPdfSource: false, extractionStatus: "PENDING" as const, extractedText: "" };
    const saved = [];
    for (const [feature, generate] of [
      ["summary", () => chain.generateSummaryWithFallback(document)],
      ["flashcards", () => chain.generateFlashcardsWithFallback(document, 5)],
      ["quiz", () => chain.generateQuizWithFallback(document)],
    ] as const) {
      answers(() => Response.json(payload({ text: text[feature], modelVersion })));
      saved.push((await generate()).model);
    }
    expect(saved).toEqual([expected, expected, expected]);
  });

  it("a chat reply has it, before its first words", async () => {
    await load("gemini-2.5-flash");
    const { streamStudyPartnerReply } = await import("@/src/features/study-partner/server/chain");
    answers(() => streamed({ text: "Hello", modelVersion }, { text: " there.", modelVersion, finishReason: "STOP" }));
    const events = [];
    for await (const event of streamStudyPartnerReply({ message: "Hi", history: [] })) events.push(event);
    expect(events).toEqual([
      { type: "meta", provider: "GEMINI", model: expected, degradedGrounding: false },
      { type: "chunk", text: "Hello" }, { type: "chunk", text: " there." },
    ]);
  });
});

describe("a streamed reply", () => {
  async function events(...chunks: Chunk[]) {
    await load("gemini-2.5-flash");
    const { streamStudyPartnerReply } = await import("@/src/features/study-partner/server/chain");
    answers(() => streamed(...chunks));
    const seen: string[] = [];
    await (async () => {
      for await (const event of streamStudyPartnerReply({ message: "Hi", history: [], checkCompletion: true })) {
        seen.push(event.type === "meta" ? event.model : event.text);
      }
    })().catch((error: Error) => { seen.push(error.constructor.name); });
    return seen;
  }

  it("shows its text at once, and corrects the label when the name comes later", async () => {
    expect(await events({ text: "Hello" }, { text: " there", modelVersion: "gemini-3.5-flash-lite" }, { text: ".", modelVersion: "gemini-3.5-flash-lite", finishReason: "STOP" }))
      .toEqual(["gemini-2.5-flash", "Hello", "gemini-3.5-flash-lite", " there", "."]);
  });

  it("corrects it even when only the last, empty chunk has the name", async () => {
    expect(await events({ text: "Hello." }, { modelVersion: "gemini-3.5-flash-lite", finishReason: "STOP" }))
      .toEqual(["gemini-2.5-flash", "Hello.", "gemini-3.5-flash-lite"]);
  });

  it("corrects it when that last chunk also says the answer was cut off", async () => {
    expect(await events({ text: "Hello" }, { modelVersion: "gemini-3.5-flash-lite", finishReason: "MAX_TOKENS" }))
      .toEqual(["gemini-2.5-flash", "Hello", "gemini-3.5-flash-lite", "ChatStreamInterrupted"]);
  });

  it("keeps the first name it was given", async () => {
    expect(await events({ text: "Hello", modelVersion: "gemini-3.5-flash-lite" }, { text: ".", modelVersion: "gemini-9", finishReason: "STOP" }))
      .toEqual(["gemini-3.5-flash-lite", "Hello", "."]);
  });

  it("that breaks off is counted under the model that was answering", async () => {
    expect(await events({ text: "Hello", modelVersion: "gemini-3.5-flash-lite" }, { error: "overloaded" }))
      .toEqual(["gemini-3.5-flash-lite", "Hello", "Error"]);
    expect(usedModel()).toBe("gemini-3.5-flash-lite");
  });
});

describe("the label", () => {
  it.each([
    ["gemini-3.5-flash-lite", "Gemini 3.5 Flash Lite"],
    // Saved replies keep what they were saved with.
    ["gemini-2.5-flash", "Gemini 2.5 Flash"],
  ])("%s reads %s", (model, label) => {
    expect(formatModelName(model)).toBe(label);
  });
});
