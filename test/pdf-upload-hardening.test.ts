import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  requireOnboardedAppUser: vi.fn(),
  requireUser: vi.fn(),
  resolveOwnedCollectionId: vi.fn(),
  checkRateLimit: vi.fn(),
  findUnique: vi.fn(),
  update: vi.fn(),
  extractPdfMarkdown: vi.fn(),
  createSupabase: vi.fn(),
  upload: vi.fn(),
}));

vi.mock("@/src/server/auth/session", () => ({
  requireOnboardedAppUser: mocks.requireOnboardedAppUser,
  requireUser: mocks.requireUser,
}));
vi.mock("@/src/features/documents/server/collections", () => ({
  resolveOwnedCollectionId: mocks.resolveOwnedCollectionId,
}));
vi.mock("@/src/server/guards/rate-limit", () => ({
  checkRateLimit: mocks.checkRateLimit,
  rateLimits: { upload: {} },
}));
vi.mock("@/src/lib/db/client", () => ({
  prisma: { document: { findUnique: mocks.findUnique, update: mocks.update } },
}));
vi.mock("@/src/lib/pdf/extraction", () => ({
  extractPdfMarkdown: mocks.extractPdfMarkdown,
}));
vi.mock("@/src/lib/supabase/server", () => ({
  createServerSupabaseClient: mocks.createSupabase,
}));
vi.mock("@/src/lib/config/env", () => ({
  env: { supabaseStorageBucket: "documents" },
}));
vi.mock("@/src/features/documents/actions/revalidate", () => ({
  revalidateDocumentRoutes: vi.fn(),
}));

import { createPdfDocumentFromUpload } from "@/src/features/documents/server/uploads";

function uploadForm(contents: string) {
  const formData = new FormData();
  formData.set(
    "file",
    new File([contents], "lecture.pdf", { type: "application/pdf" }),
  );
  return formData;
}

describe("PDF upload hardening", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requireOnboardedAppUser.mockResolvedValue({ id: "user-1" });
    mocks.requireUser.mockResolvedValue({ id: "auth-1" });
    mocks.resolveOwnedCollectionId.mockResolvedValue(null);
    mocks.checkRateLimit.mockResolvedValue({ ok: true });
    mocks.findUnique.mockResolvedValue(null);
    mocks.createSupabase.mockResolvedValue({
      storage: { from: () => ({ upload: mocks.upload }) },
    });
  });

  it("rejects a renamed non-PDF before hashing, parsing, or storage", async () => {
    await expect(
      createPdfDocumentFromUpload(uploadForm("hello")),
    ).resolves.toEqual({
      status: "invalid",
      fieldErrors: { file: "This file is not a valid PDF." },
    });
    expect(mocks.findUnique).not.toHaveBeenCalled();
    expect(mocks.extractPdfMarkdown).not.toHaveBeenCalled();
    expect(mocks.createSupabase).not.toHaveBeenCalled();
  });

  it("does not create a storage object when parsing or a budget fails", async () => {
    mocks.extractPdfMarkdown.mockResolvedValue({
      status: "FAILED",
      markdown: "",
      charCount: 0,
      pageCount: 501,
      failureReason: "page-limit",
    });

    await expect(
      createPdfDocumentFromUpload(
        uploadForm("%PDF-1.7\n%%EOF"),
      ),
    ).resolves.toEqual({
      status: "invalid",
      fieldErrors: {
        file: "This PDF is too complex to process safely. Try a shorter or simplified copy.",
      },
    });
    expect(mocks.createSupabase).not.toHaveBeenCalled();
    expect(mocks.upload).not.toHaveBeenCalled();
  });

  describe("re-uploading a PDF the user already has", () => {
    const parsed = { status: "READY", markdown: "text", charCount: 4, pageCount: 1, failureReason: null };

    it.each(["CHAT_ATTACHMENT", "RESEARCH_SOURCE"])(
      "moves a hidden %s copy into the Library when uploaded there",
      async (origin) => {
        mocks.extractPdfMarkdown.mockResolvedValue(parsed);
        mocks.findUnique.mockResolvedValue({ id: "doc-1", title: "Paper", origin, collectionId: null });
        await expect(createPdfDocumentFromUpload(uploadForm("%PDF-1.7\n%%EOF"))).resolves.toMatchObject({
          status: "success", documentId: "doc-1", reused: true,
        });
        expect(mocks.update).toHaveBeenCalledWith({ where: { id: "doc-1" }, data: { origin: "LIBRARY" } });
      },
    );

    it("leaves the origin alone for an upload that is not to the Library", async () => {
      mocks.extractPdfMarkdown.mockResolvedValue(parsed);
      mocks.findUnique.mockResolvedValue({ id: "doc-1", title: "Paper", origin: "RESEARCH_SOURCE", collectionId: "c1" });
      await createPdfDocumentFromUpload(uploadForm("%PDF-1.7\n%%EOF"), "CHAT_ATTACHMENT" as never);
      expect(mocks.update).not.toHaveBeenCalled();
    });
  });
});
