import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { UsageFeature } from "@prisma/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  geminiDayKey, geminiDayOpensAt, geminiRefusalMessage, googleAiLine, refusalFor,
} from "@/src/features/usage/domain/gemini-day";

// Google's free day, shared by everyone. The rules and the words are pure; the
// transport runs for real below, with only the count and the network faked. The
// count itself is tested on the real schema in gemini-day-sql.test.ts.

const mocks = vi.hoisted(() => ({
  env: { geminiApiKey: "gemini-test", geminiDailyRequests: 18, geminiStudentRequests: 5, geminiScannedReserve: 4 } as Record<string, unknown>,
  claim: vi.fn(), close: vi.fn(), read: vi.fn(), snapshot: vi.fn(),
}));

vi.mock("@/src/lib/config/env", () => ({ env: mocks.env }));
vi.mock("@/src/lib/config/public-env", () => ({ publicEnv: {} }));
vi.mock("@/src/lib/db/client", () => ({ prisma: {} }));
vi.mock("@/src/features/usage/server/gemini-day", () => ({
  claimGeminiRequest: mocks.claim, closeGeminiDay: mocks.close, readGoogleAi: mocks.read,
}));
vi.mock("@/src/features/usage/server/period", () => ({
  sweepExpiredReservations: async () => 0,
  openPeriod: async () => ({ id: "period" }),
  reserveCreditsWithEntry: async () => ({ id: "entry" }),
  settleReservation: async () => true,
  releaseReservation: async () => true,
  readUsageSnapshot: mocks.snapshot,
}));

import { streamGeminiStudyPartnerReply } from "@/src/lib/ai/gemini/chat";
import { generateGeminiFlashcards } from "@/src/lib/ai/gemini/flashcards";
import { generateGeminiQuiz } from "@/src/lib/ai/gemini/quiz";
import { generateGeminiResearchJson } from "@/src/lib/ai/gemini/research";
import { generateGeminiSummary } from "@/src/lib/ai/gemini/summary";
import { runMetered } from "@/src/features/usage/server/meter";
import { generateSummaryWithFallback } from "@/src/lib/ai/pipelines/document-generation";

const at = (iso: string) => new Date(iso);
const OPEN = { used: 0, share: 5, left: 14, leftForScans: 18, opensAt: at("2026-12-28T08:00:00Z") };

describe("Google's day", () => {
  it.each([
    // Winter: midnight in California is 08:00 UTC, 4 PM in Manila.
    ["2026-12-27T07:59:59Z", "2026-12-26", "2026-12-27T08:00:00Z"],
    ["2026-12-27T08:00:00Z", "2026-12-27", "2026-12-28T08:00:00Z"],
    // Summer: 07:00 UTC.
    ["2026-07-01T06:59:59Z", "2026-06-30", "2026-07-01T07:00:00Z"],
    // Clocks go forward on 8 March 2026: that day is 23 hours long.
    ["2026-03-08T07:59:59Z", "2026-03-07", "2026-03-08T08:00:00Z"],
    ["2026-03-08T08:00:00Z", "2026-03-08", "2026-03-09T07:00:00Z"],
    ["2026-03-09T06:59:59Z", "2026-03-08", "2026-03-09T07:00:00Z"],
    // And back on 1 November 2026: 25 hours.
    ["2026-11-01T06:59:59Z", "2026-10-31", "2026-11-01T07:00:00Z"],
    ["2026-11-01T07:00:00Z", "2026-11-01", "2026-11-02T08:00:00Z"],
    ["2026-11-02T07:59:59Z", "2026-11-01", "2026-11-02T08:00:00Z"],
  ])("at %s is %s, and the next opens at %s", (now, day, opens) => {
    expect(geminiDayKey(at(now))).toBe(day);
    expect(geminiDayOpensAt(at(now))).toEqual(at(opens));
  });
});

