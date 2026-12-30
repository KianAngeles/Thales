import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { AiProvider, DocumentExtractionStatus, UsageFeature } from "@prisma/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Every AI job has four minutes in total, and ends as failed and free before
// the host stops it. The real meter, transports and chains run here; the
// database and the network are faked, and so is the time.

const mocks = vi.hoisted(() => ({
  claim: vi.fn(), settle: vi.fn(), release: vi.fn(), reserve: vi.fn(),
}));

vi.mock("@/src/lib/config/env", () => ({
  env: { geminiApiKey: "fixture", groqApiKey: "fixture", openrouterApiKey: "fixture", openrouterChatModel: "or", openrouterStructuredModel: "or" },
}));
vi.mock("@/src/lib/config/public-env", () => ({ publicEnv: {} }));
vi.mock("@/src/lib/db/client", () => ({ prisma: {} }));
vi.mock("@/src/features/usage/server/gemini-day", () => ({
  claimGeminiRequest: mocks.claim, closeGeminiDay: async () => {}, readGoogleAi: async () => null,
}));
vi.mock("@/src/features/usage/server/period", () => ({
  sweepExpiredReservations: async () => 0,
  openPeriod: async () => ({ id: "period" }),
  reserveCreditsWithEntry: mocks.reserve,
  settleReservation: mocks.settle,
  releaseReservation: mocks.release,
  readUsageSnapshot: async () => ({ remainingCredits: 900, resetsAt: "2099-01-01T00:00:00Z" }),
}));

import { buildSourcePack } from "@/src/features/research/server/citation-validation";
import { buildAttempts, runWithRetry } from "@/src/features/research/server/generation-chain";
import { extractSourceMetadata } from "@/src/features/research/server/metadata-extraction";
import { runOutlineBriefs } from "@/src/features/research/server/outline";
import { runQuestionCoach } from "@/src/features/research/server/question-coach";
import { generateSourceCardFromPdf, generateSourceCardFromText } from "@/src/features/research/server/source-cards";
import { runSynthesis } from "@/src/features/research/server/synthesis";
import { generateStudyPartnerReply } from "@/src/features/study-partner/server/chain";
import { RESERVATION_TTL_MS } from "@/src/features/usage/domain/limits";
import { beginMeteredTurn, recordProviderUsage, runMetered } from "@/src/features/usage/server/meter";
import { streamGeminiStudyPartnerReply } from "@/src/lib/ai/gemini/chat";
import { generateGeminiResearchJson } from "@/src/lib/ai/gemini/research";
import { isOutOfTime, JOB_LIMIT_MS, JobOutOfTimeError, MIN_REQUEST_MS, OUT_OF_TIME } from "@/src/lib/ai/job-deadline";
import { generateFlashcardsWithFallback, generateQuizWithFallback, generateSummaryWithFallback } from "@/src/lib/ai/pipelines/document-generation";
import { completeChat, completeStructured, streamChat, type OpenAiCompatibleProvider } from "@/src/lib/ai/providers/index";
import { AI_BUSY, providerChainError } from "@/src/lib/ai/provider-errors";
import { getErrorMessage } from "@/src/lib/errors";

const SENTENCE = "That took too long, so it was stopped. You weren't charged. Try again in a moment.";
const SECOND = 1_000;

const provider = (over: Partial<OpenAiCompatibleProvider> = {}): OpenAiCompatibleProvider => ({
  id: AiProvider.GROQ, label: "Groq", apiKey: "fixture", endpoint: "https://groq.invalid/chat",
  model: "chat", structuredModel: "json", maxRequestTokens: null, headers: {}, extraBody: {}, ...over,
});
const hello = [{ role: "user" as const, content: "Hi" }];
const schema = { type: "object" };

async function drain(stream: AsyncIterable<string>) {
  let text = "";
  for await (const chunk of stream) text += chunk;
  return text;
}

