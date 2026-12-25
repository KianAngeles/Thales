import { expect, it, vi } from "vitest";

const findPeriod = vi.hoisted(() => vi.fn());
vi.mock("@/src/lib/db/client", () => ({ prisma: { usagePeriod: { findFirst: findPeriod } } }));

import { isGeminiUsedUp } from "@/src/features/usage/server/period";

it.each([
  [null, false],
  [{ geminiRequests: 17, geminiRequestAllowance: 18 }, false],
  [{ geminiRequests: 18, geminiRequestAllowance: 18 }, true],
])("reads whether today's Gemini requests are gone: %j -> %s", async (period, usedUp) => {
  findPeriod.mockResolvedValue(period);
  expect(await isGeminiUsedUp("owner")).toBe(usedUp);
  expect(findPeriod.mock.calls.at(-1)![0].where.userId).toBe("owner");
});