describe("the words", () => {
  const words = (over: object = {}) => geminiRefusalMessage({
    reason: "student", scannedPdf: true, share: 5, opensAt: at("2026-12-28T08:00:00Z"),
    timeZone: "Asia/Manila", now: at("2026-12-28T02:00:00Z"), ...over,
  });

  it("say exactly what the plan says", () => {
    expect(words()).toBe("You've used your 5 Google AI requests for today. Only Google's AI can read this scanned PDF. Try again after 4:00 PM.");
    expect(words({ reason: "day" })).toBe("Google's free AI is used up for today. Only it can read this scanned PDF. Try again after 4:00 PM.");
    expect(googleAiLine({ used: 3, share: 5, left: 9 })).toBe("Google AI: 3 of your 5 used today. Thales has 9 left for everyone.");
  });

  it("don't talk about a scanned PDF when there is none", () => {
    expect(words({ scannedPdf: false })).toBe("You've used your 5 Google AI requests for today. Try again after 4:00 PM.");
    expect(words({ scannedPdf: false, reason: "day" })).toBe("Google's free AI is used up for today. Try again after 4:00 PM.");
  });

  it("take the number from the settings, and say one request", () => {
    expect(words({ share: 7 })).toContain("your 7 Google AI requests");
    expect(words({ share: 1 })).toContain("You've used your 1 Google AI request for today.");
  });

  it("name the day when it isn't today for the student", () => {
    // 5 PM in Manila on Sunday: Google's day opens on Monday at 4 PM.
    expect(words({ now: at("2026-12-27T09:00:00Z") })).toContain("Try again after 4:00 PM on Monday.");
    expect(words({ timeZone: "America/Los_Angeles", now: at("2026-12-27T20:00:00Z") })).toContain("Try again after 12:00 AM on Monday.");
    // 23:30 on Sunday in London: Monday 08:00 is tomorrow.
    expect(words({ timeZone: "Europe/London", now: at("2026-12-27T23:30:00Z") })).toContain("Try again after 8:00 AM on Monday.");
    expect(words({ timeZone: "not a zone" })).toContain("Try again after 8:00 AM.");
  });
});

describe("who is refused before asking", () => {
  it.each([
    [{}, null, null],
    [{ used: 5 }, "student", "student"],
    [{ left: 0, leftForScans: 4 }, "day", null],
    [{ left: 0, leftForScans: 0 }, "day", "day"],
    [{ used: 5, left: 0, leftForScans: 0 }, "student", "student"],
  ])("%j", (over, ordinary, scanned) => {
    expect(refusalFor({ ...OPEN, ...over }, false)?.reason ?? null).toBe(ordinary);
    expect(refusalFor({ ...OPEN, ...over }, true)?.reason ?? null).toBe(scanned);
  });
});

async function loadSettings(values: Record<string, string | undefined>) {
  vi.resetModules();
  vi.stubEnv("DATABASE_URL", "postgresql://unused");
  for (const name of ["GEMINI_DAILY_REQUESTS", "GEMINI_STUDENT_REQUESTS", "GEMINI_SCANNED_RESERVE"]) vi.stubEnv(name, values[name] ?? "");
  const { env } = await vi.importActual<typeof import("@/src/lib/config/env")>("@/src/lib/config/env");
  return [env.geminiDailyRequests, env.geminiStudentRequests, env.geminiScannedReserve];
}

describe("the settings", () => {
  afterEach(() => { vi.unstubAllEnvs(); });

  it("are 450, 40 and 30 unless set", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await loadSettings({})).toEqual([450, 40, 30]);
    expect(log).not.toHaveBeenCalled();
    expect(await loadSettings({ GEMINI_DAILY_REQUESTS: " 200 ", GEMINI_STUDENT_REQUESTS: "20", GEMINI_SCANNED_RESERVE: "0" })).toEqual([200, 20, 0]);
    expect(log).not.toHaveBeenCalled();
  });

  it.each(["abc", "-1", "4.5", "1e3", "0", "99999999999"])("fall back, and say so in the log, for %s", async (value) => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await loadSettings({ GEMINI_DAILY_REQUESTS: value, GEMINI_STUDENT_REQUESTS: value })).toEqual([450, 40, 30]);
    expect(log).toHaveBeenCalledTimes(2);
    expect(log.mock.calls.join("\n")).toContain("GEMINI_DAILY_REQUESTS");
  });
});

