import { beforeEach, describe, expect, it, vi } from "vitest";
import { ChatSessionMode } from "@prisma/client";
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
  findSession: vi.fn(),
  createSession: vi.fn(),
  updateSession: vi.fn(),
  createMessage: vi.fn(),
  beginMeteredTurn: vi.fn(),
  findDocument: vi.fn(),
  buildGrounding: vi.fn(),
  readPreferences: vi.fn(),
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
vi.mock("@/src/lib/db/client", () => ({
  prisma: {
    chatSession: { findFirst: mocks.findSession, create: mocks.createSession, update: mocks.updateSession },
    chatMessage: { create: mocks.createMessage },
    document: { findFirst: mocks.findDocument },
  },
}));
vi.mock("@/src/lib/ai/gemini/client", () => ({ geminiChatModel: {} }));
vi.mock("@/src/lib/supabase/server", () => ({
  createServerSupabaseClient: vi.fn(),
}));
vi.mock("@/src/features/usage/domain/estimates", () => ({
  estimateChatTurn: vi.fn(),
}));
vi.mock("@/src/features/usage/server/meter", () => ({
  beginMeteredTurn: mocks.beginMeteredTurn,
  isUsageLimitError: vi.fn(),
  runMetered: vi.fn(),
}));
vi.mock("@/src/features/documents/server/grounding", () => ({
  buildDocumentGroundingContext: mocks.buildGrounding,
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
  readPreferences: mocks.readPreferences,
}));
vi.mock("@/src/lib/ai/providers/index", () => ({
  getGroqProvider: () => ({ id: "GROQ" }),
  getOpenRouterProvider: () => null,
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

  it.each([true, false])("rejects a Research session ID before generation or writes (provider configured: %s)", async (configured) => {
    const researchSession = { id: "research-1", userId: "user-1", mode: ChatSessionMode.RESEARCH };
    mocks.checkRateLimit.mockResolvedValue({ ok: true });
    mocks.isAnyChatProviderConfigured.mockReturnValue(configured);
    mocks.findSession.mockImplementation(async ({ where }) =>
      where.id === researchSession.id &&
      where.userId === researchSession.userId &&
      where.mode?.not !== researchSession.mode
        ? researchSession
        : null,
    );

    const { POST } = await import("@/app/api/study-partner/messages/route");
    const response = await POST(new NextRequest("https://thales.test/api/study-partner/messages", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ message: "Follow-up question", sessionId: researchSession.id }),
    }));

    expect(response.status).toBe(404);
    await expect(response.json()).resolves.toEqual({ message: "Conversation not found." });
    expect(mocks.findSession).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      where: { id: researchSession.id, userId: researchSession.userId, mode: { not: ChatSessionMode.RESEARCH } },
    }));
    expect(mocks.isAnyChatProviderConfigured).not.toHaveBeenCalled();
    expect(mocks.beginMeteredTurn).not.toHaveBeenCalled();
    expect(mocks.streamStudyPartnerReply).not.toHaveBeenCalled();
    expect(mocks.createSession).not.toHaveBeenCalled();
    expect(mocks.updateSession).not.toHaveBeenCalled();
    expect(mocks.createMessage).not.toHaveBeenCalled();
  });

  it.each([
    ["Explain this document", true],
    // A quiz can come from another document, so its own chain decides.
    ["Quiz me on my biology notes", false],
  ])("says before the reply starts whether only Gemini can read the PDF: %s", async (message, expected) => {
    const scanned = { title: "Scan", notes: "", hasPdfSource: true, extractionStatus: "INSUFFICIENT", extractedText: "" };
    mocks.checkRateLimit.mockResolvedValue({ ok: true });
    mocks.isAnyChatProviderConfigured.mockReturnValue(true);
    mocks.findDocument.mockResolvedValue({ id: "doc-1" });
    mocks.buildGrounding.mockResolvedValue(scanned);
    mocks.readPreferences.mockResolvedValue({});
    const refused = new Error("limit reached");
    mocks.beginMeteredTurn.mockRejectedValue(refused);

    const { POST } = await import("@/app/api/study-partner/messages/route");
    await expect(POST(new NextRequest("https://thales.test/api/study-partner/messages", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ message, documentId: "doc-1" }),
    }))).rejects.toBe(refused);

    expect(mocks.beginMeteredTurn).toHaveBeenCalledWith(expect.objectContaining({ needsGemini: expected }));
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
