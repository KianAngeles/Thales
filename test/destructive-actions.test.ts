import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  CLEAR_CHATS_PHRASE,
  DELETE_ACCOUNT_PHRASE,
  DELETE_DATA_PHRASE,
} from "@/src/features/settings/domain/data-privacy";

const mocks = vi.hoisted(() => ({
  deleteMany: vi.fn(),
  revalidatePath: vi.fn(),
  requireUser: vi.fn(),
  researchDeleteMany: vi.fn(),
  documentFindMany: vi.fn(),
  transaction: vi.fn(),
  userDelete: vi.fn(),
  getOptionalUser: vi.fn(),
  adminDeleteUser: vi.fn(),
  signOut: vi.fn(),
  storageRemove: vi.fn(),
}));

vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidatePath }));
vi.mock("@/src/lib/db/client", () => ({
  prisma: {
    chatSession: { deleteMany: mocks.deleteMany },
    // Research gets its own spy rather than sharing the sweep’s: an
    // assertion about the project delete must not pass on a neighbour’s call.
    researchProject: { deleteMany: mocks.researchDeleteMany },
    progressEvent: { deleteMany: vi.fn() },
    quizSet: { deleteMany: vi.fn() },
    flashcardSet: { deleteMany: vi.fn() },
    summary: { deleteMany: vi.fn() },
    document: { deleteMany: vi.fn(), findMany: mocks.documentFindMany },
    collection: { deleteMany: vi.fn() },
    user: { delete: mocks.userDelete },
    $transaction: mocks.transaction,
  },
}));
vi.mock("@/src/server/auth/session", () => ({
  requireOnboardedAppUser: mocks.requireUser,
  getOptionalUser: mocks.getOptionalUser,
}));
vi.mock("@/src/lib/supabase/admin", () => ({
  createSupabaseAdminClient: () => ({
    auth: { admin: { deleteUser: mocks.adminDeleteUser } },
  }),
}));
vi.mock("@/src/lib/supabase/server", () => ({
  createServerSupabaseClient: async () => ({
    auth: { signOut: mocks.signOut },
    storage: { from: () => ({ remove: mocks.storageRemove }) },
  }),
}));

import {
  clearChatHistoryAction,
  deleteAccountAction,
  deleteStudyDataAction,
} from "@/src/features/settings/actions/data-privacy";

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

// The delete half of the obligation in docs/research/roadmap.md §2. "Delete
// study data" enumerates what it removes, and a research project is study
// data — leaving it behind would make that row quietly untrue.
describe("deleting study data", () => {
  beforeEach(() => {
    mocks.researchDeleteMany.mockReset();
    mocks.documentFindMany.mockReset();
    mocks.transaction.mockReset();
    mocks.revalidatePath.mockReset();
    mocks.requireUser.mockResolvedValue({ id: "user-1" });
    mocks.documentFindMany.mockResolvedValue([]);
    // $transaction resolves one result per operation, in order. The project
    // sweep is first, so its count is the one the toast reports.
    mocks.transaction.mockResolvedValue([
      { count: 2 },
      { count: 0 },
      { count: 0 },
      { count: 0 },
      { count: 0 },
      { count: 0 },
      { count: 0 },
    ]);
  });

  it("sweeps research projects, scoped to the caller", async () => {
    await deleteStudyDataAction(DELETE_DATA_PHRASE);

    expect(mocks.researchDeleteMany).toHaveBeenCalledWith({
      where: { userId: "user-1" },
    });
  });

  it("puts the project sweep inside the same transaction as the rest", async () => {
    await deleteStudyDataAction(DELETE_DATA_PHRASE);

    // Not a separate write before or after it: a partial delete that took the
    // documents and left the projects would be worse than either outcome.
    expect(mocks.transaction).toHaveBeenCalledTimes(1);
    expect(mocks.transaction.mock.calls[0][0]).toHaveLength(7);
  });

  it("reports how many projects went, so the toast can say so", async () => {
    mocks.documentFindMany.mockResolvedValue([{}, {}]);

    await expect(deleteStudyDataAction(DELETE_DATA_PHRASE)).resolves.toEqual({
      ok: true,
      deletedCount: 2,
      deletedProjectCount: 2,
      storageWarningCount: 0,
    });
  });

  it("refreshes the research surfaces afterward", async () => {
    await deleteStudyDataAction(DELETE_DATA_PHRASE);

    expect(mocks.revalidatePath).toHaveBeenCalledWith("/research");
  });

  it("deletes nothing at all when the confirmation is wrong", async () => {
    const result = await deleteStudyDataAction("close enough");

    expect(result).toEqual({
      message: "That confirmation did not match. Nothing was deleted.",
    });
    expect(mocks.researchDeleteMany).not.toHaveBeenCalled();
    expect(mocks.transaction).not.toHaveBeenCalled();
  });
});

// Obligation 2 in §2: account deletion is a verification rather than an edit,
// because it works by cascade. What is verifiable here is that it still runs
// one `prisma.user.delete` and does not need a per-model sweep — the cascade
// itself is the FK's job, asserted in
// test/account-deletion-cascade.test.ts against the schema and the migration
// that declare it.
describe("deleting the account with a research project present", () => {
  beforeEach(() => {
    mocks.userDelete.mockReset();
    mocks.researchDeleteMany.mockReset();
    mocks.documentFindMany.mockReset();
    mocks.adminDeleteUser.mockReset();
    mocks.signOut.mockReset();
    mocks.requireUser.mockResolvedValue({ id: "user-1" });
    mocks.getOptionalUser.mockResolvedValue({ id: "auth-1" });
    mocks.documentFindMany.mockResolvedValue([]);
    mocks.userDelete.mockResolvedValue({ id: "user-1" });
    mocks.adminDeleteUser.mockResolvedValue({ error: null });
  });

  it("still succeeds, deleting the user row and the login", async () => {
    await expect(deleteAccountAction(DELETE_ACCOUNT_PHRASE)).resolves.toEqual({
      ok: true,
      storageWarningCount: 0,
    });

    expect(mocks.userDelete).toHaveBeenCalledWith({ where: { id: "user-1" } });
    expect(mocks.adminDeleteUser).toHaveBeenCalledWith("auth-1");
  });

  it("leans on the cascade rather than sweeping projects by hand", async () => {
    await deleteAccountAction(DELETE_ACCOUNT_PHRASE);

    // If this ever starts failing, the fix is the FK, not a deleteMany here:
    // a hand-written sweep is what hides a missing cascade until the next
    // model is added without one.
    expect(mocks.researchDeleteMany).not.toHaveBeenCalled();
  });
});
