import { AiProvider, DocumentExtractionStatus, Prisma, UsageFeature } from "@prisma/client";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// What a student is charged for a set of cards or questions. The real actions,
// chat route, provider clients and meter run here; what is faked is the
// network, the database and storage.

const mocks = vi.hoisted(() => ({
  user: { id: "owner", timeZone: "UTC" },
  openPeriod: vi.fn(),
  reserve: vi.fn(),
  settle: vi.fn(),
  release: vi.fn(),
  snapshot: vi.fn(),
  preferences: vi.fn(),
  findDocument: vi.fn(),
  listDocuments: vi.fn(),
  updateDocument: vi.fn(),
  findCollection: vi.fn(),
  findAttempt: vi.fn(),
  createSession: vi.fn(),
  findMessage: vi.fn(),
  transaction: vi.fn(),
  revalidatePath: vi.fn(),
  download: vi.fn(),
  extract: vi.fn(),
}));

class Redirected extends Error {
  constructor(readonly url: string) {
    super(`redirected to ${url}`);
  }
}

vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidatePath }));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Redirected(url);
  },
}));
vi.mock("@/src/lib/config/env", () => ({
  env: { geminiApiKey: "fixture", groqApiKey: "fixture", openrouterApiKey: "fixture", openrouterChatModel: "openrouter/test" },
  isProduction: false,
}));
vi.mock("@/src/lib/config/public-env", () => ({ publicEnv: {} }));
vi.mock("@/src/lib/pdf/extraction", () => ({ extractPdfMarkdown: mocks.extract }));
// Only the calls listed here exist outside a transaction, so a set changed any
// other way than inside one fails the test.
vi.mock("@/src/lib/db/client", () => ({
  prisma: {
    document: {
      findFirst: mocks.findDocument,
      findMany: mocks.listDocuments,
      update: mocks.updateDocument,
    },
    collection: { findFirst: mocks.findCollection },
    quizAttempt: { findFirst: mocks.findAttempt },
    quizSet: { findMany: async () => [] },
    chatSession: { create: mocks.createSession },
    chatMessage: { findFirst: mocks.findMessage },
    $transaction: mocks.transaction,
  },
}));
vi.mock("@/src/lib/supabase/server", () => ({
  createServerSupabaseClient: async () => supabase,
}));
vi.mock("@/src/server/auth/session", () => ({
  requireOnboardedAppUser: async () => mocks.user,
}));
vi.mock("@/src/server/guards/require-api-user", () => ({
  requireApiUser: async () => ({
    ok: true,
    appUser: mocks.user,
    supabase,
    finalizeResponse: (response: Response) => response,
  }),
}));
vi.mock("@/src/server/guards/rate-limit", () => ({
  checkRateLimit: async () => ({ ok: true }),
  rateLimits: { chat: {} },
  retryAfterSeconds: vi.fn(),
}));
vi.mock("@/src/features/settings/server/read", () => ({ readPreferences: mocks.preferences }));
vi.mock("@/src/features/usage/server/gemini-day", async () => (await import("./support/open-gemini")).openGeminiDay);
vi.mock("@/src/features/usage/server/period", async (importActual) => ({
  adjustForAbsorbedCredits: (
    await importActual<typeof import("@/src/features/usage/server/period")>()
  ).adjustForAbsorbedCredits,
  sweepExpiredReservations: vi.fn(),
  openPeriod: mocks.openPeriod,
  reserveCreditsWithEntry: mocks.reserve,
  settleReservation: mocks.settle,
  releaseReservation: mocks.release,
  readUsageSnapshot: mocks.snapshot,
}));

import { POST } from "@/app/api/study-partner/messages/route";
import { checkRegenerateAction, regeneratePartAction } from "@/src/features/documents/actions/regenerate";
import type { RegeneratePrices } from "@/src/features/documents/domain/regenerate";
import { buildDocumentGroundingContext } from "@/src/features/documents/server/grounding";
import { generateFlashcardsAction } from "@/src/features/flashcards/actions/flashcards";
import { generateRemediationFlashcardsAction } from "@/src/features/flashcards/actions/remediation";
import {
  generateCollectionQuizAction,
  generateQuizAction,
  quoteCollectionQuizAction,
} from "@/src/features/quizzes/actions/generate";
import { buildCollectionGroundingContext } from "@/src/features/documents/server/collection-grounding";
import { creditsFor, estimateTokensFromChars } from "@/src/features/usage/domain/credits";
import {
  estimateStudySet,
  regeneratePrices,
  storedSourceSize,
  studySetOutputTokens,
  studySetPrices,
  studySourceSize,
} from "@/src/features/usage/domain/estimates";
import { recordProviderUsage, runMetered, UsageLimitError } from "@/src/features/usage/server/meter";
import { adjustForAbsorbedCredits } from "@/src/features/usage/server/period";

const supabase = { storage: { from: () => ({ download: mocks.download }) } } as never;

const CHOOSE = "Choose 10, 20 or 30.";
const CHANGED = "The price changed. Check it and try again.";
const words = (count: number) =>
  Array.from({ length: count }, (_, index) => `word${index}`).join(" ");

type Row = {
  id: string;
  userId: string;
  title: string;
  content: string;
  storageBucket: string | null;
  storagePath: string | null;
  originalFileName: string | null;
  fileMimeType: string | null;
  fileSizeBytes: number | null;
  pageCount: number | null;
  extractedText: string | null;
  extractionStatus: DocumentExtractionStatus;
  ingestionStatus: string;
  summary: { content: string } | null;
  flashcardSet: { id: string; _count: { cards: number } } | null;
  quizSet: { id: string; _count: { questions: number } } | null;
};

const row = (overrides: Partial<Row> = {}): Row => ({
  id: "doc",
  userId: "owner",
  title: "Biology",
  content: words(2_000),
  storageBucket: null,
  storagePath: null,
  originalFileName: null,
  fileMimeType: null,
  fileSizeBytes: null,
  pageCount: null,
  extractedText: null,
  extractionStatus: DocumentExtractionStatus.PENDING,
  ingestionStatus: "READY",
  summary: null,
  flashcardSet: null,
  quizSet: null,
  ...overrides,
});

