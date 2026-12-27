import { inspect } from "node:util";
import { DocumentExtractionStatus } from "@prisma/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Every provider makes the number of cards or questions asked for, and a reply
// Groq rejects is still read. The providers are real; only `fetch` is stubbed.

const mocks = vi.hoisted(() => ({
  gemini: false,
  recordProviderUsage: vi.fn(),
}));

vi.mock("@/src/lib/db/client", () => ({ prisma: {} }));
vi.mock("@/src/lib/config/env", () => ({
  env: { groqApiKey: "gsk_test", openrouterApiKey: "sk-or-test", openrouterChatModel: "openrouter/test" },
}));
vi.mock("@/src/lib/config/public-env", () => ({ publicEnv: {} }));
vi.mock("@/src/features/usage/server/gemini-day", async () => (await import("./support/open-gemini")).openGeminiDay);
vi.mock("@/src/features/usage/server/gemini-limit", async () => (await import("./support/open-gemini")).openGeminiLimit);
vi.mock("@/src/features/usage/server/meter", () => ({
  recordProviderUsage: mocks.recordProviderUsage,
  isUsageLimitError: () => false,
}));
vi.mock("@/src/lib/ai/gemini/client", () => ({
  isGeminiConfigured: () => mocks.gemini,
  geminiApiKey: "gemini-key",
  geminiFlashcardModel: "gemini-test",
  geminiQuizModel: "gemini-test",
  geminiSummaryModel: "gemini-test",
  reportGeminiUsage: vi.fn(),
}));

import type { AiDocumentContext } from "@/src/lib/ai/grounding/fallback";
import {
  cleanStudyItems,
  generateFlashcardsWithFallback,
  generateQuizWithFallback,
  generateSummaryWithFallback,
} from "@/src/lib/ai/pipelines/document-generation";
import { completeStructured, getGroqProvider } from "@/src/lib/ai/providers/index";
import { ProviderRequestError } from "@/src/lib/ai/provider-errors";
import {
  DEFAULT_CHAT_QUIZ_QUESTIONS,
  detectQuizIntent,
  MAX_QUIZ_QUESTIONS,
} from "@/src/features/study-partner/domain/quiz-intent";
import { studySetOutputTokens } from "@/src/features/usage/domain/estimates";

/** Stands for whatever a model wrote; it must never reach a log or an error. */
const MARKER = "ZEBRAFISH";

const document: AiDocumentContext = {
  title: "Plant Biology",
  notes: "Leaves turn light into sugar.",
  summary: null,
  fileName: null,
  hasPdfSource: false,
  file: undefined,
  extractionStatus: DocumentExtractionStatus.PENDING,
  extractedText: "",
};

const kinds = ["flashcards", "quiz"] as const;
type Kind = (typeof kinds)[number];

const listKey = { flashcards: "cards", quiz: "questions" } as const;

function item(kind: Kind, n: number) {
  return kind === "flashcards"
    ? { prompt: `${MARKER} prompt ${n}`, answer: `${MARKER} answer ${n}` }
    : {
        prompt: `${MARKER} prompt ${n}`,
        choices: ["a", "b", "c", "d"],
        correctChoice: 0,
        explanation: `${MARKER} because ${n}`,
      };
}

function items(kind: Kind, count: number) {
  return Array.from({ length: count }, (_, index) => item(kind, index + 1));
}

function body(kind: Kind, list: unknown[]) {
  return JSON.stringify({ [listKey[kind]]: list });
}

function generate(kind: Kind, count: number) {
  return kind === "flashcards"
    ? generateFlashcardsWithFallback(document, count)
    : generateQuizWithFallback(document, { questionCount: count });
}

const fetchMock = vi.fn();
const logged: unknown[][] = [];
const usage = { prompt_tokens: 900, completion_tokens: 700 };

function json(payload: unknown, status = 200) {
  return new Response(JSON.stringify(payload), { status });
}

function chatReply(content: string) {
  return json({ choices: [{ message: { content } }], usage });
}

function geminiReply(text: string) {
  return json({ candidates: [{ content: { parts: [{ text }] } }] });
}