describe("a reserve that leaves nothing for ordinary work", () => {
  afterEach(() => { vi.unstubAllEnvs(); });

  it.each([
    [{ GEMINI_DAILY_REQUESTS: "40", GEMINI_SCANNED_RESERVE: "40" }, [40, 40, 30], 1],
    [{ GEMINI_DAILY_REQUESTS: "31", GEMINI_SCANNED_RESERVE: "500", GEMINI_STUDENT_REQUESTS: "3" }, [31, 3, 30], 1],
    // The default reserve doesn't fit this day either.
    [{ GEMINI_DAILY_REQUESTS: "18" }, [18, 40, 0], 1],
    [{ GEMINI_DAILY_REQUESTS: "30", GEMINI_SCANNED_RESERVE: "31" }, [30, 40, 0], 1],
    [{ GEMINI_SCANNED_RESERVE: "450" }, [450, 40, 30], 1],
    [{ GEMINI_DAILY_REQUESTS: "6", GEMINI_SCANNED_RESERVE: "5" }, [6, 40, 5], 0],
    [{ GEMINI_DAILY_REQUESTS: "1", GEMINI_SCANNED_RESERVE: "0" }, [1, 40, 0], 0],
  ])("is lowered, never the day, and logged when it has to be: %j", async (values, expected, logged) => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await loadSettings(values)).toEqual(expected);
    expect(log).toHaveBeenCalledTimes(logged);
    if (logged) expect(log.mock.calls[0]![0]).toMatch(/GEMINI_SCANNED_RESERVE.*GEMINI_DAILY_REQUESTS/);
  });
});

const turn = <T,>(work: () => Promise<T>) => runMetered({
  userId: "sam", timeZone: "UTC", startedAt: Date.now(), feature: UsageFeature.SUMMARY,
  estimate: { credits: 5, inputTokens: 1, outputTokens: 1, complexityScore: 0 },
}, work);

async function drain(stream: AsyncIterable<string>) {
  for await (const chunk of stream) void chunk;
}

/** Every function that sends something to Gemini. */
const senders: Record<string, () => Promise<unknown>> = {
  streamGeminiStudyPartnerReply: () => drain(streamGeminiStudyPartnerReply({ message: "Hi", history: [] })),
  generateGeminiFlashcards: () => generateGeminiFlashcards({ title: "T", content: "C", count: 5 }),
  generateGeminiQuiz: () => generateGeminiQuiz({ title: "T", content: "C" }),
  generateGeminiResearchJson: () => generateGeminiResearchJson({ prompt: "P", schema: { type: "object" } }),
  generateGeminiSummary: () => generateGeminiSummary({ title: "T", content: "C" }),
};

const fetchMock = vi.fn();
const REQUESTS_A_DAY = "GenerateRequestsPerDayPerProjectPerModel-FreeTier";
const REQUESTS_A_MINUTE = "GenerateRequestsPerMinutePerProjectPerModel-FreeTier";
const TOKENS_A_MINUTE = "GenerateContentInputTokensPerModelPerMinute-FreeTier";
/** A refusal the way Google writes one. */
const refusal = (...quotaIds: string[]) => Response.json({
  error: {
    code: 429, status: "RESOURCE_EXHAUSTED",
    message: "You exceeded your current quota.",
    details: [
      { "@type": "type.googleapis.com/google.rpc.Help", links: [{ description: "Learn more about Gemini API quotas", url: "https://ai.google.dev/gemini-api/docs/rate-limits" }] },
      {
        "@type": "type.googleapis.com/google.rpc.QuotaFailure",
        violations: quotaIds.map((quotaId) => ({
          quotaMetric: quotaId === TOKENS_A_MINUTE
            ? "generativelanguage.googleapis.com/generate_content_free_tier_input_token_count"
            : "generativelanguage.googleapis.com/generate_content_free_tier_requests",
          quotaId, quotaDimensions: { location: "global", model: "gemini-3.5-flash-lite" }, quotaValue: "15",
        })),
      },
      { "@type": "type.googleapis.com/google.rpc.RetryInfo", retryDelay: "38s" },
    ],
  },
}, { status: 429 });
const dailyRefusal = () => refusal(REQUESTS_A_DAY);

