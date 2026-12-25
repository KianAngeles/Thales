import { readFileSync } from "node:fs";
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
  passesTakeOver: vi.fn(),
  transaction: vi.fn(),
  userDeleteMany: vi.fn(),
  getOptionalUser: vi.fn(),
  adminDeleteUser: vi.fn(),
  signOut: vi.fn(),
  storageRemove: vi.fn(),
  logError: vi.fn(),
  logWarn: vi.fn(),
}));

vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidatePath }));
vi.mock("@/src/lib/config/env", () => ({ env: { supabaseStorageBucket: "documents" } }));
vi.mock("@/src/lib/db/client", () => {
  const prisma = {
    $queryRaw: async () => [],
    // Uploads that still have a pass: test/closed-uploads.test.ts.
    pendingUpload: { updateManyAndReturn: mocks.passesTakeOver, updateMany: async () => ({ count: 0 }) },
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
    user: { deleteMany: mocks.userDeleteMany },
    // Account deletion's invite: test/invite-only-sign-in.test.ts.
    $executeRaw: async () => 0,
    $transaction: (work: (tx: unknown) => unknown) => mocks.transaction(() => work(prisma)),
  };
  return { prisma };
});
vi.mock("@/src/server/auth/session", () => ({
  requireOnboardedAppUser: mocks.requireUser,
  requireAppUser: mocks.requireUser,
  getOptionalUser: mocks.getOptionalUser,
}));
vi.mock("@/src/lib/supabase/admin", () => ({
  createSupabaseAdminClient: () => ({
    auth: { admin: { deleteUser: mocks.adminDeleteUser } },
    storage: { from: () => ({ remove: mocks.storageRemove }) },
  }),
}));
vi.mock("@/src/lib/supabase/server", () => ({
  createServerSupabaseClient: async () => ({
    auth: { signOut: mocks.signOut },
  }),
}));
vi.mock("@/src/lib/logger", () => ({
  createLogger: () => ({
    info: vi.fn(),
    warn: mocks.logWarn,
    error: mocks.logError,
  }),
}));

import {
  clearChatHistoryAction,
  deleteAccountAction,
  deleteStudyDataAction,
} from "@/src/features/settings/actions/data-privacy";