function rejection(failedGeneration?: string, extra: Record<string, unknown> = {}) {
  return json(
    {
      error: {
        message: "Failed to validate JSON.",
        type: "invalid_request_error",
        code: "json_validate_failed",
        ...(failedGeneration === undefined ? {} : { failed_generation: failedGeneration }),
      },
      ...extra,
    },
    400,
  );
}

/** Groq answers first with `groq`; OpenRouter, next in line, with `next`. */
function providers(groq: () => Response, next: () => Response) {
  fetchMock.mockImplementation(async (url: string) =>
    url.includes("groq") ? groq() : next(),
  );
}

function sent(call = 0) {
  return JSON.parse(fetchMock.mock.calls[call][1].body as string);
}

function usageFrom(provider: string) {
  return mocks.recordProviderUsage.mock.calls
    .map(([entry]) => entry)
    .filter((entry) => entry.provider === provider);
}

beforeEach(() => {
  mocks.gemini = false;
  mocks.recordProviderUsage.mockClear();
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
  logged.length = 0;
  for (const level of ["log", "info", "warn", "error"] as const) {
    vi.spyOn(console, level).mockImplementation((...args) => {
      logged.push(args);
    });
  }
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function rule(kind: Kind, count: number) {
  const [many, one] =
    kind === "flashcards" ? ["flashcards", "flashcard"] : ["questions", "question"];

  return `- Create ${count} ${many}. If the material does not support that many good, different ones, create as many as it does, down to 4. Never repeat a ${one} or pad with trivia. Never ask about the same fact twice in different words.`;
}

describe.each(kinds)("asking for 30 %s", (kind) => {
  it("tells a fallback the number, its bounds and room to write it", async () => {
    fetchMock.mockImplementation(async () => chatReply(body(kind, items(kind, 30))));

    const result = await generate(kind, 30);

    expect(result.value).toHaveLength(30);
    const request = sent();
    expect(request.response_format.json_schema.schema.properties[listKey[kind]]).toMatchObject({
      minItems: 4,
      maxItems: 30,
    });
    expect(request.max_tokens).toBe(
      Math.max(4096, Math.ceil(studySetOutputTokens(kind, 30) * 1.5)),
    );
    expect(request.messages[0].content).toContain(rule(kind, 30));
  });

  it("tells Gemini the same, thinking as little as it can", async () => {
    mocks.gemini = true;
    const timeout = vi.spyOn(AbortSignal, "timeout");
    fetchMock.mockImplementation(async () => geminiReply(body(kind, items(kind, 30))));

    const result = await generate(kind, 30);

    expect(result.provider).toBe("GEMINI");
    const request = sent();
    expect(request.generationConfig.thinkingConfig).toEqual({ thinkingLevel: "minimal" });
    expect(request.generationConfig.responseJsonSchema.properties[listKey[kind]]).toMatchObject({
      minItems: 4,
      maxItems: 30,
    });
    expect(request.contents[0].parts[0].text).toContain(rule(kind, 30));
    expect(timeout).toHaveBeenCalledWith(90_000);
  });

  it("gives a fallback 90 seconds", async () => {
    const timeout = vi.spyOn(AbortSignal, "timeout");
    fetchMock.mockImplementation(async () => chatReply(body(kind, items(kind, 30))));

    await generate(kind, 30);

    expect(timeout.mock.calls).toEqual([[90_000]]);
  });
});

describe.each(["Gemini", "a fallback"])("what %s sends back", (who) => {
  function answer(kind: Kind, list: unknown[]) {
    mocks.gemini = who === "Gemini";
    fetchMock.mockImplementation(async () =>
      mocks.gemini ? geminiReply(body(kind, list)) : chatReply(body(kind, list)),
    );
  }

  it.each(kinds)("drops repeated %s and keeps the number asked for", async (kind) => {
    const list = items(kind, 30);
    list.splice(3, 0, { ...list[0]!, prompt: `  ${MARKER.toLowerCase()}   PROMPT, 1?` });
    list.splice(10, 0, list[5]!);
    answer(kind, list);

    const result = await generate(kind, 30);

    expect(result.value.map((entry) => entry.prompt)).toEqual(
      items(kind, 30).map((entry) => entry.prompt),
    );
  });

  it.each(kinds)("trims extra %s", async (kind) => {
    answer(kind, items(kind, 14));

    expect((await generate(kind, 10)).value).toHaveLength(10);
  });

  it.each(kinds)("saves fewer %s than asked for, with no error", async (kind) => {
    answer(kind, items(kind, 14));

    expect((await generate(kind, 20)).value).toHaveLength(14);
  });

  it.each(kinds)("fails on 3 usable %s, counted after repeats", async (kind) => {
    answer(kind, [...items(kind, 3), item(kind, 1), { prompt: "" }, null]);

    await expect(generate(kind, 20)).rejects.toThrow();

    const source = who === "Gemini" ? "Gemini" : "The model";
    const many = kind === "flashcards" ? "flashcards" : "quiz questions";
    expect(logged[0]?.[0]).toContain(`${source} did not return enough usable ${many}.`);
  });
});

describe("a quiz with no number asked for", () => {
  it.each(["Gemini", "a fallback"])("holds up to 10 from %s", async (who) => {
    mocks.gemini = who === "Gemini";
    fetchMock.mockImplementation(async () =>
      mocks.gemini
        ? geminiReply(body("quiz", items("quiz", 14)))
        : chatReply(body("quiz", items("quiz", 14))),
    );

    const result = await generateQuizWithFallback(document);

    expect(DEFAULT_CHAT_QUIZ_QUESTIONS).toBe(10);
    expect(result.value).toHaveLength(10);
    const request = sent();
    const schema = mocks.gemini
      ? request.generationConfig.responseJsonSchema
      : request.response_format.json_schema.schema;
    expect(schema.properties.questions).toMatchObject({ minItems: 4, maxItems: 10 });
    expect(
      mocks.gemini ? request.contents[0].parts[0].text : request.messages[0].content,
    ).toContain(rule("quiz", 10));
  });
});

describe("cleanStudyItems", () => {
  const clean = (...prompts: string[]) =>
    cleanStudyItems(
      prompts.map((prompt) => ({ prompt })),
      30,
    ).map((entry) => entry.prompt);

  it("compares prompts without case, sentence punctuation or extra spaces", () => {
    expect(clean("What is DNA?", "what  is DNA", "What, is DNA?", "What is DNA…")).toEqual([
      "What is DNA?",
    ]);
  });

  it.each([
    ["What is C?", "What is C#?"],
    ["What is 5 - 3?", "What is 5 / 3?"],
    ["Square of -3?", "Square of 3?"],
    ["What is n!?", "What is n?"],
    ["What is 50%?", "What is 50?"],
    ["What is 10²?", "What is 102?"],
    ["x + 1", "x - 1"],
    ["What is 3.5?", "What is 35?"],
    ["What is 1,000?", "What is 1000?"],
    ["What is f'?", "What is f?"],
    ["What does ?. do?", "What does do?"],
  ])("keeps %j and %j apart", (first, second) => {
    expect(clean(first, second)).toEqual([first, second]);
  });

  it.each([
    ["What is DNA?", "What is “DNA”?"],
    ["What is DNA?", 'What is "DNA"?'],
    ["What is DNA?", "What is 'DNA'?"],
    ["What is DNA?", "What is ‘DNA’?"],
    ["What is the cell's wall?", "What is the cell’s wall?"],
    ["What is server-only?", "What is server\u2011only?"],
    ["What is server-only?", "What is server\u2010only?"],
    ["DNAとは何ですか", "DNAとは何ですか。"],
    ["DNAとは何ですか", "DNAとは何ですか？"],
    ["水は、何度で沸騰しますか？", "水は何度で沸騰しますか"],
    ["「DNA」とは何ですか？", "DNAとは何ですか？"],
  ])("takes %j and %j for one question", (first, second) => {
    expect(clean(first, second)).toEqual([first]);
  });

  it("tells apart prompts written in another script", () => {
    expect(clean("水は何度で沸騰しますか？", "氷は何度で溶けますか？", "Что такое ДНК?", "что такое днк")).toEqual([
      "水は何度で沸騰しますか？",
      "氷は何度で溶けますか？",
      "Что такое ДНК?",
    ]);
    // Vowel signs are marks, not punctuation: these are different words.
    expect(clean("की", "कू")).toEqual(["की", "कू"]);
  });
});

/** A rejected reply with the faults seen in real ones. */
function faulty(kind: Kind, count: number, broken: number) {
  const list: Array<Record<string, unknown>> = items(kind, count);
  const entry = { ...list[broken]! };

  // Cut short, or short of choices.
  if (kind === "flashcards") delete entry.answer;
  else if (broken === count - 1) delete entry.explanation;
  else entry.choices = ["a", "b", "c"];

  list[broken] = entry;
  return body(kind, list);
}

describe.each(kinds)("a set of %s that Groq rejects", (kind) => {
  const fallbackSet = () => chatReply(body(kind, items(kind, 5)));

  it.each([
    ["22 with the last cut short", () => faulty(kind, 22, 21), 21],
    ["35 with one broken", () => faulty(kind, 35, 7), 30],
    ["35 good ones", () => body(kind, items(kind, 35)), 30],
    ["a fenced reply after reasoning", () => `<think>hm</think>\n\`\`\`json\n${body(kind, items(kind, 12))}\n\`\`\``, 12],
  ])("is read: %s", async (_name, text, kept) => {
    providers(() => rejection(text()), fallbackSet);

    const result = await generate(kind, 30);

    expect(result.provider).toBe("GROQ");
    expect(result.value).toHaveLength(kept);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(inspect(logged, { depth: 9 })).not.toContain(MARKER);
  });

  it("counts the tokens once, as not measured when Groq reports none", async () => {
    const text = body(kind, items(kind, 30));
    providers(() => rejection(text), fallbackSet);

    await generate(kind, 30);

    const chars = sent().messages.reduce(
      (total: number, message: { content: string }) => total + message.content.length,
      0,
    );
    expect(mocks.recordProviderUsage.mock.calls).toEqual([
      [
        {
          provider: "GROQ",
          model: getGroqProvider()!.structuredModel,
          inputTokens: Math.ceil(chars / 4),
          outputTokens: Math.ceil(text.length / 4),
          measured: false,
        },
      ],
    ]);
  });

  it("counts what Groq reports as measured", async () => {
    providers(() => rejection(body(kind, items(kind, 30)), { usage }), fallbackSet);

    await generate(kind, 30);

    expect(usageFrom("GROQ")).toEqual([
      expect.objectContaining({ inputTokens: 900, outputTokens: 700, measured: true }),
    ]);
  });

  it.each([
    ["3 usable items", body(kind, [...items(kind, 3), { prompt: MARKER }])],
    ["broken JSON", `{"${listKey[kind]}": [ ${MARKER}`],
  ])("goes to the next provider on %s, still counted once", async (_name, text) => {
    providers(() => rejection(text), fallbackSet);

    const result = await generate(kind, 30);

    expect(result.provider).toBe("OPENROUTER");
    expect(usageFrom("GROQ")).toHaveLength(1);
    expect(logged.length).toBeGreaterThan(0);
    expect(inspect(logged, { depth: 9 })).not.toContain(MARKER);
  });

  it.each([
    ["missing", undefined],
    ["empty", ""],
  ])("goes to the next provider when the text is %s, counting nothing", async (_name, text) => {
    providers(() => rejection(text), fallbackSet);

    expect((await generate(kind, 30)).provider).toBe("OPENROUTER");
    expect(usageFrom("GROQ")).toEqual([]);
  });

  it("counts reported usage even with no text", async () => {
    providers(() => rejection(undefined, { usage }), fallbackSet);

    await generate(kind, 30);

    expect(usageFrom("GROQ")).toEqual([
      expect.objectContaining({ inputTokens: 900, outputTokens: 700, measured: true }),
    ]);
  });

  it("is not recovered from any other provider", async () => {
    fetchMock.mockImplementation(async () => rejection(body(kind, items(kind, 30))));

    await expect(generate(kind, 30)).resolves.toMatchObject({ provider: "GROQ" });
    fetchMock.mockReset();
    providers(
      () => json({ error: { message: "busy" } }, 429),
      () => rejection(body(kind, items(kind, 30))),
    );

    await expect(generate(kind, 30)).rejects.toThrow();
  });
});

describe("other calls", () => {
  const schema = { type: "object", properties: {}, additionalProperties: false };
  const messages = [{ role: "user" as const, content: "x" }];

  it("do not read a rejected reply, and fail as before", async () => {
    fetchMock.mockImplementation(async () => rejection(`{"a":"${MARKER}"}`));

    const error = await completeStructured(getGroqProvider()!, messages, {
      schemaName: "card",
      schema,
    }).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(ProviderRequestError);
    expect((error as Error).message).toBe("Failed to validate JSON.");
    expect(mocks.recordProviderUsage).not.toHaveBeenCalled();
  });

  it("keep Groq's message and wait when there is nothing to recover", async () => {
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ error: { message: "Slow down", code: "rate_limit_exceeded" } }), {
        status: 429,
        headers: { "retry-after": "38" },
      }),
    );

    const error = await completeStructured(getGroqProvider()!, messages, {
      schemaName: "card",
      schema,
      recoverRejected: true,
    }).catch((caught: unknown) => caught);

    expect((error as Error).message).toBe("Slow down");
    expect((error as ProviderRequestError).details).toMatchObject({
      kind: "rate_limited",
      retryAfterSeconds: 38,
    });
  });

  it("never quote the text when it is not JSON", async () => {
    fetchMock.mockImplementation(async () => rejection(`${MARKER} not json`));

    await expect(
      completeStructured(getGroqProvider()!, messages, {
        schemaName: "quiz",
        schema,
        recoverRejected: true,
      }),
    ).rejects.toThrow(/^Groq returned invalid JSON\.$/);
  });

  it("still time out at 60 seconds", async () => {
    const timeout = vi.spyOn(AbortSignal, "timeout");
    fetchMock.mockImplementation(async () => chatReply("{}"));

    await generateSummaryWithFallback(document);
    await completeStructured(getGroqProvider()!, messages, { schemaName: "card", schema });

    expect(timeout.mock.calls).toEqual([[60_000], [60_000]]);
  });
});

