import { beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  vi.stubEnv("DATABASE_URL", "postgresql://localhost/test");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://example.test");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "test-key");
  return { findProject: vi.fn(), findChat: vi.fn(), notFound: vi.fn() };
});
vi.mock("next/navigation", () => ({ notFound: mocks.notFound }));
vi.mock("@/src/server/auth/session", () => ({ requireOnboardedAppUser: async () => ({ id: "owner" }) }));
vi.mock("@/src/features/research/server/projects", () => ({ readOwnedProject: mocks.findProject }));
vi.mock("@/src/features/research/server/chats", () => ({ readProjectResearchChat: mocks.findChat }));
vi.mock("@/src/lib/db/client", () => ({ prisma: {} }));

import ResearchProjectPage from "@/app/(app)/research/[projectId]/page";

beforeEach(() => {
  vi.resetAllMocks();
  mocks.findProject.mockResolvedValue({ id: "project-one" });
  mocks.findChat.mockResolvedValue(null);
  mocks.notFound.mockImplementation(() => { throw new Error("NEXT_HTTP_ERROR_FALLBACK;404"); });
});

it("uses the same not-found response for a chat outside the signed-in user's project", async () => {
  await expect(ResearchProjectPage({
    params: Promise.resolve({ projectId: "project-one" }),
    searchParams: Promise.resolve({ tab: "synthesis", chat: "other-chat" }),
  })).rejects.toThrow("NEXT_HTTP_ERROR_FALLBACK;404");

  expect(mocks.findChat).toHaveBeenCalledExactlyOnceWith("owner", "project-one", "other-chat");
  expect(mocks.notFound).toHaveBeenCalledOnce();
});