beforeEach(() => {
  mocks.transaction.mockReset().mockImplementation((run: () => unknown) => run());
  mocks.passesTakeOver.mockReset().mockResolvedValue([]);
});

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
    mocks.revalidatePath.mockReset();
    mocks.requireUser.mockResolvedValue({ id: "user-1" });
    mocks.documentFindMany.mockResolvedValue([]);
    mocks.researchDeleteMany.mockResolvedValue({ count: 2 });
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
    mocks.researchDeleteMany.mockClear();
    mocks.transaction.mockImplementation(() => { throw new Error("never began"); });
    expect((await deleteStudyDataAction(DELETE_DATA_PHRASE)).message).toMatch(/Nothing was removed/);
    expect(mocks.researchDeleteMany).not.toHaveBeenCalled();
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
// one owner-scoped `prisma.user.deleteMany` and no per-model sweep — the cascade
// itself is the FK's job, asserted in
// test/account-deletion-cascade.test.ts against the schema and the migration
// that declare it.
describe("deleting the account with a research project present", () => {
  beforeEach(() => {
    mocks.userDeleteMany.mockReset();
    mocks.researchDeleteMany.mockReset();
    mocks.documentFindMany.mockReset();
    mocks.adminDeleteUser.mockReset();
    mocks.signOut.mockReset();
    mocks.storageRemove.mockReset();
    mocks.logError.mockReset();
    mocks.logWarn.mockReset();
    mocks.requireUser.mockResolvedValue({ id: "user-1", email: "sam@example.com" });
    mocks.getOptionalUser.mockResolvedValue({ id: "auth-1" });
    mocks.documentFindMany.mockResolvedValue([]);
    mocks.userDeleteMany.mockResolvedValue({ count: 1 });
    mocks.adminDeleteUser.mockResolvedValue({ error: null });
    mocks.storageRemove.mockResolvedValue({ error: null });
  });

  it("still succeeds, deleting the user row and the login", async () => {
    await expect(deleteAccountAction(DELETE_ACCOUNT_PHRASE)).resolves.toEqual({
      ok: true,
      storageWarningCount: 0,
    });

    expect(mocks.userDeleteMany).toHaveBeenCalledWith({
      where: { id: "user-1", authUserId: "auth-1" },
    });
    expect(mocks.adminDeleteUser).toHaveBeenCalledWith("auth-1");
  });

  it("leans on the cascade rather than sweeping projects by hand", async () => {
    await deleteAccountAction(DELETE_ACCOUNT_PHRASE);

    // If this ever starts failing, the fix is the FK, not a deleteMany here:
    // a hand-written sweep is what hides a missing cascade until the next
    // model is added without one.
    expect(mocks.researchDeleteMany).not.toHaveBeenCalled();
  });

  it("does not remove storage or auth when the database deletion fails", async () => {
    mocks.documentFindMany.mockResolvedValue([
      { storageBucket: "documents", storagePath: "auth-1/documents/a.pdf" },
    ]);
    mocks.userDeleteMany.mockRejectedValue(new Error("database unavailable"));

    await expect(deleteAccountAction(DELETE_ACCOUNT_PHRASE)).resolves.toEqual({
      message:
        "Could not delete your account. Nothing was removed — try again in a moment.",
    });
    expect(mocks.storageRemove).not.toHaveBeenCalled();
    expect(mocks.adminDeleteUser).not.toHaveBeenCalled();
  });

  it("does nothing when the storage manifest cannot be read", async () => {
    mocks.documentFindMany.mockRejectedValue(new Error("database unavailable"));

    const result = await deleteAccountAction(DELETE_ACCOUNT_PHRASE);

    expect(result.message).toMatch(/nothing was removed/i);
    expect(mocks.userDeleteMany).not.toHaveBeenCalled();
    expect(mocks.storageRemove).not.toHaveBeenCalled();
    expect(mocks.adminDeleteUser).not.toHaveBeenCalled();
  });

  it("removes the login before waiting for orphaned storage cleanup", async () => {
    mocks.documentFindMany.mockResolvedValue([
      { storageBucket: "documents", storagePath: "auth-1/documents/a.pdf" },
    ]);
    const order: string[] = [];
    mocks.userDeleteMany.mockImplementation(async () => {
      order.push("database");
      return { count: 1 };
    });
    mocks.storageRemove.mockImplementation(async () => {
      order.push("storage");
      return { error: null };
    });
    mocks.adminDeleteUser.mockImplementation(async () => {
      order.push("auth");
      return { error: null };
    });

    await deleteAccountAction(DELETE_ACCOUNT_PHRASE);

    expect(order).toEqual(["database", "auth", "storage"]);
  });

  it("reports storage API failures while completing account deletion", async () => {
    mocks.documentFindMany.mockResolvedValue([
      { storageBucket: "documents", storagePath: "auth-1/documents/a.pdf" },
    ]);
    mocks.storageRemove.mockResolvedValue({
      error: { message: "storage unavailable" },
    });

    await expect(deleteAccountAction(DELETE_ACCOUNT_PHRASE)).resolves.toEqual({
      ok: true,
      storageWarningCount: 1,
    });
    expect(mocks.adminDeleteUser).toHaveBeenCalledWith("auth-1");
  });

  it("turns thrown storage failures into truthful warnings", async () => {
    mocks.documentFindMany.mockResolvedValue([
      { storageBucket: "documents", storagePath: "auth-1/documents/a.pdf" },
    ]);
    mocks.storageRemove.mockRejectedValue(new Error("network failed"));

    await expect(deleteAccountAction(DELETE_ACCOUNT_PHRASE)).resolves.toEqual({
      ok: true,
      storageWarningCount: 1,
    });
    expect(mocks.adminDeleteUser).toHaveBeenCalledWith("auth-1");
  });

  it("reports an auth-admin failure as partial completion", async () => {
    mocks.adminDeleteUser.mockResolvedValue({
      error: { status: 503, message: "auth unavailable" },
    });

    const result = await deleteAccountAction(DELETE_ACCOUNT_PHRASE);

    expect(result.ok).not.toBe(true);
    expect(result.message).toMatch(/data was deleted/i);
    expect(result.message).toMatch(/sign-in.*could not be removed/i);
    // The address the terms give.
    const [address] = /\S+@\S+\w/.exec(readFileSync("docs/legal/terms.md", "utf8"))!;
    expect(result.message).toMatch(new RegExp(` Contact support at ${address} to finish closing the account\\.$`));
    expect(mocks.signOut).not.toHaveBeenCalled();
  });

  it("reports both orphaned storage and an auth-admin failure", async () => {
    mocks.documentFindMany.mockResolvedValue([
      { storageBucket: "documents", storagePath: "auth-1/documents/a.pdf" },
    ]);
    mocks.storageRemove.mockResolvedValue({
      error: { message: "storage unavailable" },
    });
    mocks.adminDeleteUser.mockResolvedValue({
      error: { status: 503, message: "auth unavailable" },
    });

    const result = await deleteAccountAction(DELETE_ACCOUNT_PHRASE);

    expect(result.storageWarningCount).toBe(1);
    expect(result.message).toMatch(/1 uploaded file/i);
    expect(result.message).toMatch(/sign-in.*could not be removed/i);
  });

  it("reports a thrown auth-admin failure as partial completion", async () => {
    mocks.adminDeleteUser.mockRejectedValue(new Error("network failed"));

    const result = await deleteAccountAction(DELETE_ACCOUNT_PHRASE);

    expect(result.ok).not.toBe(true);
    expect(result.message).toMatch(/account data was deleted/i);
    expect(mocks.signOut).not.toHaveBeenCalled();
  });

  it("treats already-deleted database and auth records as success", async () => {
    mocks.userDeleteMany.mockResolvedValue({ count: 0 });
    mocks.adminDeleteUser.mockResolvedValue({
      error: { status: 404, message: "User not found" },
    });

    await expect(deleteAccountAction(DELETE_ACCOUNT_PHRASE)).resolves.toEqual({
      ok: true,
      storageWarningCount: 0,
    });
  });

  it("does not turn completed deletion into failure when sign-out fails", async () => {
    mocks.signOut.mockRejectedValue(new Error("cookie write failed"));

    await expect(deleteAccountAction(DELETE_ACCOUNT_PHRASE)).resolves.toEqual({
      ok: true,
      storageWarningCount: 0,
    });
    expect(mocks.logWarn).toHaveBeenCalledOnce();
  });
});
