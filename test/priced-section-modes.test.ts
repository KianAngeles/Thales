import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Structure, Draft and Coach for one section: all three check the price that
// was shown, none charges more, and a failed run is free.

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/src/lib/config/env", () => ({ env: { geminiApiKey: "fixture" }, isProduction: false }));
vi.mock("@/src/lib/config/public-env", () => ({ publicEnv: {} }));
vi.mock("@/src/lib/db/client", async () => ({ prisma: (await import("./support/priced-research")).prisma }));
vi.mock("@/src/server/progress", async () => ({ recordProgressEvent: (await import("./support/priced-research")).recordProgress }));
vi.mock("@/src/features/settings/server/read", () => ({
  readPreferences: async () => ({ preferredProvider: "GEMINI", researchDraftMode: "up_to_draft" }),
}));
vi.mock("@/src/features/usage/server/gemini-day", async () => (await import("./support/open-gemini")).openGeminiDay);
vi.mock("@/src/features/usage/server/period", async () => ({
  ...(await import("./support/priced-research")).period,
  adjustForAbsorbedCredits: (await vi.importActual<typeof import("@/src/features/usage/server/period")>("@/src/features/usage/server/period")).adjustForAbsorbedCredits,
}));

import { generateSectionDraft } from "@/src/features/research/server/generate-section-draft";
import { adjustForAbsorbedCredits } from "@/src/features/usage/server/period";
import { answers, ledger, provider, recordProgress, resetPricedResearch, save } from "./support/priced-research";

type Mode = "COACH" | "STRUCTURE" | "DRAFT";
const MODES: Mode[] = ["COACH", "STRUCTURE", "DRAFT"];
const ANSWERS = { COACH: answers.sectionCoach, STRUCTURE: answers.structure, DRAFT: answers.draft };

async function run(mode: Mode, quotedCredits: string | null, answer: unknown = ANSWERS[mode]) {
  provider.answer = answer;
  return generateSectionDraft({ id: "owner", timeZone: "UTC", startedAt: Date.now() }, {
    projectId: "p1", sectionId: "part1", mode, quotedCredits, draftConfirmed: true,
  });
}
const priceOf = async (mode: Mode) => (await run(mode, null)).updatedQuote!.credits;
const settled = () => ledger.settle.mock.calls.at(-1)![0];

beforeEach(() => {
  vi.resetAllMocks();
  for (const level of ["info", "warn", "error"] as const) vi.spyOn(console, level).mockImplementation(() => {});
  resetPricedResearch();
});
afterEach(() => vi.unstubAllGlobals());

describe.each(MODES)("%s", (mode) => {
  it("runs nothing for a missing, made-up or lower price", async () => {
    const price = await priceOf(mode);
    for (const quote of [null, "", "abc", "-1", String(price - 1)]) {
      expect((await run(mode, quote)).updatedQuote).toEqual({ sectionId: "part1", mode, credits: price });
    }
    expect(provider.fetch).not.toHaveBeenCalled();
    expect(ledger.reserve).not.toHaveBeenCalled();
  });

  it("never charges more than the price", async () => {
    const price = await priceOf(mode);
    provider.inputTokens = 900_000;
    expect((await run(mode, String(price))).message).toBeUndefined();

    expect(settled()).toMatchObject({ chargedCredits: price, inputTokens: 900_000 });
    // Draft stores what it used: the panel takes the difference off this feature.
    if (mode === "DRAFT") expect(settled().actualCredits).toBeGreaterThan(price);
    else expect(settled().actualCredits).toBe(price);
  });

  it("costs 0 when the answer can't be used, and counts its Gemini requests", async () => {
    expect((await run(mode, "999999", { nothing: true })).message).toBeTruthy();
    expect(settled()).toMatchObject({ actualCredits: 0, chargedCredits: 0 });
    expect(settled().geminiCalls).toBeGreaterThan(0);
  });
});

describe.each(["STRUCTURE", "DRAFT"] as const)("saving %s", (mode) => {
  it("costs 0 when it fails", async () => {
    save.mockImplementation(async () => { throw new Error("database down"); });
    expect((await run(mode, "999999")).message).toBeTruthy();
    expect(settled()).toMatchObject({ actualCredits: 0, chargedCredits: 0, geminiCalls: 1 });
  });

  it("costs 0 when the section was deleted meanwhile, and says so", async () => {
    save.mockImplementation(async () => ({ count: 0 }));
    expect((await run(mode, "999999")).message).toBe("That section could not be found.");
    expect(settled()).toMatchObject({ actualCredits: 0, chargedCredits: 0 });
  });

  it("is charged and saved even when its progress row fails", async () => {
    recordProgress.mockRejectedValue(new Error("database down"));
    expect((await run(mode, "999999")).saved).toBe(true);
    expect(settled().chargedCredits).toBeGreaterThan(0);
  });
});

it("adds up to what was charged in the usage panel, with all three over their price", async () => {
  provider.inputTokens = 900_000;
  for (const mode of MODES) await run(mode, "999999");
  const entries = ledger.settle.mock.calls.map(([entry]) => entry);
  const spent = entries.reduce((total, entry) => total + entry.chargedCredits, 0);

  expect(adjustForAbsorbedCredits([
    { feature: "RESEARCH_WRITING", actualCredits: entries.reduce((total, entry) => total + entry.actualCredits, 0) },
    { feature: "QUIZ", actualCredits: 50 },
  ], spent + 50)).toEqual([{ feature: "RESEARCH_WRITING", credits: spent }, { feature: "QUIZ", credits: 50 }]);
});