const pdf = {
  storageBucket: "documents",
  storagePath: "owner/doc.pdf",
  originalFileName: "doc.pdf",
  fileMimeType: "application/pdf",
};

/** The rows the database holds. Reads honour the owner, as the real ones do. */
let stored: Row[] = [];
let collection: {
  id: string;
  userId: string;
  name: string;
  quizSet: { id: string } | null;
  documents: Row[];
};

const contextOf = (document: Row) => buildDocumentGroundingContext(document, supabase);
const sizeOf = async (document: Row) => studySourceSize([await contextOf(document)]);

type Kind = "flashcards" | "quiz";

// ------------------------------------------------------------- providers

function items(kind: Kind, count: number) {
  return Array.from({ length: count }, (_, index) =>
    kind === "flashcards"
      ? { prompt: `Prompt ${index + 1}`, answer: `Answer ${index + 1}` }
      : {
          prompt: `Prompt ${index + 1}`,
          choices: ["a", "b", "c", "d"],
          correctChoice: 0,
          explanation: `Because ${index + 1}`,
        },
  );
}

const written = (kind: Kind, count: number) =>
  JSON.stringify({ [kind === "flashcards" ? "cards" : "questions"]: items(kind, count) });

type Ask = { provider: "GEMINI" | "GROQ" | "OPENROUTER"; kind: Kind; count: number };

/** Every request for a set, in order, with the number it asked for. */
let asks: Ask[] = [];
/** Prompt tokens Gemini reports for a summary. */
let summaryTokens: number;
/** What Gemini writes as a summary, when it matters. */
let longSummary: string | null;
/** Answers a request for a set. By default Gemini makes all it was asked for. */
let answer: (ask: Ask) => Response;

const geminiReply = (text: string, input = 1_000, output = 200) =>
  Response.json({
    candidates: [{ content: { parts: [{ text }] } }],
    usageMetadata: { promptTokenCount: input, candidatesTokenCount: output },
  });

const chatReply = (content: string, input = 1_000, output = 200) =>
  Response.json({
    choices: [{ message: { content }, finish_reason: "stop" }],
    usage: { prompt_tokens: input, completion_tokens: output },
  });

const busy = () => Response.json({ error: { message: "busy" } }, { status: 429 });

const fetchMock = vi.fn(async (input: string, init: RequestInit) => {
  const body = JSON.parse(String(init.body));
  const provider = input.includes("googleapis")
    ? "GEMINI"
    : input.includes("groq")
      ? "GROQ"
      : "OPENROUTER";
  const schema =
    provider === "GEMINI"
      ? body.generationConfig?.responseJsonSchema
      : body.response_format?.json_schema.schema;

  if (!schema) {
    // A summary, or the name of a chat.
    return provider === "GEMINI" ? geminiReply(longSummary ?? "Overview\nText", summaryTokens) : chatReply("A title");
  }

  const kind = schema.properties.cards ? "flashcards" : "quiz";
  const list = schema.properties.cards ?? schema.properties.questions;
  const ask: Ask = { provider, kind, count: list.maxItems };

  expect(JSON.stringify(body)).toContain(`- Create ${ask.count} `);
  asks.push(ask);

  return answer(ask);
});

// ---------------------------------------------------------------- saving

const tx = {
  flashcardSet: { findUnique: vi.fn(), create: vi.fn(), update: vi.fn() },
  flashcard: { deleteMany: vi.fn() },
  quizSet: { findUnique: vi.fn(), findMany: async () => [], create: vi.fn(), update: vi.fn() },
  quizQuestion: { deleteMany: vi.fn() },
  quizAttempt: { deleteMany: vi.fn() },
  summary: { upsert: vi.fn() },
  document: { update: vi.fn() },
  progressEvent: { create: vi.fn() },
  chatMessage: { updateMany: vi.fn() },
  $queryRaw: async () => [],
};

const taken = () =>
  new Prisma.PrismaClientKnownRequestError("Unique constraint failed", {
    code: "P2002",
    clientVersion: "test",
  });

// --------------------------------------------------------------- actions

type State = { message?: string; quote?: number };
type Action = (state: State, form: FormData) => Promise<State>;

/** Runs an action, giving the address it went to or the state it returned. */
async function submit(action: Action, fields: Record<string, string | undefined>) {
  const form = new FormData();

  for (const [name, value] of Object.entries(fields)) {
    if (value !== undefined) form.set(name, value);
  }

  try {
    return { state: await action({}, form), url: null };
  } catch (error) {
    if (error instanceof Redirected) return { state: null, url: error.url };
    throw error;
  }
}

const generators = [
  { name: "flashcards", kind: "flashcards", action: generateFlashcardsAction, ids: { documentId: "doc" }, find: mocks.findDocument },
  { name: "document quiz", kind: "quiz", action: generateQuizAction, ids: { documentId: "doc" }, find: mocks.findDocument },
  { name: "collection quiz", kind: "quiz", action: generateCollectionQuizAction, ids: { collectionId: "col" }, find: mocks.findCollection },
] as const;

type Generator = (typeof generators)[number];

const press = (generator: Generator, count?: string, quotedCredits?: string) =>
  submit(generator.action, { ...generator.ids, count, quotedCredits });

/** The price the student was shown, from the "price changed" answer to 0. */
async function shownPrice(generator: Generator, count: string) {
  const { state } = await press(generator, count, "0");

  return state!.quote!;
}

const held = () => mocks.reserve.mock.calls.map(([input]) => input.estimatedCredits as number);
const settled = () => mocks.settle.mock.calls.map(([input]) => input);

function expectNothingRan() {
  expect(fetchMock).not.toHaveBeenCalled();
  expect(mocks.reserve).not.toHaveBeenCalled();
  expect(mocks.transaction).not.toHaveBeenCalled();
}