describe("asking for a number in chat", () => {
  it.each([
    ["quiz me with 25 questions", 25],
    ["make a quiz with thirty questions", 30],
    ["quiz me with 50 questions", 30],
    ["give me a quiz with twenty-five questions", 25],
    ["give me a quiz with twenty five questions", 25],
    ["make a quiz with thirteen questions", 13],
    ["make a quiz with twenty-one questions", 21],
    ["make a quiz with four questions", 4],
    ["make a quiz with fifty-five questions", 30],
  ])("reads %j as %i", (message, count) => {
    expect(MAX_QUIZ_QUESTIONS).toBe(30);
    expect(detectQuizIntent(message)?.questionCount).toBe(count);
  });

  it.each([
    ["quiz me on loans with thirty-year terms", "loans with thirty-year terms"],
    ["quiz me on loans with twenty-five-year terms", "loans with twenty-five-year terms"],
    ["quiz me on cells with twenty-five questions", "cells"],
    ["quiz me on cells with thirty", "cells"],
  ])("reads the topic of %j as %j", (message, topic) => {
    expect(detectQuizIntent(message)?.topic).toBe(topic);
  });

  it.each([
    ["make a thirty-question quiz", 30],
    ["make a twenty-five-question quiz", 25],
    ["make a 30-question quiz", 30],
  ])("reads %j as %i", (message, count) => {
    expect(detectQuizIntent(message)?.questionCount).toBe(count);
  });

  it.each([
    "quiz me on cells with twenty-five questions",
    "quiz me on twenty five questions about cells",
  ])("leaves no half number in the topic of %j", (message) => {
    expect(detectQuizIntent(message)?.topic ?? "").not.toMatch(/twenty|five/i);
  });
});