beforeEach(() => {
  vi.resetAllMocks();
  for (const level of ["info", "warn", "error"] as const) vi.spyOn(console, level).mockImplementation(() => {});
  mocks.claim.mockResolvedValue({ ok: true, day: "2026-12-26" });
  mocks.close.mockResolvedValue(undefined);
  mocks.read.mockResolvedValue(OPEN);
  mocks.snapshot.mockResolvedValue({ remainingCredits: 900, resetsAt: "2026-12-28T00:00:00Z" });
  fetchMock.mockImplementation(async () => Response.json({ error: { message: "down" } }, { status: 503 }));
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

describe.each(Object.entries(senders))("%s", (_name, send) => {
  it("claims just before it sends, every time", async () => {
    await turn(async () => {
      await send().catch(() => {});
      await send().catch(() => {});
    });
    expect(mocks.claim.mock.calls).toEqual([[{ userId: "sam", onlyGemini: false }], [{ userId: "sam", onlyGemini: false }]]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(mocks.claim.mock.invocationCallOrder[1]).toBeGreaterThan(fetchMock.mock.invocationCallOrder[0]!);
    expect(mocks.claim.mock.invocationCallOrder[1]).toBeLessThan(fetchMock.mock.invocationCallOrder[1]!);
  });

  it("sends nothing when it is refused, or when the count can't be written", async () => {
    mocks.claim.mockResolvedValue({ ok: false, reason: "day", opensAt: OPEN.opensAt });
    await expect(turn(send)).rejects.toThrow();
    mocks.claim.mockRejectedValue(new Error("database down"));
    await expect(turn(send)).rejects.toThrow();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(vi.mocked(console.error).mock.calls.join("\n")).toContain("database down");
  });

  it("sends nothing outside a metered turn", async () => {
    await expect(send()).rejects.toThrow(/runMetered/);
    expect(mocks.claim).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(vi.mocked(console.error).mock.calls.join("\n")).toContain("not metered");
  });

  it("closes the day it claimed when Google says the day is used up", async () => {
    fetchMock.mockImplementation(async () => dailyRefusal());
    await expect(turn(send)).rejects.toThrow("You exceeded your current quota.");
    // The day of the claim, whatever day it is by the time the answer comes.
    expect(mocks.close).toHaveBeenCalledExactlyOnceWith("2026-12-26");
  });

  it("closes it when the minute and the day are both used up", async () => {
    fetchMock.mockImplementation(async () => refusal(REQUESTS_A_MINUTE, TOKENS_A_MINUTE, REQUESTS_A_DAY));
    await expect(turn(send)).rejects.toThrow("You exceeded your current quota.");
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("doesn't close it for a busy minute, or any other failure", async () => {
    for (const minute of [[REQUESTS_A_MINUTE], [TOKENS_A_MINUTE], [REQUESTS_A_MINUTE, TOKENS_A_MINUTE]]) {
      fetchMock.mockImplementation(async () => refusal(...minute));
      await expect(turn(send)).rejects.toThrow("You exceeded your current quota.");
    }
    fetchMock.mockImplementation(async () => new Response("<html>Bad gateway</html>", { status: 502 }));
    await expect(turn(send)).rejects.toThrow();
    expect(mocks.close).not.toHaveBeenCalled();
  });

  it("still reports Google's refusal when the day can't be closed", async () => {
    fetchMock.mockImplementation(async () => dailyRefusal());
    mocks.close.mockRejectedValue(new Error("database down"));
    await expect(turn(send)).rejects.toThrow("You exceeded your current quota.");
  });
});

describe("when Google itself says the day is used up", () => {
  const document = {
    title: "T", notes: "", hasPdfSource: true, extractionStatus: "READY" as const, extractedText: "Sleep helps memory.",
    file: { mimeType: "application/pdf", dataBase64: "JVBERi0=" },
  };
  const scan = { ...document, extractionStatus: "INSUFFICIENT" as const, extractedText: "" };
  const withOpenRouter = (answer: () => Response) => {
    Object.assign(mocks.env, { openrouterApiKey: "openrouter-test", openrouterChatModel: "openrouter/test" });
    fetchMock.mockImplementation(async (url: string) => String(url).includes("googleapis") ? dailyRefusal() : answer());
  };
  beforeEach(() => {
    vi.useFakeTimers({ now: at("2026-12-28T02:00:00Z"), toFake: ["Date"] });
    fetchMock.mockImplementation(async () => dailyRefusal());
  });
  afterEach(() => { delete mocks.env.openrouterApiKey; });

  it("tells the student so, once the day is closed", async () => {
    await expect(turn(() => generateSummaryWithFallback(document)))
      .rejects.toThrow("Google's free AI is used up for today. Try again after 8:00 AM.");
    expect(mocks.close).toHaveBeenCalledOnce();
    expect(mocks.close.mock.invocationCallOrder[0]).toBeLessThan(mocks.snapshot.mock.invocationCallOrder[0]!);
  });

  it("names the scanned PDF, though another AI is set up", async () => {
    withOpenRouter(() => Response.json({}));
    await expect(turn(() => generateSummaryWithFallback(scan)))
      .rejects.toThrow("Google's free AI is used up for today. Only it can read this scanned PDF. Try again after 8:00 AM.");
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it("still asks the next AI first", async () => {
    withOpenRouter(() => Response.json({
      choices: [{ message: { content: "Sleep helps." }, finish_reason: "stop" }], usage: { prompt_tokens: 10, completion_tokens: 5 },
    }));
    const { value } = await turn(() => generateSummaryWithFallback(document));
    expect(value.provider).toBe("OPENROUTER");
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it.each([REQUESTS_A_MINUTE, TOKENS_A_MINUTE])("asks the next AI after a busy minute too, and leaves the day open: %s", async (quotaId) => {
    withOpenRouter(() => Response.json({
      choices: [{ message: { content: "Sleep helps." }, finish_reason: "stop" }], usage: { prompt_tokens: 10, completion_tokens: 5 },
    }));
    const next = fetchMock.getMockImplementation()!;
    fetchMock.mockImplementation(async (url: string) => String(url).includes("googleapis") ? refusal(quotaId) : next(url));
    expect((await turn(() => generateSummaryWithFallback(document))).value.provider).toBe("OPENROUTER");
    expect(mocks.close).not.toHaveBeenCalled();
  });

  it("goes by the day the request was made, when midnight in California passes meanwhile", async () => {
    vi.setSystemTime(at("2026-12-28T07:59:59Z"));
    fetchMock.mockImplementation(async () => { vi.setSystemTime(at("2026-12-28T08:00:01Z")); return dailyRefusal(); });
    // Not tomorrow at 8: the new day has already started.
    await expect(turn(() => generateSummaryWithFallback(document))).rejects.toThrow(/Try again after 8:00 AM\.$/);
  });

  it("falls back to the general sentence when this one can't be written", async () => {
    mocks.snapshot.mockRejectedValueOnce(new Error("database down"));
    await expect(turn(() => generateSummaryWithFallback(document))).rejects.toThrow("Thales has used up its free AI for now.");
  });
});

describe("the only way to Google's AI", () => {
  const files = (folder: string): string[] => readdirSync(folder, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory() ? files(join(folder, entry.name)) : /\.(ts|tsx|js|jsx|mjs|cjs|mts|cts)$/.test(entry.name) ? [join(folder, entry.name)] : []);
  const code = ["src", "app", "scripts", "prisma"].flatMap(files)
    .concat(readdirSync(".").filter((name) => /\.(ts|js|mjs|mts)$/.test(name)))
    .map((path) => ({ path: path.replaceAll("\\", "/"), text: readFileSync(path, "utf8") }));

  it("is one file, which claims first", () => {
    // A new file here has to claim too: send through request.ts instead.
    expect(code.filter(({ text }) => /generativelanguage|aiplatform\.googleapis|@google\/gen/i.test(text)).map(({ path }) => path))
      .toEqual(["src/lib/ai/gemini/request.ts"]);
  });

  it("is what every function above is, and there is no other", () => {
    const using = code.filter(({ path, text }) => path !== "src/lib/ai/gemini/request.ts" && /\bsendToGemini\(/.test(text));
    const found = using.flatMap(({ text }) => text.split(/^export async function\*? /m).slice(1)
      .filter((part) => part.includes("sendToGemini(")).map((part) => /^\w+/.exec(part)![0]));
    expect(found.sort()).toEqual(Object.keys(senders).sort());
    // One use each, so none is hidden in a helper.
    expect(using.flatMap(({ text }) => text.match(/\bsendToGemini\(/g)!)).toHaveLength(found.length);
  });
});
