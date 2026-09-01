import { beforeEach, describe, expect, it, vi } from "vitest";
import { CLEAR_CHATS_PHRASE } from "@/src/features/settings/domain/data-privacy";

const mocks = vi.hoisted(() => ({
  deleteMany: vi.fn(),
  revalidatePath: vi.fn(),
  requireUser: vi.fn(),
}));

vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidatePath }));
vi.mock("@/src/lib/db/client", () => ({
  prisma: { chatSession: { deleteMany: mocks.deleteMany } },
}));
vi.mock("@/src/server/auth/session", () => ({
  requireOnboardedAppUser: mocks.requireUser,
  getOptionalUser: vi.fn(),
}));
vi.mock("@/src/lib/supabase/admin", () => ({ createSupabaseAdminClient: vi.fn() }));
vi.mock("@/src/lib/supabase/server", () => ({ createServerSupabaseClient: vi.fn() }));

import { clearChatHistoryAction } from "@/src/features/settings/actions/data-privacy";

describe("destructive actions", () => {
  beforeEach(() => {
    mocks.deleteMany.mockReset();
    mocks.revalidatePath.mockReset();
    mocks.requireUser.mockResolvedValue({ id: "user-1" });
  });

  it("does not delete when the confirmation is wrong", async () => {
    const result = await clearChatHistoryAction("close enough");

    expect(result).toEqual({
      message: "That confirmation did not match. Nothing was deleted.",
    });
    expect(mocks.deleteMany).not.toHaveBeenCalled();
  });

  it("deletes only the authenticated user's sessions and revalidates afterward", async () => {
    mocks.deleteMany.mockResolvedValue({ count: 3 });

    await expect(clearChatHistoryAction(CLEAR_CHATS_PHRASE)).resolves.toEqual({
      ok: true,
      deletedCount: 3,
    });
    expect(mocks.deleteMany).toHaveBeenCalledWith({ where: { userId: "user-1" } });
    expect(mocks.revalidatePath).toHaveBeenCalledTimes(4);
  });
});
