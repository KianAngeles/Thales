import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { maxStudyPartnerMessageCharacters } from "@/src/features/study-partner/domain/message";

const mocks = vi.hoisted(() => ({
  requireApiUser: vi.fn(),
  requireOnboardedAppUser: vi.fn(),
  checkRateLimit: vi.fn(),
  isAnyChatProviderConfigured: vi.fn(),
  generateChatTitle: vi.fn(),
  generateStudyPartnerReply: vi.fn(),
  streamStudyPartnerReply: vi.fn(),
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
vi.mock("@/src/lib/db/client", () => ({ prisma: {} }));
vi.mock("@/src/lib/ai/gemini/client", () => ({ geminiChatModel: {} }));
vi.mock("@/src/lib/supabase/server", () => ({
  createServerSupabaseClient: vi.fn(),
}));
vi.mock("@/src/features/usage/domain/estimates", () => ({
  estimateChatTurn: vi.fn(),
}));
vi.mock("@/src/features/usage/server/meter", () => ({
  beginMeteredTurn: vi.fn(),
  isUsageLimitError: vi.fn(),
  runMetered: vi.fn(),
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
vi.mock("@/src/features/settings/server/read", () => ({
  readPreferences: vi.fn(),
}));

describe("Study Partner message entry points", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
    mocks.finalizeResponse.mockImplementation((response) => response);
    mocks.requireApiUser.mockResolvedValue({
      ok: true,
      appUser: { id: "user-1", timeZone: "UTC" },
      finalizeResponse: mocks.finalizeResponse,
      supabase: {},
    });
    mocks.requireOnboardedAppUser.mockResolvedValue({
      id: "user-1",
      timeZone: "UTC",
    });
  });

  it("returns 413 before rate-limit, database, or provider work in the API", async () => {
    const { POST } = await import("@/app/api/study-partner/messages/route");
    const request = new NextRequest(
      "https://thales.test/api/study-partner/messages",
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          message: "a".repeat(maxStudyPartnerMessageCharacters + 1),
        }),
      },
    );

    const response = await POST(request);

    expect(response.status).toBe(413);
    expect(mocks.finalizeResponse).toHaveBeenCalledOnce();
    await expect(response.json()).resolves.toMatchObject({
      message: expect.stringContaining("8,000 characters"),
    });
    expect(mocks.checkRateLimit).not.toHaveBeenCalled();
    expect(mocks.isAnyChatProviderConfigured).not.toHaveBeenCalled();
    expect(mocks.streamStudyPartnerReply).not.toHaveBeenCalled();
  });

  it("returns validation feedback before provider work in the Server Action", async () => {
    const { sendStudyPartnerMessageAction } = await import(
      "@/src/features/study-partner/actions/study-partner"
    );
    const formData = new FormData();
    formData.set("message", "😀".repeat(6_001));

    await expect(sendStudyPartnerMessageAction({}, formData)).resolves.toEqual({
      message: "Keep messages to 8,000 characters and 24 KB or less.",
    });
    expect(mocks.isAnyChatProviderConfigured).not.toHaveBeenCalled();
    expect(mocks.generateStudyPartnerReply).not.toHaveBeenCalled();
  });
});
