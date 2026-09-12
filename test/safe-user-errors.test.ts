import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const secret = "sk-supersecretvalue123456789";
const mocks = vi.hoisted(() => ({
  requireApiUser: vi.fn(),
  requireOnboardedAppUser: vi.fn(),
  checkRateLimit: vi.fn(),
  isAnyChatProviderConfigured: vi.fn(),
  streamStudyPartnerReply: vi.fn(),
  generateStudyPartnerReply: vi.fn(),
  generateChatTitle: vi.fn(),
  isUsageLimitError: vi.fn(),
  beginMeteredTurn: vi.fn(),
  runMetered: vi.fn(),
  readPreferences: vi.fn(),
  finalizeResponse: vi.fn(),
}));

vi.mock("@/src/server/guards/require-api-user", () => ({
  requireApiUser: mocks.requireApiUser,
}));
vi.mock("@/src/server/auth/session", () => ({
  requireOnboardedAppUser: mocks.requireOnboardedAppUser,
}));
vi.mock("@/src/server/guards/rate-limit", () => ({
  checkRateLimit: mocks.checkRateLimit,
  rateLimits: { chat: {} },
  retryAfterSeconds: vi.fn(),
}));
vi.mock("@/src/features/study-partner/server/chain", () => ({
  generateChatTitle: mocks.generateChatTitle,
  generateStudyPartnerReply: mocks.generateStudyPartnerReply,
  isAnyChatProviderConfigured: mocks.isAnyChatProviderConfigured,
  streamStudyPartnerReply: mocks.streamStudyPartnerReply,
}));
vi.mock("@/src/features/usage/server/meter", () => ({
  beginMeteredTurn: mocks.beginMeteredTurn,
  isUsageLimitError: mocks.isUsageLimitError,
  runMetered: mocks.runMetered,
}));
vi.mock("@/src/features/settings/server/read", () => ({
  readPreferences: mocks.readPreferences,
}));
vi.mock("@/src/lib/db/client", () => ({ prisma: {} }));
vi.mock("@/src/lib/ai/gemini/client", () => ({
  geminiChatModel: "gemini-test",
}));
vi.mock("@/src/lib/supabase/server", () => ({
  createServerSupabaseClient: vi.fn(),
}));
vi.mock("@/src/features/usage/domain/estimates", () => ({
  estimateChatTurn: vi.fn().mockReturnValue({}),
}));
vi.mock("@/src/features/documents/server/grounding", () => ({
  buildDocumentGroundingContext: vi.fn(),
  documentGroundingSelect: {},
}));
vi.mock("@/src/features/quizzes/server/generation", () => ({
  quizGenerationDocumentSelect: {},
}));
vi.mock("@/src/features/study-partner/server/quiz", () => ({
  createChatQuiz: vi.fn(),
  resolveChatQuizTarget: vi.fn(),
}));
vi.mock("@/src/features/study-partner/server/navigation-context", () => ({
  buildNavigationContext: vi.fn(),
}));

import { getErrorMessage, PublicError } from "@/src/lib/errors";
import { FabricatedCitationError } from "@/src/features/research/domain/question";
import { BareCitationError } from "@/src/features/research/server/citation-validation";

describe("safe user-facing errors", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    mocks.finalizeResponse.mockImplementation((response) => response);
    mocks.isUsageLimitError.mockReturnValue(false);
    mocks.requireApiUser.mockResolvedValue({
      ok: true,
      appUser: { id: "user-1", timeZone: "UTC", displayName: "Ada" },
      finalizeResponse: mocks.finalizeResponse,
      supabase: {},
    });
    mocks.requireOnboardedAppUser.mockResolvedValue({
      id: "user-1",
      timeZone: "UTC",
    });
    mocks.checkRateLimit.mockResolvedValue({ ok: true });
    mocks.isAnyChatProviderConfigured.mockReturnValue(true);
    mocks.readPreferences.mockResolvedValue({
      preferredProvider: "GEMINI",
      grounding: "STRICT",
    });
  });

  it("returns only typed public errors verbatim", () => {
    const error = new PublicError("Conversation not found.", "NOT_FOUND");

    expect(getErrorMessage(error, "Fallback", "test request")).toBe(
      "Conversation not found.",
    );
    expect(console.error).not.toHaveBeenCalled();
  });

  it("does not trust a public-looking Error name by itself", () => {
    const error = new Error("pretend this is safe");
    error.name = "BareCitationError";

    expect(getErrorMessage(error, "Fallback", "test request")).toBe(
      "Fallback",
    );
  });

  it.each([
    class A extends BareCitationError {},
    class B extends FabricatedCitationError {},
  ])("recognizes typed public exceptions after constructor minification", (ErrorType) => {
    const error = new ErrorType([]);

    expect(error.constructor.name).not.toBe(error.name);
    expect(getErrorMessage(error, "Fallback", "test request")).toBe(
      error.message,
    );
    expect(console.error).not.toHaveBeenCalled();
  });

  it("replaces unknown details and logs redacted diagnostics with correlation", () => {
    const error = new Error(`provider failed with api_key=${secret}`);

    expect(getErrorMessage(error, "Safe fallback", "test request")).toBe(
      "Safe fallback",
    );
    expect(console.error).toHaveBeenCalledOnce();

    const diagnostic = JSON.stringify(vi.mocked(console.error).mock.calls[0]);
    expect(diagnostic).not.toContain(secret);
    expect(diagnostic).toContain("[REDACTED");
    expect(diagnostic).toMatch(
      /correlationId[^0-9a-f]+[0-9a-f]{8}-[0-9a-f-]{27,}/i,
    );
  });

  it.each([
    "SUPABASE_SERVICE_ROLE_KEY",
    "GOOGLE_CLIENT_SECRET",
  ])("redacts compound secret assignment %s", (key) => {
    const error = new Error(`configuration failed: ${key}=${secret}`);

    getErrorMessage(error, "Safe fallback", "test request");

    const diagnostic = JSON.stringify(vi.mocked(console.error).mock.calls[0]);
    expect(diagnostic).toContain(`${key}=[REDACTED]`);
    expect(diagnostic).not.toContain(secret);
  });

  it("does not leak provider details through the NDJSON stream", async () => {
    mocks.streamStudyPartnerReply.mockImplementation(async function* () {
      throw new Error(`provider response token=${secret}`);
    });
    mocks.beginMeteredTurn.mockResolvedValue({
      run: async (operation: () => Promise<void>) => operation(),
      settle: async () => ({}),
    });
    const { POST } = await import("@/app/api/study-partner/messages/route");
    const request = new NextRequest(
      "https://thales.test/api/study-partner/messages",
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ message: "Explain this" }),
      },
    );

    const response = await POST(request);
    const payload = await response.text();

    expect(payload).toContain(
      "Study partner reply failed. Try again in a moment.",
    );
    expect(payload).not.toContain(secret);
  });

  it("does not leak provider details through the Server Action", async () => {
    mocks.generateStudyPartnerReply.mockRejectedValue(
      new Error(`databaseUrl=postgres://owner:${secret}@db.test/app`),
    );
    mocks.runMetered.mockImplementation(
      async (_input: unknown, operation: () => Promise<unknown>) => ({
        value: await operation(),
      }),
    );
    const { sendStudyPartnerMessageAction } = await import(
      "@/src/features/study-partner/actions/study-partner"
    );
    const formData = new FormData();
    formData.set("message", "Explain this");

    await expect(sendStudyPartnerMessageAction({}, formData)).resolves.toEqual({
      message: "Study partner reply failed. Try again in a moment.",
    });
  });
});