/** One request through each transport, with the timeout it has of its own. */
const requests: Record<string, { own: number; gemini?: true; send: (to?: OpenAiCompatibleProvider) => Promise<unknown> }> = {
  "Google AI": { own: 60 * SECOND, gemini: true, send: () => generateGeminiResearchJson({ prompt: "P", schema }) },
  "Google AI, streamed": { own: 60 * SECOND, gemini: true, send: () => drain(streamGeminiStudyPartnerReply({ message: "Hi", history: [] })) },
  completeChat: { own: 60 * SECOND, send: (to = provider()) => completeChat(to, hello) },
  completeStructured: { own: 90 * SECOND, send: (to = provider()) => completeStructured(to, hello, { schemaName: "s", schema, timeoutMs: 90 * SECOND }) },
  streamChat: { own: 60 * SECOND, send: (to = provider()) => drain(streamChat(to, hello)) },
};

const turnInput = {
  get startedAt() { return Date.now(); }, userId: "sam", timeZone: "UTC", feature: UsageFeature.CHAT,
  estimate: { credits: 50, inputTokens: 1, outputTokens: 1, complexityScore: 0 },
};
const turn = <T,>(work: () => Promise<T>, over: object = {}) => runMetered({ ...turnInput, ...over }, work);
const failure = (work: Promise<unknown>) => work.then(() => { throw new Error("should have failed"); }, (error: unknown) => error);
const later = (seconds: number) => vi.setSystemTime(Date.now() + seconds * SECOND);

const fetchMock = vi.fn();
const signalOf = (call = 0) => (fetchMock.mock.calls[call]![1] as RequestInit).signal!;
/** Like the real one: nothing comes until the signal says stop, and then its reason. */
const silent = (_url: string, { signal }: RequestInit) => new Promise<Response>((_, reject) => {
  if (signal!.aborted) reject(signal!.reason);
  signal!.addEventListener("abort", () => reject(signal!.reason));
});

