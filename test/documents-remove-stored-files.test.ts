import { beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ remove: vi.fn(), from: vi.fn(), client: vi.fn(), warn: vi.fn() }));
vi.mock("@/src/lib/supabase/server", () => ({ createServerSupabaseClient: mocks.client }));
vi.mock("@/src/lib/config/env", () => ({ env: { supabaseStorageBucket: "documents" } }));
// No upload passes here: finish-pdf-upload.test.ts covers files that have one.
vi.mock("@/src/lib/db/client", () => ({ prisma: { pendingUpload: { findMany: async () => [] } } }));
vi.mock("@/src/lib/supabase/admin", () => ({ createSupabaseAdminClient: () => null }));
vi.mock("@/src/lib/logger", () => ({ createLogger: () => ({ warn: mocks.warn, info: vi.fn(), error: vi.fn() }) }));

const { removeStoredDocumentFiles } = await import("@/src/features/documents/server/remove-stored-files");

beforeEach(() => {
  vi.resetAllMocks();
  mocks.from.mockReturnValue({ remove: mocks.remove });
  mocks.client.mockResolvedValue({ storage: { from: mocks.from } });
  mocks.remove.mockResolvedValue({ error: null });
});

it("removes each bucket's files in one call and skips rows without a stored file", async () => {
  await removeStoredDocumentFiles([
    { storageBucket: "documents", storagePath: "u/a.pdf" },
    { storageBucket: "documents", storagePath: "u/b.pdf" },
    { storageBucket: "other", storagePath: "u/c.pdf" },
    { storageBucket: null, storagePath: "u/d.pdf" },
  ]);
  expect(mocks.from.mock.calls).toEqual([["documents"], ["other"]]);
  expect(mocks.remove.mock.calls).toEqual([[["u/a.pdf", "u/b.pdf"]], [["u/c.pdf"]]]);
});

it("logs and counts a storage error or a thrown failure, and never throws", async () => {
  mocks.remove.mockResolvedValueOnce({ error: { message: "denied" } });
  await expect(removeStoredDocumentFiles([{ storageBucket: "documents", storagePath: "u/a.pdf" }])).resolves.toBe(1);
  expect(mocks.warn).toHaveBeenCalledWith("could not remove 1 stored file from documents: denied");
  mocks.client.mockRejectedValueOnce(new Error("no session"));
  await expect(removeStoredDocumentFiles([{ storageBucket: "documents", storagePath: "u/a.pdf" }])).resolves.toBe(1);
  expect(mocks.warn).toHaveBeenLastCalledWith("could not remove 1 stored file: no session");
});

it("does nothing for an empty list", async () => {
  expect(await removeStoredDocumentFiles([])).toBe(0);
  expect(mocks.client).not.toHaveBeenCalled();
});
