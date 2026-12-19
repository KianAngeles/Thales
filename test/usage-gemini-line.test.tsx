import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  queryRaw: vi.fn(), findPeriod: vi.fn(), findEntries: vi.fn(), groq: vi.fn(), openRouter: vi.fn(),
}));

vi.mock("@/src/lib/db/client", () => ({
  prisma: {
    $queryRaw: mocks.queryRaw,
    usagePeriod: { findFirst: mocks.findPeriod },
    usageEntry: { findMany: mocks.findEntries },
  },
}));
vi.mock("@/src/lib/ai/providers/index", () => ({
  getGroqProvider: mocks.groq, getOpenRouterProvider: mocks.openRouter,
}));

import { UsagePanel } from "@/src/features/usage/ui/usage-panel";
import { buildWeeklyUsage } from "@/src/features/usage/domain/weekly-usage";
import { readUsageSnapshot } from "@/src/features/usage/server/period";
import { nextProviderLabel } from "@/src/lib/ai/turn-attempts";

const weekly = buildWeeklyUsage("2026-12-19", []);

// The card as Settings draws it, from the counters in the database.
async function card(geminiRequests: number, nextProvider: string | null = "Groq") {
  mocks.findPeriod.mockResolvedValue({
    id: "period", allowanceCredits: 1000, geminiRequestAllowance: 18, spentCredits: 200,
    geminiRequests, periodEnd: new Date("2026-12-20T00:00:00Z"),
  });
  mocks.queryRaw.mockResolvedValue([{ feature: "CHAT", actualCredits: 200, spentCredits: 200, geminiRequests }]);
  mocks.findEntries.mockResolvedValue(Array.from({ length: 5 }, () => ({ actualCredits: 20 })));
  const usage = await readUsageSnapshot({ userId: "owner", timeZone: "UTC" });
  return renderToStaticMarkup(
    <UsagePanel usage={usage} timeZone="UTC" weekly={weekly} nextProvider={nextProvider} />,
  );
}

beforeEach(() => vi.resetAllMocks());

describe("the Gemini line in Settings", () => {
  it("counts today's Gemini requests while some are left", async () => {
    const html = await card(7);
    expect(html).toContain("Gemini: 7 of 18 used today.");
    expect(html).not.toContain("Replies now use");
  });

  it("names the next provider at 18 of 18, and leaves the credit figures alone", async () => {
    const html = await card(18);
    expect(html).toContain("Gemini: 18 of 18 used today. Replies now use Groq.");
    // 800 credits left at 20 a message, whatever Gemini has left.
    expect(html).toContain("About 40 chat messages left.");
    expect(await card(0)).toContain("About 40 chat messages left.");
    expect(html).toContain("Low usage");
    expect(html).not.toContain("Limit reached");
  });

  it("promises no other provider when none is configured", async () => {
    expect(await card(18, null)).not.toContain("Replies now use");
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