beforeEach(() => {
  vi.resetAllMocks();
  vi.useFakeTimers();
  for (const level of ["info", "warn", "error"] as const) vi.spyOn(console, level).mockImplementation(() => {});
  // Node's own timer for this can't be faked, so it runs on the fake one.
  vi.spyOn(AbortSignal, "timeout").mockImplementation((ms) => {
    const controller = new AbortController();
    setTimeout(() => controller.abort(new DOMException("The operation was aborted due to timeout", "TimeoutError")), ms);
    return controller.signal;
  });
  mocks.claim.mockResolvedValue({ ok: true, day: "2026-12-29" });
  mocks.reserve.mockResolvedValue({ id: "entry" });
  mocks.settle.mockResolvedValue(true);
  mocks.release.mockResolvedValue(true);
  fetchMock.mockImplementation(silent);
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

it("is four minutes, with fifteen seconds for the last request, and the agreed sentence", () => {
  expect([JOB_LIMIT_MS, MIN_REQUEST_MS]).toEqual([240 * SECOND, 15 * SECOND]);
  expect(OUT_OF_TIME).toBe(SENTENCE);
  expect(getErrorMessage(new JobOutOfTimeError(), "Something else.")).toBe(SENTENCE);
});

it("holds credits for longer than the host lets any job run", () => {
  // The host counts from the start of the request, which is before the hold.
  expect(RESERVATION_TTL_MS).toBeGreaterThanOrEqual(300 * SECOND);
});

describe.each(Object.entries(requests))("one request: %s", (_name, { own, gemini, send }) => {
  it("keeps its own timeout while there is plenty of time, and its own error", async () => {
    const ended = failure(turn(send));
    await vi.advanceTimersByTimeAsync(own - 1);
    expect(signalOf().aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    const error = await ended;
    expect(isOutOfTime(error)).toBe(false);
    expect(error).toMatchObject({ name: "TimeoutError" });
  });

  it("gets only what is left of the job", async () => {
    const ended = failure(turn(async () => { later(200); await send(); }));
    await vi.advanceTimersByTimeAsync(40 * SECOND - 1);
    expect(signalOf().aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(getErrorMessage(await ended, "Something else.")).toBe(SENTENCE);
  });

  it("is still sent with fifteen seconds left, and with less isn't, nor counted", async () => {
    const last = failure(turn(async () => { later(225); await send(); }));
    await vi.advanceTimersByTimeAsync(15 * SECOND);
    expect(isOutOfTime(await last)).toBe(true);
    expect(fetchMock).toHaveBeenCalledOnce();

    fetchMock.mockClear();
    mocks.claim.mockClear();
    const error = await failure(turn(async () => { later(225.001); await send(); }));
    expect(isOutOfTime(error)).toBe(true);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(mocks.claim).not.toHaveBeenCalled();
  });

  it("is out of time when it ends with no time for another one", async () => {
    // It could run to its own timeout, but nothing could follow it.
    const ended = failure(turn(async () => { later(240 - own / SECOND - 10); await send(); }));
    await vi.advanceTimersByTimeAsync(own);
    expect(isOutOfTime(await ended)).toBe(true);
  });

  it("doesn't limit work outside a job", async () => {
    if (gemini) return;
    later(1_000);
    void failure(send());
    await vi.advanceTimersByTimeAsync(0);
    expect(AbortSignal.timeout).toHaveBeenCalledExactlyOnceWith(own);
  });
});

describe("the count of Google AI requests", () => {
  const send = requests["Google AI"]!.send;

  it("takes its time from the request that follows it", async () => {
    mocks.claim.mockImplementation(async () => { later(30); return { ok: true, day: "2026-12-29" }; });
    const ended = failure(turn(async () => { later(180); await send(); }));
    await vi.advanceTimersByTimeAsync(30 * SECOND - 1);
    expect(signalOf().aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(isOutOfTime(await ended)).toBe(true);
  });

  it("sends nothing when it left under fifteen seconds", async () => {
    mocks.claim.mockImplementation(async () => { later(30); return { ok: true, day: "2026-12-29" }; });
    expect(isOutOfTime(await failure(turn(async () => { later(200); await send(); })))).toBe(true);
    expect(mocks.claim).toHaveBeenCalledOnce();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("an answer that stops halfway", () => {
  let server: Server;
  let arrived: () => void;
  let started: Promise<void>;
  let status = 200;
  const { fetch: realFetch } = globalThis;

  beforeEach(async () => {
    vi.useRealTimers();
    // The network's own timers stay real. Only the job's and the date are faked.
    vi.useFakeTimers({ toFake: ["Date"] });
    started = new Promise((resolve) => { arrived = resolve; });
    server = createServer((_request, response) => {
      response.writeHead(status, { "content-type": "application/json" });
      response.write('{"choices":');
      arrived();
    });
    await new Promise<void>((resolve) => { server.listen(0, "127.0.0.1", resolve); });
    const local = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
    vi.stubGlobal("fetch", (_url: string, init: RequestInit) => realFetch(local, init).then((response) => { arrived(); return response; }));
  });
  afterEach(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => { server.close(resolve); });
  });

  it.each(Object.entries(requests).flatMap(([name, request]) => [200, 500].map((code) => [name, code, request] as const)))(
    "is stopped with the job, with Node's own fetch: %s, status %i", async (_name, code, { send }) => {
      status = code;
      const stops: Array<() => void> = [];
      const timers = vi.spyOn(globalThis, "setTimeout").mockImplementation(((stop: () => void, ms?: number) => {
        // The job's: 40 seconds are left.
        if (ms === 40 * SECOND) stops.push(stop);
        return { unref() {}, ref() {}, refresh() {}, hasRef: () => false };
      }) as never);
      const ended = failure(turn(async () => { later(200); await send(); }));
      await started;
      expect(stops).toHaveLength(1);
      timers.mockRestore();
      stops[0]!();
      expect(getErrorMessage(await ended, "Something else.")).toBe(SENTENCE);
    });
});

const text = "Sleep helps recall and attention in school. ".repeat(40);
const document = {
  title: "Paper", notes: text, hasPdfSource: false, extractionStatus: DocumentExtractionStatus.READY, extractedText: "",
};
const packed = [1, 2, 3].map((index) => ({ index, id: `s${index}`, title: `Paper ${index}`, text: "Findings:\n- Sleep helps." }));
const paper = { title: "Paper", extractedText: text, extractionStatus: DocumentExtractionStatus.READY, researchQuestion: null, field: null };

/** Everything that asks one AI after another, or the same one again. */
const chains: Record<string, () => Promise<unknown>> = {
  summary: () => generateSummaryWithFallback(document),
  flashcards: () => generateFlashcardsWithFallback(document, 10),
  quiz: () => generateQuizWithFallback(document),
  "chat reply": () => generateStudyPartnerReply({ message: "Hi", history: [] }),
  "section draft, critique and review": () => runWithRetry({
    prompt: () => "P", overhead: () => "", sourceCount: 1, attempts: buildAttempts(schema, "s", 1_000),
    judge: () => ({ retry: "unreadable" }), unreadable: "Unreadable.", logTag: "test",
  }),
  "question coach": () => runQuestionCoach({ topic: "Sleep", field: null, paperType: "THESIS", level: "UNDERGRADUATE" } as never),
  outline: () => runOutlineBriefs({
    sections: [{ id: "sec", slot: "introduction", title: "Introduction", order: 0, purpose: "Open.", avoid: "Results." }],
    packed, pack: buildSourcePack(packed), researchQuestion: "Does sleep help?", field: null,
    level: "UNDERGRADUATE", paperType: "THESIS", synthesisDigest: "Theme: Sleep [S1]",
  }),
  synthesis: () => runSynthesis({ packed, pack: buildSourcePack(packed), researchQuestion: "Does sleep help?", field: null }),
  "source card": () => generateSourceCardFromText(paper),
  "scanned source card": () => generateSourceCardFromPdf({
    ...paper, extractedText: "", extractionStatus: DocumentExtractionStatus.INSUFFICIENT, file: { mimeType: "application/pdf", dataBase64: "JVBERi0=" },
  }),
  "source details": () => extractSourceMetadata({
    extractedText: text, extractionStatus: DocumentExtractionStatus.READY, fileNameTitle: "paper.pdf", embeddedTitle: null,
  }),
};

describe.each(Object.entries(chains))("a chain: %s", (_name, run) => {
  it("asks nobody else once the time is up, and says so", async () => {
    const ended = failure(turn(async () => { later(200); await run(); }));
    await vi.advanceTimersByTimeAsync(40 * SECOND);
    expect(getErrorMessage(await ended, "Something else.")).toBe(SENTENCE);
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(mocks.settle).not.toHaveBeenCalled();
    expect(mocks.release).toHaveBeenCalledOnce();
  });

  it("asks nobody at all with too little time", async () => {
    expect(getErrorMessage(await failure(turn(async () => { later(230); await run(); })), "Something else.")).toBe(SENTENCE);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe.each(Object.entries(chains).filter(([name]) => !["scanned source card", "source details"].includes(name)))("a chain with time left: %s", (_name, run) => {
  it("still goes on to the next AI after an ordinary timeout", async () => {
    const ended = failure(turn(run));
    await vi.advanceTimersByTimeAsync(90 * SECOND);
    expect(fetchMock.mock.calls.length).toBeGreaterThan(1);
    // Later ones end like any other failure, or with the job's time.
    await vi.advanceTimersByTimeAsync(240 * SECOND);
    await ended;
  });
});

it("stops asking again, more firmly, once the time is up", async () => {
  fetchMock.mockImplementation(async () => {
    later(230);
    return Response.json({ candidates: [{ content: { parts: [{ text: '{"nothing":1}' }] } }], usageMetadata: { promptTokenCount: 1000, candidatesTokenCount: 100 } });
  });
  expect(getErrorMessage(await failure(turn(chains["question coach"]!)), "Something else.")).toBe(SENTENCE);
  expect(fetchMock).toHaveBeenCalledOnce();
  // Free, but what it used stays on record.
  expect(mocks.settle).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    actualCredits: 0, chargedCredits: 0, inputTokens: 1000, outputTokens: 100, geminiCalls: 1,
  }));
});

it("is never told as a busy AI, whatever failed before it", () => {
  const failures = [{ label: "Gemini", error: new Error("down") }, { label: "Groq", error: new JobOutOfTimeError() }];
  expect(() => providerChainError(failures)).toThrow(SENTENCE);
  expect(providerChainError(failures.slice(0, 1)).message).toBe(AI_BUSY);
});

it("keeps a draft whose second pass had no time, at its price", async () => {
  fetchMock.mockImplementation(async (url: string) => {
    if (url.includes("googleapis")) return Response.json({ error: { message: "down" } }, { status: 503 });
    later(230);
    return Response.json({ choices: [{ message: { content: "The draft." } }], usage: { prompt_tokens: 1000, completion_tokens: 100 } });
  });
  expect((await turn(() => generateStudyPartnerReply({ message: "Hi", history: [] }))).value.content).toBe("The draft.");
  expect(fetchMock).toHaveBeenCalledTimes(2);
  expect(mocks.settle.mock.calls[0]![0].chargedCredits).toBeGreaterThan(0);
});

describe("the turn", () => {
  const spend = () => recordProviderUsage({ provider: AiProvider.GROQ, model: "m", inputTokens: 1000, outputTokens: 100, measured: true });

  it("counts from the start of the turn, before the hold", async () => {
    mocks.reserve.mockImplementation(async () => { later(230); return { id: "entry" }; });
    expect(isOutOfTime(await failure(turn(requests.completeChat!.send)))).toBe(true);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("counts from the request when that began earlier, and then takes no hold", async () => {
    const startedAt = Date.now();
    later(226);
    expect(isOutOfTime(await failure(turn(requests.completeChat!.send, { startedAt })))).toBe(true);
    await expect(beginMeteredTurn({ ...turnInput, startedAt })).rejects.toThrow(SENTENCE);
    expect(mocks.reserve).not.toHaveBeenCalled();
  });

  it("gives one time to several turns of the same request", async () => {
    const startedAt = Date.now();
    await turn(async () => { later(130); }, { startedAt });
    const second = failure(turn(requests.completeChat!.send, { startedAt }));
    await vi.advanceTimersByTimeAsync(60 * SECOND);
    expect(isOutOfTime(await second)).toBe(false);
    const third = failure(turn(requests.completeChat!.send, { startedAt }));
    await vi.advanceTimersByTimeAsync(50 * SECOND);
    expect(isOutOfTime(await third)).toBe(true);
  });

  it("is free when the time ran out, even where other failures are charged", async () => {
    await failure(turn(async () => { spend(); throw new JobOutOfTimeError(); }));
    expect(mocks.settle).toHaveBeenLastCalledWith(expect.objectContaining({ actualCredits: 0, chargedCredits: 0, inputTokens: 1000 }));
    await failure(turn(async () => { spend(); throw new Error("empty"); }));
    expect(mocks.settle.mock.calls[1]![0].chargedCredits).toBeGreaterThan(0);
  });

  it("keeps and charges what was finished just in time", async () => {
    const { value } = await turn(async () => { spend(); later(239); return "saved"; });
    expect(value).toBe("saved");
    expect(mocks.settle.mock.calls[0]![0].chargedCredits).toBeGreaterThan(0);
  });
});
