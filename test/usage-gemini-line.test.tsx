import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  queryRaw: vi.fn(), findPeriod: vi.fn(), findEntries: vi.fn(), findDay: vi.fn(), findShare: vi.fn(), groq: vi.fn(), openRouter: vi.fn(),
  env: { geminiApiKey: "fixture" as string | undefined, geminiDailyRequests: 18, geminiStudentRequests: 5, geminiScannedReserve: 4 },
}));

vi.mock("@/src/lib/config/env", () => ({ env: mocks.env }));
vi.mock("@/src/lib/config/public-env", () => ({ publicEnv: {} }));
vi.mock("@/src/lib/db/client", () => ({
  prisma: {
    $queryRaw: mocks.queryRaw,
    usagePeriod: { findFirst: mocks.findPeriod },
    usageEntry: { findMany: mocks.findEntries },
    geminiDay: { findUnique: mocks.findDay },
    geminiDayStudent: { findUnique: mocks.findShare },
  },
}));
vi.mock("@/src/lib/ai/providers/index", () => ({
  getGroqProvider: mocks.groq, getOpenRouterProvider: mocks.openRouter,
}));

import { PlanSection } from "@/src/features/settings/ui/sections/plan";
import { UsagePanel } from "@/src/features/usage/ui/usage-panel";
import { buildWeeklyUsage } from "@/src/features/usage/domain/weekly-usage";
import { readUsageSnapshot } from "@/src/features/usage/server/period";
import { nextProviderLabel } from "@/src/lib/ai/turn-attempts";

const weekly = buildWeeklyUsage("2026-12-19", []);

/** Both screens as Settings draws them, from the counters in the database. */
async function screens({
  used = 3, total = 5, closed = false, broken = false, old = 0,
  nextProvider = "Groq" as string | null, timeZone = "Asia/Manila", allowance = 1000,
} = {}) {
  mocks.findPeriod.mockResolvedValue({
    id: "period", allowanceCredits: allowance, geminiRequestAllowance: 18, spentCredits: 200,
    geminiRequests: old, periodEnd: new Date("2026-12-19T16:00:00Z"),
  });
  mocks.findShare.mockResolvedValue({ requests: used });
  mocks.findDay.mockImplementation(async () => {
    if (broken) throw new Error("no answer");
    return { requests: total, closedAt: closed ? new Date() : null };
  });
  mocks.queryRaw.mockResolvedValue([{ feature: "CHAT", actualCredits: 200, spentCredits: 200, geminiRequests: old }]);
  mocks.findEntries.mockResolvedValue(Array.from({ length: 5 }, () => ({ actualCredits: 20 })));
  const usage = await readUsageSnapshot({ userId: "owner", timeZone });
  const draw = (screen: ReactElement) => renderToStaticMarkup(screen).replaceAll("&#x27;", "'").replaceAll("\u202f", " ");
  return {
    panel: draw(<UsagePanel usage={usage} timeZone={timeZone} weekly={weekly} nextProvider={nextProvider} />),
    plan: draw(<PlanSection usage={usage} timeZone={timeZone} />),
  };
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.env.geminiApiKey = "fixture";
  mocks.env.geminiScannedReserve = 4;
  vi.useFakeTimers({ now: new Date("2026-12-19T02:00:00Z"), toFake: ["Date"] });
});
afterEach(() => { vi.useRealTimers(); });