beforeEach(() => {
  vi.resetAllMocks();
  for (const level of ["info", "warn", "error"] as const) {
    vi.spyOn(console, level).mockImplementation(() => {});
  }

  stored = [row()];
  collection = {
    id: "col",
    userId: "owner",
    name: "Finals",
    quizSet: null,
    documents: [row({ id: "a", title: "A" }), row({ id: "b", title: "B" })],
  };
  asks = [];
  summaryTokens = 1_000;
  longSummary = null;
  answer = ({ provider, kind, count }) =>
    provider === "GEMINI" ? geminiReply(written(kind, count)) : chatReply(written(kind, count));

  vi.stubGlobal("fetch", fetchMock);

  mocks.openPeriod.mockResolvedValue({ id: "period", geminiRequests: 0, geminiRequestAllowance: 18 });
  mocks.reserve.mockResolvedValue({ id: "entry" });
  mocks.settle.mockResolvedValue(true);
  mocks.release.mockResolvedValue(true);
  mocks.snapshot.mockResolvedValue({ remainingCredits: 900, allowanceCredits: 1_000 });
  mocks.preferences.mockResolvedValue({ preferredProvider: "GEMINI" });
  mocks.createSession.mockResolvedValue({ id: "chat" });
  mocks.updateDocument.mockResolvedValue({});
  mocks.download.mockResolvedValue({ data: null, error: new Error("no file") });
  mocks.findDocument.mockImplementation(async ({ where }) =>
    stored.find((entry) => entry.id === where.id && entry.userId === where.userId) ?? null);
  mocks.listDocuments.mockImplementation(async ({ where }) =>
    stored.filter((entry) => entry.userId === where.userId));
  mocks.findCollection.mockImplementation(async ({ where }) =>
    where.id === collection.id && where.userId === collection.userId ? collection : null);
  mocks.transaction.mockImplementation(async (work: (client: typeof tx) => unknown) => work(tx));
  tx.flashcardSet.findUnique.mockResolvedValue(null);
  tx.quizSet.findUnique.mockResolvedValue(null);
  tx.quizSet.create.mockResolvedValue({ id: "quiz" });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe.each(generators)("making a set: $name", (generator) => {
  const { kind } = generator;

  it.each([undefined, "", "15", "40", "1e1", "20 "])("refuses a count of %j before any query", async (count) => {
    const { state } = await press(generator, count, "999");

    expect(state).toEqual({ message: CHOOSE });
    expect(generator.find).not.toHaveBeenCalled();
    expectNothingRan();
  });

  it("refuses one that is not the student's", async () => {
    stored = [row({ userId: "someone-else" })];
    collection.userId = "someone-else";
    const { state } = await press(generator, "20", "999");

    expect(state!.message).toMatch(/not found\.$/);
    expect(state!.quote).toBeUndefined();
    expectNothingRan();
  });

  it("runs nothing when the price is higher than the one shown", async () => {
    const price = await shownPrice(generator, "20");
    const { state } = await press(generator, "20", String(price - 1));

    expect(state).toEqual({ message: CHANGED, quote: price });
    expectNothingRan();
  });

  it.each([undefined, "", "abc", "-500", "1e9", "500.5", " 500", "Infinity"])(
    "takes a shown price of %j for 0",
    async (quotedCredits) => {
      const { state } = await press(generator, "20", quotedCredits);

      expect(state).toEqual({ message: CHANGED, quote: expect.any(Number) });
      expect(state!.quote).toBeGreaterThan(0);
      expectNothingRan();
    },
  );

  it("holds the server's price, whatever was posted above it", async () => {
    const price = await shownPrice(generator, "20");

    expect((await press(generator, "20", String(price))).url).not.toBeNull();
    expect((await press(generator, "20", "999999")).url).not.toBeNull();
    expect(held()).toEqual([price, price]);
  });

  it.each([10, 20, 30])("asks for %i and saves them all", async (count) => {
    const { url } = await press(generator, String(count), "999");

    expect(asks).toEqual([{ provider: "GEMINI", kind, count }]);
    const { create } = kind === "quiz" ? tx.quizSet : tx.flashcardSet;
    const { data } = create.mock.calls[0]![0];
    expect((data.questions ?? data.cards).create).toHaveLength(count);
    expect(url).toContain("notice=");
    expect(url).not.toContain("asked");
  });

  it("says how many were asked for when fewer are saved", async () => {
    answer = () => geminiReply(written(kind, 21));

    expect((await press(generator, "30", "999")).url).toMatch(/&asked=30$/);
    expect((await press(generator, "20", "999")).url).not.toContain("asked");
  });

  it("asks for 13 from 134 words, at the price of 13", async () => {
    stored = [row({ content: words(134) })];
    collection.documents = [row({ id: "a", content: words(60) }), row({ id: "b", content: words(74) })];
    const price = await shownPrice(generator, "30");
    const { url } = await press(generator, "30", String(price));

    expect(asks).toEqual([{ provider: "GEMINI", kind, count: 13 }]);
    expect(held()).toEqual([price]);
    // The student's own number, not the limited one.
    expect(url).toMatch(/&asked=30$/);

    const size = generator.name === "collection quiz"
      ? studySourceSize([(await buildCollectionGroundingContext(collection, collection.documents, supabase)).source])
      : await sizeOf(stored[0]!);
    expect(price).toBe(estimateStudySet({ size, kind, count: 13 }).credits);
  });

  it("charges the price shown when two providers cost more", async () => {
    const price = await shownPrice(generator, "20");
    answer = ({ provider }) =>
      provider === "GEMINI"
        ? geminiReply(written(kind, 3), 50_000, 0)
        : chatReply(written(kind, 20), 10_000, 0);
    await press(generator, "20", String(price));

    expect(asks.map((ask) => ask.provider)).toEqual(["GEMINI", "GROQ"]);
    // The usage panel reads the entry, so it has to say what was charged. The
    // tokens are all there, and the real cost is in the log.
    expect(settled()).toEqual([
      expect.objectContaining({
        actualCredits: price, chargedCredits: price, geminiCalls: 1, inputTokens: 60_000,
      }),
    ]);
    expect(console.info).toHaveBeenCalledExactlyOnceWith("[usage] quote cap applied", {
      entryId: "entry", actualCredits: 560, chargedCredits: price,
    });
  });

  it("charges what it cost when that is less than the price", async () => {
    await press(generator, "20", "999");

    // (1000 + 4×200) / 100.
    expect(settled()).toEqual([expect.objectContaining({ actualCredits: 18, chargedCredits: 18 })]);
  });

  it("costs 0 and touches nothing when no provider's answer is usable", async () => {
    answer = ({ provider }) =>
      provider === "GEMINI" ? geminiReply(written(kind, 3)) : chatReply(written(kind, 3));
    const { state } = await press(generator, "20", "999");

    expect(state!.message).toBeTruthy();
    expect(state!.quote).toBeUndefined();
    expect(asks).toHaveLength(3);
    expect(mocks.transaction).not.toHaveBeenCalled();
    // The tokens and the Gemini request were still used.
    expect(settled()).toEqual([
      expect.objectContaining({
        actualCredits: 0, chargedCredits: 0, inputTokens: 3_000, outputTokens: 600, geminiCalls: 1,
      }),
    ]);
  });

  it("costs 0 when the set can't be saved", async () => {
    mocks.transaction.mockRejectedValue(new Error("database down"));
    const { state } = await press(generator, "20", "999");

    expect(state!.message).toMatch(/generation failed\. Try again in a moment\.$/);
    expect(settled()).toEqual([
      expect.objectContaining({ actualCredits: 0, chargedCredits: 0, inputTokens: 1_000, geminiCalls: 1 }),
    ]);
  });

  it("gives the hold back when no provider answered", async () => {
    answer = busy;
    await press(generator, "20", "999");

    expect(mocks.release).toHaveBeenCalledOnce();
    expect(mocks.settle).not.toHaveBeenCalled();
  });

  it("reads a reply Groq rejected, charging its estimated tokens up to the price", async () => {
    mocks.preferences.mockResolvedValue({ preferredProvider: "GROQ" });
    const price = await shownPrice(generator, "30");
    const rejected = (failed_generation: string) =>
      Response.json({ error: { code: "json_validate_failed", failed_generation } }, { status: 400 });

    answer = () => rejected(written(kind, 21));
    expect((await press(generator, "30", String(price))).url).toMatch(/&asked=30$/);

    const [first] = settled();
    expect(first).toMatchObject({ provider: AiProvider.GROQ, tokensMeasured: false });
    expect(first.outputTokens).toBeGreaterThan(200);
    expect(first.chargedCredits).toBe(creditsFor({ ...first, provider: AiProvider.GROQ }));
    expect(first.chargedCredits).toBeLessThanOrEqual(price);

    // A reply padded far past the estimate.
    answer = () => rejected(written(kind, 21) + " ".repeat(400_000));
    await press(generator, "30", String(price));
    expect(creditsFor({ ...settled()[1], provider: AiProvider.GROQ })).toBeGreaterThan(price);
    expect(settled()[1]).toMatchObject({ actualCredits: price, chargedCredits: price });
  });
});

/** Notes this long make a 20-question quiz cost 145. */
const QUIZ_145_CHARS = 15_900;

it("charges 145 when Gemini used 200 and failed, and Groq made the quiz for 60", async () => {
  stored = [row({ content: words(2_000).slice(0, QUIZ_145_CHARS) })];
  expect(await shownPrice(generators[1], "20")).toBe(145);
  answer = ({ provider }) =>
    provider === "GEMINI"
      ? geminiReply(written("quiz", 3), 20_000, 0)
      : chatReply(written("quiz", 20), 10_000, 0);
  await press(generators[1], "20", "145");

  expect(settled()).toEqual([
    expect.objectContaining({ actualCredits: 145, chargedCredits: 145 }),
  ]);

  // The same day, a section Draft that used 54 for a quoted 34.
  await runMetered(
    {
      userId: "owner", timeZone: "UTC", startedAt: Date.now(), feature: UsageFeature.RESEARCH_WRITING,
      estimate: { credits: 34, inputTokens: 1, outputTokens: 1, complexityScore: 0 },
    },
    async () => recordProviderUsage({
      provider: AiProvider.GEMINI, model: "test", inputTokens: 5_400, outputTokens: 0, measured: true,
    }),
  );
  const [quiz, draft] = settled();

  expect(adjustForAbsorbedCredits(
    [
      { feature: UsageFeature.QUIZ, actualCredits: quiz.actualCredits },
      { feature: UsageFeature.RESEARCH_WRITING, actualCredits: draft.actualCredits },
    ],
    quiz.chargedCredits + draft.chargedCredits,
  )).toEqual([
    { feature: UsageFeature.QUIZ, credits: 145 },
    { feature: UsageFeature.RESEARCH_WRITING, credits: 34 },
  ]);
});

it("does not call a saved set failed because the usage could not be read", async () => {
  mocks.snapshot.mockRejectedValue(new Error("database down"));

  for (const generator of generators) {
    expect((await press(generator, "10", "999")).url).toContain("generated");
  }
  expect(settled().map((entry) => entry.chargedCredits)).toEqual([18, 18, 18]);
});

it("asks for 30 from a scanned PDF, which can't be counted", async () => {
  stored = [row({ ...pdf, content: words(5), extractionStatus: DocumentExtractionStatus.INSUFFICIENT })];
  mocks.download.mockResolvedValue({ data: new Blob([new Uint8Array(90_000)]), error: null });

  for (const generator of generators.slice(0, 2)) {
    await press(generator, "30", "999");
  }

  expect(asks.map((ask) => ask.count)).toEqual([30, 30]);
});

describe("a set already there", () => {
  beforeEach(() => {
    stored = [row({
      flashcardSet: { id: "deck", _count: { cards: 8 } },
      quizSet: { id: "quiz", _count: { questions: 10 } },
    })];
    collection.quizSet = { id: "quiz" };
    tx.flashcardSet.findUnique.mockResolvedValue({ id: "deck" });
    tx.quizSet.findUnique.mockResolvedValue({ id: "quiz" });
  });

  it("is replaced in one transaction", async () => {
    const urls = [];
    for (const generator of generators) urls.push((await press(generator, "10", "999")).url);

    expect(urls).toEqual([
      "/documents/doc?view=flashcards&notice=flashcards-regenerated",
      "/documents/doc?view=quiz&notice=quiz-regenerated",
      "/quizzes?set=quiz&notice=collection-quiz-regenerated",
    ]);
    expect(mocks.transaction).toHaveBeenCalledTimes(3);
    expect(tx.flashcard.deleteMany).toHaveBeenCalledOnce();
    expect(tx.quizAttempt.deleteMany).toHaveBeenCalledTimes(2);
  });

  it("is left alone, with its scores and reviews, when the new one is unusable", async () => {
    answer = ({ provider }) => (provider === "GEMINI" ? geminiReply("{}") : busy());
    for (const generator of generators) await press(generator, "10", "999");

    expect(mocks.transaction).not.toHaveBeenCalled();
    for (const table of [tx.flashcard, tx.quizAttempt, tx.quizQuestion]) {
      expect(table.deleteMany).not.toHaveBeenCalled();
    }
    expect(settled().map((entry) => entry.chargedCredits)).toEqual([0, 0, 0]);
  });
});

it("says a quiz is already being made when two requests race, and charges 0", async () => {
  tx.quizSet.create.mockRejectedValue(taken());

  expect((await press(generators[1], "10", "999")).state).toEqual({
    message: "A quiz for this document is already being generated.",
  });
  expect((await press(generators[2], "10", "999")).state).toEqual({
    message: "A quiz for this collection is already being generated.",
  });
  expect(settled().map((entry) => entry.chargedCredits)).toEqual([0, 0]);
});

describe("the price of a collection quiz", () => {
  it("is what the action then holds", async () => {
    const quoted = await quoteCollectionQuizAction("col");
    if (!("prices" in quoted)) throw new Error(quoted.message);
    expectNothingRan();
    expect(quoted.prices[10]).toBeLessThan(quoted.prices[30]);

    for (const count of [10, 20, 30] as const) {
      const { url } = await press(generators[2], String(count), String(quoted.prices[count]));
      expect(url).not.toBeNull();
    }
    expect(held()).toEqual([quoted.prices[10], quoted.prices[20], quoted.prices[30]]);
  });

  it.each([undefined, null, "", "  ", 5, { id: "col" }, ["col"]])("refuses an id of %j before any query", async (id) => {
    expect(await quoteCollectionQuizAction(id as string)).toEqual({
      message: "Collection reference is missing.",
    });
    expect(mocks.findCollection).not.toHaveBeenCalled();
  });

  it("is refused for another student's collection", async () => {
    collection.userId = "someone-else";
    expect(await quoteCollectionQuizAction("col")).toEqual({ message: "Collection not found." });
  });

  it("gives the same reasons as the action when there is too little to read", async () => {
    collection.documents = [row()];
    const few = await quoteCollectionQuizAction("col");
    expect(few).toEqual({ message: expect.stringContaining("needs at least 2 documents") });
    expect((await press(generators[2], "10", "999")).state).toEqual(few);

    collection.documents = [
      row(),
      row({ ...pdf, id: "scan", title: "Scan", content: "", extractionStatus: DocumentExtractionStatus.FAILED }),
    ];
    const unreadable = await quoteCollectionQuizAction("col");
    expect(unreadable).toEqual({ message: expect.stringContaining('No readable text could be pulled from "Scan"') });
    expect((await press(generators[2], "10", "999")).state).toEqual(unreadable);
    expectNothingRan();
  });

  it("gives a message, not an error, when the price can't be worked out", async () => {
    mocks.findCollection.mockRejectedValue(new Error("database down"));
    expect(await quoteCollectionQuizAction("col")).toEqual({
      message: "The price could not be worked out. Try again in a moment.",
    });
  });
});

describe("Regenerate everything", () => {
  const PARTS = ["summary", "flashcards", "quiz"] as const;
  type Part = (typeof PARTS)[number];
  const full = (cards: number, questions: number, content = words(2_000)) =>
    row({
      content,
      summary: { content: "Saved summary." },
      flashcardSet: { id: "deck", _count: { cards } },
      quizSet: { id: "quiz", _count: { questions } },
    });
  /** What the page shows for the stored row, part by part. */
  const shown = (document = stored[0]!) =>
    regeneratePrices(
      storedSourceSize({
        ...document, summary: document.summary?.content ?? null,
        hasPdf: Boolean(document.storageBucket && document.storagePath),
      }),
      {
        summary: Boolean(document.summary),
        flashcards: document.flashcardSet?._count.cards ?? 0,
        quiz: document.quizSet?._count.questions ?? 0,
      },
    );
  const check = (prices: RegeneratePrices) => checkRegenerateAction({ documentId: "doc", prices });
  const part = (name: Part, quotedCredits: number) =>
    regeneratePartAction({ documentId: "doc", part: name, quotedCredits });
  /** The parts there are, one after another, at the prices shown before the first. */
  async function runAll(prices = shown()) {
    const results = [];
    for (const name of PARTS) {
      if (prices[name] !== undefined) results.push(await part(name, prices[name]));
    }
    return results;
  }
  const DONE = { status: "done" };

  beforeEach(() => {
    tx.summary.upsert.mockImplementation(async ({ update }) => {
      stored[0]!.summary = { content: update.content };
    });
  });

  it.each([
    [8, 10, 8, 10],
    // Hand-made changes can leave a set outside what is generated.
    [2, 45, 4, 30],
  ])("keeps each set's size: %i cards and %i questions", async (cards, questions, askedCards, askedQuestions) => {
    stored = [full(cards, questions)];

    expect(await runAll()).toEqual([DONE, DONE, DONE]);
    expect(asks.map((ask) => ask.count)).toEqual([askedCards, askedQuestions]);
  });

  it("limits both sets by the words there are", async () => {
    stored = [full(30, 30, words(134))];
    await runAll();

    expect(asks.map((ask) => ask.count)).toEqual([13, 13]);
  });

  it("runs only the part it was asked for", async () => {
    stored = [full(8, 10)];
    expect(await part("flashcards", 999)).toEqual(DONE);

    expect(fetchMock).toHaveBeenCalledOnce();
    expect(asks.map((ask) => ask.kind)).toEqual(["flashcards"]);
    expect(held()).toHaveLength(1);
  });

  it("holds, part by part, exactly the prices shown, however long the new summary is", async () => {
    stored = [full(8, 45)];
    const prices = shown();
    expect(await check(prices)).toEqual({ status: "ready" });
    expectNothingRan();
    longSummary = words(20_000);

    expect(await runAll(prices)).toEqual([DONE, DONE, DONE]);
    expect(stored[0]!.summary!.content.length).toBeGreaterThan(100_000);
    expect(held()).toEqual([prices.summary, prices.flashcards, prices.quiz]);
    // The cards and the quiz are still made with the new summary.
    const [, cards, quiz] = fetchMock.mock.calls.map(([, init]) => String(init.body));
    expect(cards).toContain("word19999");
    expect(quiz).toContain("word19999");
    // What it adds is paid by Thales, not by the student.
    expect(settled().every((entry, index) => entry.chargedCredits <= held()[index]!)).toBe(true);
  });

  const read = { ...pdf, fileSizeBytes: 450_000, pageCount: 141, extractionStatus: DocumentExtractionStatus.INSUFFICIENT };
  const file = { data: new Blob([new Uint8Array(450_000)]), error: null };

  it.each([
    ["one already read", read],
    ["one with text", { ...read, extractedText: words(3_000), extractionStatus: DocumentExtractionStatus.READY }],
  ])("checks the price of a PDF without downloading it, for %s, and holds the same", async (_, stats) => {
    mocks.download.mockResolvedValue(file);
    stored = [{ ...full(8, 10), ...stats }];
    const prices = shown();
    expect(await check({ summary: 1, flashcards: 1, quiz: 1 })).toEqual({ status: "price", prices });
    expect(await check(prices)).toEqual({ status: "ready" });
    expect(mocks.download).not.toHaveBeenCalled();

    expect(await runAll(prices)).toEqual([DONE, DONE, DONE]);
    expect(held()).toEqual([prices.summary, prices.flashcards, prices.quiz]);
  });

  it.each([
    ["nobody has read", { ...read, extractionStatus: DocumentExtractionStatus.PENDING }],
    ["whose pages nobody has counted", { ...read, pageCount: null }],
  ])("still opens a PDF %s", async (_, stats) => {
    mocks.download.mockResolvedValue(file);
    mocks.extract.mockResolvedValue({ status: DocumentExtractionStatus.INSUFFICIENT, markdown: "", charCount: 0, pageCount: 141 });
    stored = [{ ...full(8, 10), ...stats }];
    const answered = await check({ quiz: 1 });
    expect(mocks.download).toHaveBeenCalledOnce();
    await part("quiz", 9_999);
    expect(answered).toEqual({ status: "price", prices: { quiz: held()[0] } });
  });

  it.each([
    ["document", () => { stored = []; }],
    ["set", () => { stored[0]!.quizSet = null; }],
  ])("says a part is gone when its %s was deleted while it was made", async (_, remove) => {
    stored = [full(8, 10)];
    mocks.transaction.mockImplementation(async () => { remove(); throw new Error("no such row"); });
    expect(await part("quiz", 999)).toEqual({ status: "gone" });
    expect(settled().map((entry) => entry.chargedCredits)).toEqual([0]);
  });

  it("still says it failed when it can't look whether the old one is there", async () => {
    stored = [full(8, 10)];
    mocks.transaction.mockImplementation(async () => {
      mocks.findDocument.mockRejectedValue(new Error("connection lost"));
      throw new Error("connection lost");
    });
    expect(await part("quiz", 999)).toMatchObject({ status: "failed" });
  });

  it("runs nothing when any part costs more than shown, and gives the new prices", async () => {
    stored = [full(8, 45)];
    const prices = shown();

    for (const name of PARTS) {
      const lower = { ...prices, [name]: prices[name]! - 1 };
      expect(await check(lower)).toEqual({ status: "price", prices });
    }
    // Cheaper in total, but one part isn't.
    expect(await check({ ...prices, summary: 5_000, quiz: 1 })).toEqual({ status: "price", prices });
    expectNothingRan();
  });

  it("never runs a part above the price it was given, with or without the check", async () => {
    stored = [full(8, 10)];
    const prices = shown();

    for (const name of PARTS) {
      expect(await part(name, prices[name]! - 1)).toEqual({ status: "price", credits: prices[name] });
    }
    expectNothingRan();
  });

  it.each([undefined, null, "lots", -1, 50.5, NaN, Infinity, {}])("takes a shown price of %j for 0", async (quote) => {
    stored = [full(8, 10)];
    expect(await part("quiz", quote as number)).toMatchObject({ status: "price" });
    expect(await check({ quiz: quote as number })).toMatchObject(quote === undefined ? { status: "gone" } : { status: "price" });
    expectNothingRan();
  });

  it.each([undefined, null, {}, { documentId: 5, part: "quiz" }, { documentId: { not: "" }, part: "quiz" }])(
    "refuses %j before any query", async (input) => {
      expect(await regeneratePartAction(input as never)).toMatchObject({ status: "failed" });
      expect(await checkRegenerateAction(input as never)).toMatchObject({ status: "failed" });
      expect(mocks.findDocument).not.toHaveBeenCalled();
    });

  it.each([undefined, "constructor", ["quiz"]])("knows no part called %j", async (name) => {
    stored = [full(8, 10)];
    expect(await part(name as never, 999)).toMatchObject({ status: "failed" });
    expect(await check({ [String(name)]: 999 })).toEqual({ status: String(name) === "quiz" ? "ready" : "gone" });
    expectNothingRan();
  });

  it("skips a part whose price rose because the notes grew between two parts", async () => {
    stored = [full(8, 10)];
    const prices = shown();
    expect(await part("summary", prices.summary!)).toEqual(DONE);
    stored[0]!.content = words(9_000);
    const now = shown();

    expect(await part("flashcards", prices.flashcards!)).toEqual({ status: "price", credits: now.flashcards });
    expect(asks).toEqual([]);
    expect(held()).toEqual([prices.summary]);
  });

  it("uses what is there now, and has nothing to do for a set that is gone", async () => {
    stored = [full(8, 10)];
    const prices = shown();
    await part("summary", prices.summary!);
    stored[0]!.content = words(500);
    stored[0]!.flashcardSet = null;

    expect(await part("flashcards", prices.flashcards!)).toEqual({ status: "gone" });
    expect(await part("quiz", prices.quiz!)).toEqual(DONE);
    expect(asks.map((ask) => ask.kind)).toEqual(["quiz"]);
    expect(held()[1]).toBeLessThan(prices.quiz!);
    expect(String(fetchMock.mock.calls[1]![1].body)).not.toContain("word1999");
  });

  it("caps every part at its own hold", async () => {
    stored = [full(8, 10)];
    summaryTokens = 90_000;
    answer = ({ kind, count }) => geminiReply(written(kind, count), 90_000, 0);
    await runAll();

    expect(held()).toHaveLength(3);
    expect(settled().map((entry) => entry.chargedCredits)).toEqual(held());
    expect(settled().map((entry) => entry.actualCredits)).toEqual(held());
  });

  it("charges nothing for the part that failed and keeps the rest", async () => {
    stored = [full(8, 10)];
    answer = ({ kind, count }) =>
      geminiReply(kind === "quiz" ? "{}" : written(kind, count));

    expect(await runAll()).toEqual([DONE, DONE, { status: "failed", message: expect.stringMatching(/^Thales /) }]);
    expect(settled().map((entry) => entry.chargedCredits)).toEqual([18, 18, 0]);
    expect(tx.quizAttempt.deleteMany).not.toHaveBeenCalled();
  });

  it("says in plain words that a part couldn't be saved", async () => {
    stored = [full(8, 10)];
    mocks.transaction.mockRejectedValue(new Error("connection to db.internal lost"));

    expect(await part("quiz", 999)).toEqual({ status: "failed", message: "Try again in a moment." });
    expect(settled().map((entry) => entry.chargedCredits)).toEqual([0]);
  });

  it("tells the credits running out from a turn that is still holding them", async () => {
    stored = [full(8, 10)];
    mocks.reserve.mockResolvedValue(null);
    const resetsAt = new Date(Date.now() + 3_600_000).toISOString();

    mocks.snapshot.mockResolvedValue({ remainingCredits: 0, allowanceCredits: 2_000, resetsAt });
    expect(await part("quiz", 999)).toEqual({ status: "limit", message: expect.stringContaining("You have used your daily AI allowance.") });
    mocks.snapshot.mockResolvedValue({ remainingCredits: 5, allowanceCredits: 2_000, resetsAt });
    expect(await part("quiz", 999)).toEqual({ status: "limit", message: expect.stringContaining("you have 5 left today") });
    mocks.snapshot.mockResolvedValue({ remainingCredits: 1_900, allowanceCredits: 2_000, resetsAt });
    expect(await part("quiz", 999)).toEqual({ status: "failed", message: "Another AI request is still finishing. Try again in a moment." });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("says when Google's AI is used up for a scanned PDF, which stops the rest too", async () => {
    stored = [full(8, 10)];
    const message = "Google's free AI is used up for today. Only it can read this scanned PDF. Try again after 4:00 PM.";
    mocks.openPeriod.mockRejectedValue(new UsageLimitError({} as never, "geminiRequests", 0, message));

    expect(await part("quiz", 999)).toEqual({ status: "limit", message });
  });

  it("leaves out what the document does not have", async () => {
    // An emptied deck is not something the dialog lists, so it is not made.
    stored = [row({ flashcardSet: { id: "deck", _count: { cards: 0 } }, quizSet: { id: "quiz", _count: { questions: 10 } } })];
    expect(Object.keys(shown())).toEqual(["quiz"]);
    expect(await part("summary", 999)).toEqual({ status: "gone" });
    expect(await part("flashcards", 999)).toEqual({ status: "gone" });
    // Only the parts the page showed count: those are the ones that will run.
    expect(await check({ flashcards: 1, quiz: 999 })).toEqual({ status: "ready" });
    expect(await check({ flashcards: 999 })).toEqual({ status: "gone" });
    expectNothingRan();
  });

  it("refuses another student's document", async () => {
    stored = [{ ...full(8, 10), userId: "someone-else" }];

    expect(await part("quiz", 999)).toEqual({ status: "gone" });
    expect(await check({ quiz: 999 })).toEqual({ status: "failed", message: "Document not found." });
    expectNothingRan();
  });
});

describe("a quiz made in chat", () => {
  const LINE = "Made 21 of the 30 you asked for. Thales only keeps good, different ones.";

  async function send(body: object) {
    const response = await POST(new NextRequest("http://localhost/api/study-partner/messages", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }));
    const events = (await response.text()).trim().split("\n").map((line) => JSON.parse(line));
    const find = (type: string) => events.find((event) => event.type === type);

    return {
      types: events.map((event) => event.type as string),
      reply: find("chunk")?.text as string,
      error: find("error")?.message as string,
      offer: find("quiz_offer")?.offer as { messageId: string; credits: number },
    };
  }

  /** Asks for a quiz, and gives what pressing the offer's button sends. */
  async function askFor(message: string) {
    const { offer } = await send({ message, documentId: "doc" });
    const [request, reply] = mocks.createSession.mock.lastCall![0].data.messages.create;

    mocks.findMessage
      .mockResolvedValueOnce({ ...reply, id: offer.messageId, sessionId: "chat", createdAt: new Date(), quizSet: null })
      .mockResolvedValueOnce(request);

    return { acceptQuizOffer: offer.messageId, quotedCredits: offer.credits };
  }

  const say = async (message: string) => send(await askFor(message));

  beforeEach(() => {
    mocks.createSession.mockResolvedValue({ id: "chat", messages: [{ id: "offer" }] });
    tx.chatMessage.updateMany.mockResolvedValue({ count: 1 });
  });

  it("has the number asked for, or 10", async () => {
    await say("quiz me with 25 questions");
    await say("quiz me");
    expect(asks.map((ask) => ask.count)).toEqual([25, 10]);
  });

  it("is limited by the words in the document", async () => {
    stored = [row({ content: words(134) })];
    const { reply } = await say("quiz me with 30 questions");

    expect(asks.map((ask) => ask.count)).toEqual([13]);
    expect(reply).toContain("Made 13 of the 30 you asked for. Thales only keeps good, different ones.");
  });

  it("says so when fewer were made than the student asked for", async () => {
    answer = () => geminiReply(written("quiz", 21));
    expect((await say("quiz me with 30 questions")).reply).toContain(LINE);
  });

  it("says nothing about numbers the student did not give, or got", async () => {
    expect((await say("quiz me with 30 questions")).reply).not.toContain("you asked for");
    answer = () => geminiReply(written("quiz", 6));
    expect((await say("quiz me")).reply).not.toContain("you asked for");
  });

  it("holds more for more questions, within what the document supports", async () => {
    await say("quiz me with 10 questions");
    await say("quiz me with 30 questions");
    const [ten, thirty] = held();
    // 20 questions at 120 tokens, weighted by 4, is 96 credits before complexity.
    expect(thirty! - ten!).toBeGreaterThan(75);

    stored = [row({ content: words(134) })];
    await say("quiz me with 30 questions");
    await say("quiz me with 13 questions");
    expect(held()[2]).toBe(held()[3]);

    // A topic no other document is named after leaves it at this one.
    await say("quiz me on photosynthesis with 30 questions");
    expect(held()[4]).toBe(held()[2]);
  });

  it("costs 0 when it can't be made, with the offer left as it was", async () => {
    answer = ({ provider }) => (provider === "GEMINI" ? geminiReply("{}") : busy());
    const { error } = await say("quiz me with 30 questions");

    // The shared message, whole: no second "try again in a moment" after it.
    expect(error).toMatch(/^Thales is busy right now\. Nothing was saved\. (?:Please come back in a little while|Come back in about \d+ minutes?)\.$/);
    expect(mocks.createSession).toHaveBeenCalledOnce();
    expect(mocks.transaction).not.toHaveBeenCalled();
    expect(settled()).toEqual([
      expect.objectContaining({ actualCredits: 0, chargedCredits: 0, geminiCalls: 1 }),
    ]);
    expect(settled()[0].inputTokens).toBeGreaterThanOrEqual(1_000);
  });

  it("is charged once saved, whatever fails after it", async () => {
    const press = await askFor("quiz me");
    mocks.revalidatePath.mockImplementation(() => {
      throw new Error("cache down");
    });
    const { types } = await send(press);

    expect(types).toContain("quiz_created");
    expect(settled()).toHaveLength(1);
    expect(settled()[0].chargedCredits).toBeGreaterThanOrEqual(18);
  });

  it("asks which document to use for free", async () => {
    const { reply } = await send({ message: "quiz me", documentId: "" });

    expect(reply).toContain("which document to use");
    expectNothingRan();
  });
});

describe("the page and the server see the same size", () => {
  it.each([
    ["a note", row({ summary: { content: "Short." } })],
    ["a PDF", row({
      ...pdf, content: words(12), summary: { content: "Short." }, fileSizeBytes: 157_499,
      extractedText: words(700), extractionStatus: DocumentExtractionStatus.READY,
    })],
    ["a scanned PDF", row({
      ...pdf, content: "", fileSizeBytes: 450_000, extractionStatus: DocumentExtractionStatus.INSUFFICIENT,
    })],
    ["a PDF whose pages were counted", row({
      ...pdf, content: "", fileSizeBytes: 450_000, pageCount: 141, extractionStatus: DocumentExtractionStatus.INSUFFICIENT,
    })],
  ])("for %s", async (_, document) => {
    mocks.download.mockResolvedValue({
      data: new Blob([new Uint8Array(document.fileSizeBytes ?? 0)]), error: null,
    });
    const page = storedSourceSize({
      ...document,
      summary: document.summary?.content ?? null,
      hasPdf: Boolean(document.storageBucket && document.storagePath),
    });
    const server = await sizeOf(document);

    expect(page).toEqual(server);
    expect(studySetPrices(page, "quiz")).toEqual(studySetPrices(server, "quiz"));
  });
});

describe("cards from the questions a student missed", () => {
  /** An attempt on 30 questions, with the first `missed` answered wrong. */
  async function drill(missed: number) {
    const questions = Array.from({ length: 30 }, (_, index) => ({
      id: `q${index}`,
      prompt: `Question ${index}?`,
      choices: ["a", "b", "c", "d"],
      correctChoice: 0,
      explanation: words(40),
    }));
    mocks.findAttempt.mockResolvedValue({
      id: "attempt",
      quizSetId: "quiz",
      answers: Object.fromEntries(questions.map(({ id }, index) => [id, index < missed ? 1 : 0])),
      quizSet: { documentId: "doc", document: { title: "Biology" }, questions },
    });

    return submit(generateRemediationFlashcardsAction, { attemptId: "attempt", quotedCredits: "999" });
  }

  it.each([[3, 8], [22, 22], [30, 30]])("for %i missed asks for %i and saves them all", async (missed, count) => {
    const { url } = await drill(missed);

    expect(url).toContain("notice=remediation-flashcards-added");
    expect(asks).toEqual([{ provider: "GEMINI", kind: "flashcards", count }]);
    expect(tx.flashcardSet.create.mock.calls[0]![0].data.cards.create).toHaveLength(count);
  });

  it("holds enough for 30 cards", async () => {
    await drill(30);
    const { contents } = JSON.parse(String(fetchMock.mock.calls[0]![1].body));

    expect(held()[0]).toBeGreaterThanOrEqual(creditsFor({
      provider: AiProvider.GEMINI,
      inputTokens: estimateTokensFromChars(JSON.stringify(contents).length),
      outputTokens: studySetOutputTokens("flashcards", 30),
    }));
  });
});
