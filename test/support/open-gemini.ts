import type * as GeminiDay from "@/src/features/usage/server/gemini-day";
import type * as GeminiLimit from "@/src/features/usage/server/gemini-limit";

// Google's count with requests left, for tests about something else. The first
// stands in for `usage/server/gemini-day` where the meter is real. Where the
// meter is faked, the second stands in for `usage/server/gemini-limit` too, so
// a request still has a student to be counted for.

export const openGeminiDay: Omit<typeof GeminiDay, "readGeminiDay"> = {
  claimGeminiRequest: async () => ({ ok: true, day: "2026-12-27" }),
  closeGeminiDay: async () => {},
  readGoogleAi: async () => null,
  isGeminiUsedUp: async () => false,
};

export const openGeminiLimit: typeof GeminiLimit = {
  geminiLimit: () => null,
  geminiTurn: () => ({ userId: "student", onlyGemini: false, openForScans: true, limitError: async () => new Error("limit") }),
  withGeminiLimit: (_refuse, work) => work(),
};