describe("Google's AI in Settings", () => {
  it("is one line, the same on both screens", async () => {
    const { panel, plan } = await screens();
    expect(panel).toContain("Google AI: 3 of your 5 used today. Thales has 9 left for everyone.");
    expect(plan).toContain("Google AI: 3 of your 5 used today. Thales has 9 left for everyone.");
    expect(panel).not.toContain("Replies now use");
    expect(panel + plan).not.toContain("Gemini");
  });

  it("goes by the shared count, not the old one on the period", async () => {
    expect((await screens({ used: 0, total: 0, old: 18 })).panel)
      .toContain("Google AI: 0 of your 5 used today. Thales has 14 left for everyone.");
  });

  it.each([
    ["the student's share is used", { used: 5, total: 5 }, "Google AI: 5 of your 5 used today. Thales has 9 left for everyone. Replies now use Groq."],
    ["the day is used", { used: 1, total: 14 }, "Google AI: 1 of your 5 used today. Thales has 0 left for everyone. Replies now use Groq."],
    ["Google closed the day", { used: 1, total: 6, closed: true }, "Google AI: 1 of your 5 used today. Thales has 0 left for everyone. Replies now use Groq."],
  ])("names the next AI when %s, and leaves the credit figures alone", async (_what, counts, line) => {
    const { panel } = await screens(counts);
    expect(panel).toContain(line);
    // 800 credits left at 20 a message, whatever Google's AI has left.
    expect(panel).toContain("About 40 chat messages left.");
    expect(panel).toContain("Low usage");
    expect(panel).not.toContain("Limit reached");
  });

  const KEPT = "A few requests are kept each day for scanned PDFs, because only Google's AI can read them.";
  const WAIT = "A scanned PDF has to wait, because only Google's AI can read it.";

  it.each([
    ["requests are left", {}, 4, KEPT],
    ["only the kept ones are left", { used: 1, total: 15 }, 4, KEPT],
    ["the kept ones are gone too", { used: 1, total: 18 }, 4, WAIT],
    ["the student's share is used", { used: 5, total: 5 }, 4, WAIT],
    ["Google closed the day", { used: 1, total: 6, closed: true }, 4, WAIT],
    ["none are kept", {}, 0, WAIT],
  ])("says what a scanned PDF can still use when %s", async (_what, counts, reserve, sentence) => {
    mocks.env.geminiScannedReserve = reserve;
    const { plan } = await screens(counts);
    expect(plan).toContain(`When they run out, anything with readable text can use another AI. ${sentence}`);
    expect(plan).not.toContain(sentence === KEPT ? WAIT : KEPT);
  });

  it("promises no other AI when none is configured", async () => {
    expect((await screens({ used: 5, nextProvider: null })).panel).not.toContain("Replies now use");
  });

  it("says when each limit starts again, in the student's zone", async () => {
    const { panel, plan } = await screens();
    expect(panel).toContain("Credits reset at 12:00 AM in your time zone. Google AI starts again at 4:00 PM.");
    expect(plan).not.toMatch(/both limits/i);
    expect(plan).toContain("Credits start again");
    expect(plan).toContain("Sun 12:00 AM");
    expect(plan).toContain("Google AI starts again");
    expect(plan).toContain("Sat 4:00 PM");
    // Friday evening in California.
    expect((await screens({ timeZone: "America/Los_Angeles" })).panel).toContain("Google AI starts again at 12:00 AM on Saturday.");
  });

  it.each([
    ["it isn't set up", false],
    ["its count can't be read", true],
  ])("is left out when %s, and the page still draws", async (_what, broken) => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    if (!broken) mocks.env.geminiApiKey = undefined;
    const { panel, plan } = await screens({ broken });
    expect(panel + plan).not.toMatch(/Google|Gemini/);
    expect(panel).toContain("Credits reset at 12:00 AM in your time zone.");
    expect(plan).toContain("Credits start again");
  });
});

describe("the plan's allowance", () => {
  const REDUCED = "Your daily allowance is set below the standard one.";

  it.each([
    [2_000, "Free", "The standard allowance, and the only one there is."],
    // Opened before the allowance went up.
    [1_000, "Free", "The standard allowance is now 2,000 credits. You'll have it when your next day starts."],
    [1_500, "Free", "The standard allowance is now 2,000 credits. You'll have it when your next day starts."],
    [1_999, "Free", "The standard allowance is now 2,000 credits. You'll have it when your next day starts."],
    [500, "Limited", REDUCED],
    [999, "Limited", REDUCED],
    [5_000, "Extended", "Your daily allowance has been raised above the standard one."],
  ])("%i reads %s", async (allowance, label, sentence) => {
    const { plan } = await screens({ allowance });
    expect(plan).toContain(`>${label}<`);
    expect(plan).toContain(sentence);
    expect(plan).toContain(`200 of ${allowance.toLocaleString()}`);
  });
});

describe("the next provider", () => {
  it("is the first configured one in the student's order, never Gemini", () => {
    mocks.groq.mockReturnValue({ id: "GROQ", label: "Groq" });
    mocks.openRouter.mockReturnValue({ id: "OPENROUTER", label: "OpenRouter" });
    expect(nextProviderLabel("GEMINI")).toBe("Groq");
    expect(nextProviderLabel("OPENROUTER")).toBe("OpenRouter");

    mocks.groq.mockReturnValue(null);
    expect(nextProviderLabel("GROQ")).toBe("OpenRouter");
    mocks.openRouter.mockReturnValue(null);
    expect(nextProviderLabel("GEMINI")).toBeNull();
  });
});
