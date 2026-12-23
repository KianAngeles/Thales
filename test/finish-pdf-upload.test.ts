import type { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import type { PrismaClient } from "@prisma/client";
import { Client } from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createDatabase } from "./support/database";
import { makePdf } from "./support/pdf";

// Turning a PDF in storage into a Document, and what happens to its address
// afterwards, against the real schema in memory and with real PDFs. Only
// sign-in, the rate limit, storage and the page cache are doubles.

const mocks = vi.hoisted(() => ({
  databaseUrl: "",
  hasKey: true,
  checkRateLimit: vi.fn(),
  requireUser: vi.fn(),
  files: new Map<string, Uint8Array<ArrayBuffer>>(),
  download: vi.fn(),
  upload: vi.fn(),
  remove: vi.fn(),
}));

vi.mock("@/src/lib/config/env", () => ({
  isProduction: false,
  env: { get databaseUrl() { return mocks.databaseUrl; }, supabaseStorageBucket: "documents" },
}));
vi.mock("@/src/server/auth/session", () => ({
  requireOnboardedAppUser: mocks.requireUser,
  requireUser: async () => ({ id: "kim-auth" }),
}));
vi.mock("@/src/server/guards/rate-limit", () => ({
  rateLimits: { upload: { scope: "upload" } },
  checkRateLimit: mocks.checkRateLimit,
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect: (url: string) => { throw new Error(`redirect ${url}`); } }));
vi.mock("@/src/lib/supabase/admin", () => ({
  createSupabaseAdminClient: () => mocks.hasKey
    ? { storage: { from: (bucket: string) => ({
      download: (path: string) => mocks.download(bucket, path),
      upload: (path: string, body: Uint8Array, options: object) => mocks.upload(bucket, path, body, options),
      remove: (paths: string[]) => mocks.remove(bucket, paths),
    }) } }
    : null,
}));
// Nothing here may rely on what a student's own session is allowed to do in storage.
vi.mock("@/src/lib/supabase/server", () => ({
  createServerSupabaseClient: async () => { throw new Error("the student's session was used"); },
}));

const MB = 1024 * 1024;
const MINUTE = 60_000;
const PLACEHOLDER = "%PDF-1.4\n%%EOF\n";
const INTERRUPTED = { status: "error", message: "The upload was interrupted. Check your connection and try again." };
const FULL = { status: "error", message: "Your storage is full (100 MB). Delete a PDF you no longer need, then try again." };
const UNAVAILABLE = { status: "error", message: "Uploads aren't available right now. Please try again later." };
const invalid = (file: string) => ({ status: "invalid", fieldErrors: { file } });
const NOT_A_PDF = invalid("This file is not a valid PDF.");
const notPdf = () => new TextEncoder().encode("hello");

let db: PGlite;
let server: PGLiteSocketServer;
let prisma: PrismaClient;
let pool: { end(): Promise<void> } | undefined;
let logged: string[];
/** For each placeholder, whether its pass was already settled when it went in. */
let settledWhenPlaced: boolean[];
let uploads: typeof import("@/src/features/documents/server/uploads");
let passes: typeof import("@/src/features/documents/server/pending-uploads");
let actions: typeof import("@/src/features/documents/actions/documents");
let removeStoredDocumentFiles: typeof import("@/src/features/documents/server/remove-stored-files").removeStoredDocumentFiles;

beforeAll(async () => {
  db = await createDatabase();
  server = new PGLiteSocketServer({ db, port: 0, host: "127.0.0.1", maxConnections: 20 });
  await server.start();
  mocks.databaseUrl = `postgresql://postgres@${server.getServerConn()}/postgres?sslmode=disable`;
  ({ prisma } = await import("@/src/lib/db/client"));
  pool = (globalThis as { pgPool?: typeof pool }).pgPool;
  uploads = await import("@/src/features/documents/server/uploads");
  passes = await import("@/src/features/documents/server/pending-uploads");
  actions = await import("@/src/features/documents/actions/documents");
  ({ removeStoredDocumentFiles } = await import("@/src/features/documents/server/remove-stored-files"));
}, 60_000);

afterAll(async () => { await pool?.end(); await server?.stop(); await db?.close(); });

beforeEach(async () => {
  logged = [];
  settledWhenPlaced = [];
  for (const level of ["warn", "error"] as const) {
    vi.spyOn(console, level).mockImplementation((...parts) => { logged.push(JSON.stringify(parts)); });
  }
  mocks.hasKey = true;
  mocks.files.clear();
  mocks.requireUser.mockReset().mockResolvedValue({ id: "kim" });
  mocks.checkRateLimit.mockReset().mockResolvedValue({ ok: true });
  mocks.download.mockReset().mockImplementation(async (_bucket: string, path: string) => {
    const bytes = mocks.files.get(path);
    return bytes ? { data: new Blob([bytes]), error: null } : { data: null, error: new Error("Object not found") };
  });
  mocks.upload.mockReset().mockImplementation(async (_bucket: string, path: string, body: Uint8Array<ArrayBuffer>, options: { upsert: boolean }) => {
    if (mocks.files.has(path) && !options.upsert) return { data: null, error: new Error("The resource already exists") };
    if (options.upsert) {
      const row = await prisma.pendingUpload.findUnique({ where: { storagePath: path } });
      settledWhenPlaced.push(Boolean(row?.settledAt));
    }
    mocks.files.set(path, body);
    return { data: { path }, error: null };
  });
  mocks.remove.mockReset().mockImplementation(async (_bucket: string, paths: string[]) => {
    for (const path of paths) mocks.files.delete(path);
    return { data: [], error: null };
  });
  await db.exec('TRUNCATE "User" CASCADE');
  await prisma.user.createMany({ data: ["kim", "lee"].map((id) => ({ id, authUserId: `${id}-auth`, email: `${id}@example.test` })) });
});

afterEach(() => { vi.restoreAllMocks(); });

const ago = (ms: number) => new Date(Date.now() - ms);
const pathOf = (id: string) => `kim-auth/documents/${id}.pdf`;
/** The browser's PUT to its one-time address: refused with 409 while anything is at the path, as Supabase does. */
function put(id: string, bytes: Uint8Array<ArrayBuffer>) {
  if (mocks.files.has(pathOf(id))) return 409;
  mocks.files.set(pathOf(id), bytes);
  return 200;
}
/** A pass whose file has arrived. */
async function sent(id: string, bytes: Uint8Array<ArrayBuffer> | null = makePdf(), extra: object = {}) {
  if (bytes) put(id, bytes);
  await prisma.pendingUpload.create({
    data: { id, userId: "kim", storagePath: pathOf(id), fileName: "My_thesis draft.PDF", declaredSize: MB, ...extra },
  });
  return bytes;
}
const saved = (id: string, extra: object = {}) => prisma.document.create({
  data: { id, userId: "kim", title: id, content: "", storageBucket: "documents", storagePath: pathOf(id), fileSizeBytes: 1, ...extra },
});
const pass = (id: string) => prisma.pendingUpload.findUniqueOrThrow({ where: { id } });
const finish = (uploadId: string, extra: object = {}) => uploads.finishPdfUpload({ uploadId, ...extra });
const hashOf = async (bytes: Uint8Array) => (await import("@/src/lib/storage/documents")).computeFileHash(bytes);
const contentOf = (id: string) => new TextDecoder().decode(mocks.files.get(pathOf(id)));

/** Done with: the placeholder went in first, then the pass was settled, so the address is dead. */
async function expectClosed(id: string) {
  expect(contentOf(id)).toBe(PLACEHOLDER);
  expect(mocks.upload).toHaveBeenLastCalledWith("documents", pathOf(id), expect.anything(), { contentType: "application/pdf", upsert: true });
  expect(settledWhenPlaced.at(-1)).toBe(false);
  expect(await pass(id)).toMatchObject({ claimedAt: expect.any(Date), settledAt: expect.any(Date) });
  expect(mocks.remove).not.toHaveBeenCalled();
}
/** Left as it is, still counting, for the sweep. */
async function expectLeft(id: string, declaredSize = MB) {
  expect(await pass(id)).toMatchObject({ claimedAt: expect.any(Date), settledAt: null, declaredSize });
}
/** Run something in place of, before or after the next transaction. */
function nextTransaction(replace: (run: () => Promise<unknown>) => Promise<unknown>) {
  const original = prisma.$transaction.bind(prisma) as (...args: unknown[]) => Promise<unknown>;
  return vi.spyOn(prisma, "$transaction").mockImplementationOnce(((...args: unknown[]) => replace(() => original(...args))) as never);
}
const statements = (query: { mock: { calls: unknown[][] } }) =>
  query.mock.calls.map(([first]) => (typeof first === "string" ? first : (first as { text: string }).text));

describe("a finished upload", () => {
  it("becomes a document with the file's real size, name and path", async () => {
    const bytes = (await sent("p1", makePdf({ title: "Sleep in teenagers" })))!;
    await prisma.collection.create({ data: { id: "mine", name: "Mine", userId: "kim" } });

    const result = await finish("p1", { collectionId: "mine" });

    const document = await prisma.document.findFirstOrThrow();
    expect(result).toEqual({ status: "success", documentId: document.id, documentTitle: "My Thesis Draft", reused: false, embeddedTitle: "Sleep in teenagers" });
    expect(document).toMatchObject({
      userId: "kim", title: "My Thesis Draft", origin: "LIBRARY", sourceType: "PDF", collectionId: "mine", contentHash: await hashOf(bytes),
      storageBucket: "documents", storagePath: pathOf("p1"), originalFileName: "My_thesis draft.PDF",
      fileMimeType: "application/pdf", fileSizeBytes: bytes.length,
    });
    expect(document.extractedText).toContain("Sleep and screen time");
    expect(await pass("p1")).toMatchObject({ claimedAt: expect.any(Date), settledAt: expect.any(Date), declaredSize: bytes.length });
    expect(mocks.download).toHaveBeenCalledExactlyOnceWith("documents", pathOf("p1"));
    expect(mocks.files.get(pathOf("p1"))).toBe(bytes);
    expect(mocks.upload).not.toHaveBeenCalled();
    // Starting already used the limit for this file.
    expect(mocks.checkRateLimit).not.toHaveBeenCalled();
    expect(logged).toEqual([]);
  });

  it("takes the student's title and where it is for", async () => {
    await sent("p1");
    expect(await finish("p1", { title: "  Mine  ", origin: "CHAT_ATTACHMENT" })).toMatchObject({ documentTitle: "Mine" });
    expect(await prisma.document.findFirst()).toMatchObject({ title: "Mine", origin: "CHAT_ATTACHMENT" });
  });

  it("claims in one update, then checks the space, saves and settles in one short transaction", async () => {
    await sent("p1");
    const query = vi.spyOn(Client.prototype, "query");
    await finish("p1");
    const all = statements(query);
    const claim = all.find((text) => text.includes('"PendingUpload"'));
    expect(claim).toMatch(/^UPDATE "public"."PendingUpload" SET "claimedAt" .*"claimedAt" IS NULL/);

    const lock = all.findIndex((text) => /FOR UPDATE/.test(text));
    expect(all[lock - 1]).toMatch(/^BEGIN/i);
    const inside = all.slice(lock, all.findIndex((text, index) => index > lock && /^COMMIT/i.test(text)));
    expect(inside[0]).toMatch(/FROM "User" WHERE "id" = \$1 FOR UPDATE/);
    // Passes first: a file saved in between is then counted twice, never missed.
    expect(inside[1]).toMatch(/FROM .*"PendingUpload"/);
    expect(inside[2]).toMatch(/FROM .*"Document"/);
    // Settled first, and only while this finish still has the pass.
    expect(inside[3]).toMatch(/^UPDATE "public"."PendingUpload" SET .*"claimedAt" = .*"settledAt" IS NULL/);
    expect(inside[4]).toMatch(/^INSERT INTO "public"."Document"/);
    expect(inside.length).toBeLessThanOrEqual(6);
  });

  it("is not saved if its pass has gone in the meantime, and its address is closed", async () => {
    await sent("p1");
    nextTransaction(async (run) => { await prisma.pendingUpload.deleteMany(); return run(); });
    expect(await finish("p1")).toMatchObject({ status: "error" });
    expect(await prisma.document.count()).toBe(0);
    expect(contentOf("p1")).toBe(PLACEHOLDER);
  });
});

describe("an upload that can't be claimed", () => {
  it.each([
    ["another student's", { userId: "lee" }],
    ["one being finished", { claimedAt: new Date() }],
    ["one already finished", { claimedAt: new Date(), settledAt: new Date() }],
    ["one settled without a claim", { settledAt: new Date() }],
    ["one from 2 h 45 min ago", { createdAt: ago(165 * MINUTE) }],
  ])("refuses %s, and touches nothing", async (_what, extra) => {
    await sent("p1", makePdf(), extra);
    const before = await pass("p1");
    expect(await finish("p1")).toEqual(INTERRUPTED);
    expect(await pass("p1")).toEqual(before);
    expect(mocks.download).not.toHaveBeenCalled();
    expect(mocks.upload).not.toHaveBeenCalled();
    expect(mocks.remove).not.toHaveBeenCalled();
    expect(await prisma.document.count()).toBe(0);
  });

  it("refuses an unknown id, and asks for a file when there is none", async () => {
    expect(await finish("nobody's")).toEqual(INTERRUPTED);
    expect(await finish("")).toEqual(invalid("Choose a PDF file to upload."));
    expect(mocks.download).not.toHaveBeenCalled();
  });

  it("still finishes one from just under 2 h 45 min ago", async () => {
    await sent("p1", makePdf(), { createdAt: ago(164 * MINUTE) });
    expect(await finish("p1")).toMatchObject({ status: "success" });
  });

  it("lets one of two finishes at once save", async () => {
    const bytes = await sent("p1");
    const results = await Promise.all([finish("p1"), finish("p1")]);
    expect(results.filter((result) => result.status === "success")).toHaveLength(1);
    expect(results).toContainEqual(INTERRUPTED);
    expect(await prisma.document.count()).toBe(1);
    expect(mocks.files.get(pathOf("p1"))).toBe(bytes);
  });

  it("says uploads aren't available without a service role key, logs why, and leaves the pass free", async () => {
    await sent("p1");
    mocks.hasKey = false;
    expect(await finish("p1")).toEqual(UNAVAILABLE);
    expect((await pass("p1")).claimedAt).toBeNull();
    expect(logged.join()).toContain("no Supabase service role key");
  });
});

describe("a database error after the claim", () => {
  it.each([
    ["the collection is looked up", () => vi.spyOn(prisma.collection, "findFirst")],
    ["the Library is searched", () => vi.spyOn(prisma.document, "findUnique")],
  ])("leaves the pass for the sweep at the file's real size when it happens while %s", async (_when, query) => {
    const bytes = (await sent("p1", makePdf(), { declaredSize: 1 }))!;
    query().mockRejectedValueOnce(new Error("database is away") as never);
    expect(await finish("p1", { collectionId: "mine" })).toEqual(INTERRUPTED);
    await expectLeft("p1", bytes.length);
    expect(mocks.files.get(pathOf("p1"))).toBe(bytes);
    expect(logged.join()).toContain("database is away");
  });

  it("knows the real size even after the PDF was read", async () => {
    const bytes = (await sent("p1", makePdf(), { declaredSize: 1 }))!;
    // The save fails, and so does looking whether it went through.
    nextTransaction(async () => { throw new Error("connection lost"); }).mockRejectedValueOnce(new Error("still away"));
    expect(await finish("p1")).toEqual(INTERRUPTED);
    await expectLeft("p1", bytes.length);
  });

  it("keeps a pass settled when its address was already closed", async () => {
    const bytes = makePdf();
    await sent("p1", bytes);
    nextTransaction(async (run) => { await saved("winner", { contentHash: await hashOf(bytes) }); return run(); });
    vi.spyOn(prisma.document, "findUnique").mockResolvedValueOnce(null).mockRejectedValueOnce(new Error("database is away"));
    expect(await finish("p1")).toEqual(INTERRUPTED);
    await expectClosed("p1");
  });

  it("still lets a sign-in redirect through, and takes no pass", async () => {
    await sent("p1");
    mocks.requireUser.mockRejectedValue(new Error("NEXT_REDIRECT"));
    await expect(finish("p1")).rejects.toThrow("NEXT_REDIRECT");
    expect((await pass("p1")).claimedAt).toBeNull();
  });
});

describe("a file that is refused", () => {
  it.each([
    ["is missing", async () => ({ data: null, error: new Error("Object not found") })],
    ["can't be reached", async () => { throw new Error("storage is away"); }],
    ["breaks off", async () => ({ data: { size: 5, arrayBuffer: async () => { throw new Error("cut off"); } }, error: null })],
  ])("leaves the claimed pass for the sweep when the file %s", async (_how, download) => {
    await sent("p1");
    mocks.download.mockImplementation(download);
    expect(await finish("p1")).toEqual(INTERRUPTED);
    await expectLeft("p1");
    expect(mocks.upload).not.toHaveBeenCalled();
    expect(mocks.remove).not.toHaveBeenCalled();
    expect(logged).toHaveLength(1);
  });

  const tooBig = () => { const bytes = new Uint8Array(20 * MB + 1); bytes.set(makePdf()); return bytes; };
  it.each([
    ["over 20 MB, whatever was declared", tooBig, "Keep the PDF under 20 MB."],
    ["not a PDF", notPdf, "This file is not a valid PDF."],
    ["empty", () => new Uint8Array(0), "This file is not a valid PDF."],
    ["malformed", () => new TextEncoder().encode("%PDF-1.7\n%%EOF"), "This PDF is malformed or could not be read."],
    ["too complex", () => makePdf({ pages: 501 }), "This PDF is too complex to process safely. Try a shorter or simplified copy."],
  ])("closes the address of a file that is %s", async (_what, bytes, message) => {
    await sent("p1", bytes());
    expect(await finish("p1")).toEqual(invalid(message));
    await expectClosed("p1");
    expect(await prisma.document.count()).toBe(0);
  });

  it("refuses a title over 120 characters, and allows 120", async () => {
    await sent("p1");
    await sent("p2");
    expect(await finish("p1", { title: "a".repeat(121) })).toEqual({ status: "invalid", fieldErrors: { title: "Keep the title under 120 characters." } });
    await expectClosed("p1");
    expect(await finish("p2", { title: "a".repeat(120) })).toMatchObject({ status: "success" });
  });

  it("ignores another student's collection", async () => {
    await prisma.collection.create({ data: { id: "lees", name: "Lee's", userId: "lee" } });
    await sent("p1");
    expect(await finish("p1", { collectionId: "lees" })).toMatchObject({ status: "success" });
    expect(await prisma.document.findFirst()).toMatchObject({ collectionId: null });
  });

  it.each([
    ["returns an error", async () => ({ data: null, error: new Error("storage is away") })],
    ["throws", async () => { throw new Error("storage is away"); }],
  ])("keeps counting the real size when the placeholder %s", async (_how, upload) => {
    await sent("p1", notPdf(), { declaredSize: 1 });
    mocks.upload.mockImplementation(upload);
    expect(await finish("p1")).toEqual(NOT_A_PDF);
    await expectLeft("p1", notPdf().length);
    expect(await passes.usedStorageBytes("kim")).toEqual({ saved: 0, pending: notPdf().length });
    expect(mocks.files.has(pathOf("p1"))).toBe(true);
    expect(logged.join()).toContain("storage is away");
  });

  it("can't be followed by a second file at the same address", async () => {
    await sent("p1", notPdf());
    for (let round = 0; round < 3; round += 1) {
      expect(await finish("p1")).toEqual(round === 0 ? NOT_A_PDF : INTERRUPTED);
      expect(put("p1", makePdf())).toBe(409);
    }
    expect(contentOf("p1")).toBe(PLACEHOLDER);
  });

  it("has its placeholder cleared by the sweep after 3 hours", async () => {
    await sent("p1", notPdf());
    await finish("p1");
    expect(await passes.sweepPendingUploads()).toBe(0);
    expect(contentOf("p1")).toBe(PLACEHOLDER);

    await prisma.pendingUpload.update({ where: { id: "p1" }, data: { createdAt: ago(200 * MINUTE), claimedAt: ago(190 * MINUTE) } });
    expect(await passes.sweepPendingUploads()).toBe(1);
    expect(mocks.files.size).toBe(0);
    expect(await prisma.pendingUpload.count()).toBe(0);
  });
});

describe("the student's space", () => {
  it("allows exactly 100 MB with the real size, and not a byte more", async () => {
    const bytes = makePdf();
    // The declared size is not what counts, and nor is this upload's own pass.
    await sent("p1", bytes, { declaredSize: 20 * MB });
    await sent("other", null, { declaredSize: 5 * MB });
    await sent("settled", null, { settledAt: new Date(), declaredSize: 20 * MB });
    await saved("d1", { fileSizeBytes: 95 * MB - bytes.length + 1 });
    expect(await finish("p1")).toEqual(FULL);
    await expectClosed("p1");
    expect(await prisma.document.count()).toBe(1);

    await sent("p2", bytes, { declaredSize: 20 * MB });
    await prisma.document.update({ where: { id: "d1" }, data: { fileSizeBytes: 95 * MB - bytes.length } });
    expect(await finish("p2")).toMatchObject({ status: "success" });
  });

  it("never refuses a file that is already in the Library", async () => {
    const bytes = makePdf();
    await sent("p1", bytes);
    await sent("p2", bytes);
    await saved("d1", { fileSizeBytes: 100 * MB, contentHash: await hashOf(bytes) });
    expect(await finish("p1")).toMatchObject({ status: "success", documentId: "d1", reused: true });

    // Even when it only got there while this copy was being read.
    await prisma.document.update({ where: { id: "d1" }, data: { contentHash: null } });
    nextTransaction(async (run) => {
      await prisma.document.update({ where: { id: "d1" }, data: { contentHash: await hashOf(bytes) } });
      return run();
    });
    expect(await finish("p2")).toMatchObject({ status: "success", documentId: "d1", reused: true });
    await expectClosed("p2");
  });
});

describe("a file the student already has", () => {
  it("gives the existing document, moves it to the Library, and closes the new copy's address", async () => {
    const bytes = makePdf();
    await sent("p1", bytes);
    await saved("d1", { contentHash: await hashOf(bytes), origin: "RESEARCH_SOURCE" });
    put("d1", bytes);

    expect(await finish("p1")).toEqual({ status: "success", documentId: "d1", documentTitle: "d1", reused: true });
    await expectClosed("p1");
    expect(mocks.files.get(pathOf("d1"))).toBe(bytes);
    expect(await prisma.document.findMany()).toMatchObject([{ id: "d1", origin: "LIBRARY" }]);
  });

  it("does not give another student's document", async () => {
    const bytes = makePdf();
    await sent("p1", bytes);
    await saved("lees", { userId: "lee", contentHash: await hashOf(bytes) });
    expect(await finish("p1")).toMatchObject({ status: "success", reused: false });
  });

  it("gives the winner's document after losing the race, and closes only this address", async () => {
    const bytes = makePdf();
    await sent("p1", bytes);
    put("winner", bytes);
    nextTransaction(async (run) => { await saved("winner", { contentHash: await hashOf(bytes) }); return run(); });

    expect(await finish("p1")).toEqual({ status: "success", documentId: "winner", documentTitle: "winner", reused: true });
    await expectClosed("p1");
    expect(mocks.files.get(pathOf("winner"))).toBe(bytes);
    expect(await prisma.document.count()).toBe(1);
  });
});

describe("a save that fails for an unknown reason", () => {
  const NOT_SAVED = "The PDF upload succeeded, but the document record could not be created. The file was rolled back.";

  it("closes the address once it is sure that nothing was saved", async () => {
    await sent("p1");
    nextTransaction(async () => { throw new Error("connection lost"); });
    expect(await finish("p1")).toEqual({ status: "error", message: NOT_SAVED });
    await expectClosed("p1");
    expect(logged.join()).toContain("connection lost");
  });

  it("gives the document when the save went through after all", async () => {
    const bytes = await sent("p1", makePdf({ title: "Sleep in teenagers" }));
    nextTransaction(async (run) => { await run(); throw new Error("timed out"); });
    const result = await finish("p1");
    const document = await prisma.document.findFirstOrThrow();
    expect(result).toEqual({ status: "success", documentId: document.id, documentTitle: document.title, reused: false, embeddedTitle: "Sleep in teenagers" });
    expect(mocks.files.get(pathOf("p1"))).toBe(bytes);
    expect((await pass("p1")).settledAt).not.toBeNull();
  });

  it("leaves the file and the pass when it can't tell, at the real size", async () => {
    const bytes = (await sent("p1"))!;
    const size = bytes.length;
    nextTransaction(async () => { throw new Error("connection lost"); }).mockRejectedValueOnce(new Error("still away"));
    expect(await finish("p1")).toEqual(INTERRUPTED);
    expect(mocks.files.get(pathOf("p1"))).toBe(bytes);
    await expectLeft("p1", size);
    expect(logged.join()).toContain("still away");
  });

  it("waits for a save still under way before it looks", async () => {
    await sent("p1");
    nextTransaction(async () => { throw new Error("connection lost"); });
    const query = vi.spyOn(Client.prototype, "query");
    await finish("p1");
    const all = statements(query);
    const look = all.findIndex((text) => /FROM "public"."Document".*"storagePath" =/.test(text));
    expect(all[look - 1]).toMatch(/FOR UPDATE/);
  });
});

describe("deleting a document", () => {
  const remove = (...ids: string[]) => removeStoredDocumentFiles(ids.map((id) => ({ storageBucket: "documents", storagePath: pathOf(id) })));
  const deleteDocument = (documentId: string) => {
    const form = new FormData();
    form.set("documentId", documentId);
    return actions.deleteDocumentAction(form);
  };
  /** Upload and finish, so the document has a pass that is still in the table. */
  async function justSaved(id: string) {
    await sent(id);
    const result = await finish(id);
    if (result.status !== "success") throw new Error("not saved");
    return result.documentId;
  }

  it("closes its address while its pass is in the table", async () => {
    const documentId = await justSaved("p1");
    await expect(deleteDocument(documentId)).rejects.toThrow("redirect /library?notice=deleted");
    expect(await prisma.document.count()).toBe(0);
    await expectClosed("p1");
    expect(put("p1", makePdf())).toBe(409);
  });

  it("does so for several at once, and removes the files that have no pass", async () => {
    const ids = [await justSaved("p1"), await justSaved("p2")];
    await saved("old");
    put("old", makePdf());
    await sent("unrelated");

    expect(await actions.deleteDocumentsAction([...ids, "old"])).toEqual({ deletedCount: 3, storageWarningCount: 0 });

    expect([contentOf("p1"), contentOf("p2")]).toEqual([PLACEHOLDER, PLACEHOLDER]);
    expect(settledWhenPlaced).toEqual([false, false]);
    expect((await pass("p1")).settledAt).not.toBeNull();
    expect((await pass("p2")).settledAt).not.toBeNull();
    expect(mocks.remove).toHaveBeenCalledExactlyOnceWith("documents", [pathOf("old")]);
    expect(await pass("unrelated")).toMatchObject({ claimedAt: null, settledAt: null });
  });

  it("removes the file as before when there is no pass", async () => {
    await saved("old");
    put("old", makePdf());
    await expect(deleteDocument("old")).rejects.toThrow("redirect /library?notice=deleted");
    expect(mocks.files.size).toBe(0);
    expect(mocks.upload).not.toHaveBeenCalled();
  });

  it("warns when the file could not be removed", async () => {
    await saved("old");
    mocks.remove.mockResolvedValue({ data: null, error: new Error("storage is away") });
    await expect(deleteDocument("old")).rejects.toThrow("redirect /library?notice=deleted-storage-warning");
  });

  it.each([
    ["returns an error", async () => ({ data: null, error: new Error("storage is away") })],
    ["throws", async () => { throw new Error("storage is away"); }],
  ])("keeps the pass counting the file's real size when the placeholder %s", async (_how, upload) => {
    const documentId = await justSaved("p1");
    const size = mocks.files.get(pathOf("p1"))!.length;
    mocks.upload.mockImplementation(upload);
    expect(await actions.deleteDocumentsAction([documentId])).toEqual({ deletedCount: 1, storageWarningCount: 1 });
    await expectLeft("p1", size);
    expect(await passes.usedStorageBytes("kim")).toEqual({ saved: 0, pending: size });
    expect(mocks.remove).not.toHaveBeenCalled();
  });

  it("leaves the file and keeps the pass counting without a service role key", async () => {
    await justSaved("p1");
    mocks.hasKey = false;
    expect(await remove("p1")).toBe(1);
    expect((await pass("p1")).settledAt).toBeNull();
    expect(mocks.remove).not.toHaveBeenCalled();
  });

  it("looks for passes a second time when the first look fails", async () => {
    await justSaved("p1");
    put("old", makePdf());
    vi.spyOn(prisma.pendingUpload, "findMany").mockRejectedValueOnce(new Error("a blip"));
    expect(await remove("p1", "old")).toBe(0);
    await expect(pass("p1")).resolves.toMatchObject({ settledAt: expect.any(Date) });
    expect(contentOf("p1")).toBe(PLACEHOLDER);
    expect(mocks.files.has(pathOf("old"))).toBe(false);
  });

  it("still removes files that have no pass when the passes can't be reopened", async () => {
    const bytes = makePdf();
    await sent("p1", bytes);
    await finish("p1");
    put("old", makePdf());
    vi.spyOn(prisma.pendingUpload, "updateMany").mockRejectedValueOnce(new Error("database is away"));
    expect(await remove("p1", "old")).toBe(1);
    // Its file stays, so the address stays closed until the sweep.
    expect(mocks.files.get(pathOf("p1"))).toBe(bytes);
    expect(mocks.files.has(pathOf("old"))).toBe(false);
  });

  it("never throws, and leaves the files, when the passes can't be read", async () => {
    await justSaved("p1");
    vi.spyOn(prisma.pendingUpload, "findMany").mockRejectedValueOnce(new Error("a blip")).mockRejectedValueOnce(new Error("database is away"));
    expect(await remove("p1")).toBe(1);
    expect(mocks.remove).not.toHaveBeenCalled();
    expect(logged.join()).toContain("database is away");
  });
});

describe("a PDF the server already holds", () => {
  const store = (bytes: Uint8Array = makePdf(), extra: object = {}) =>
    uploads.storePdfBytes({ bytes, fileName: "scholarly-paper.pdf", title: "A paper", origin: "RESEARCH_SOURCE", ...extra });

  it("is stored without a pass", async () => {
    const bytes = makePdf();
    const result = await store(bytes);
    const document = await prisma.document.findFirstOrThrow();
    expect(result).toMatchObject({ status: "success", documentId: document.id, reused: false });
    expect(document).toMatchObject({ title: "A paper", origin: "RESEARCH_SOURCE", originalFileName: "scholarly-paper.pdf", fileMimeType: "application/pdf", fileSizeBytes: bytes.length });
    expect(document.storagePath).toMatch(/^kim-auth\/documents\/[0-9a-f-]{36}-scholarly-paper\.pdf$/);
    expect(mocks.upload).toHaveBeenCalledExactlyOnceWith("documents", document.storagePath, expect.anything(), { cacheControl: "3600", contentType: "application/pdf", upsert: false });
    expect(mocks.files.get(document.storagePath!)).toHaveLength(bytes.length);
    expect(await prisma.pendingUpload.count()).toBe(0);
  });

  it("is refused past the upload rate limit", async () => {
    mocks.checkRateLimit.mockResolvedValue({ ok: false });
    expect(await store()).toEqual({ status: "error", message: "Too many uploads at once. Wait a few minutes and try again." });
    expect(mocks.checkRateLimit).toHaveBeenCalledWith({ scope: "upload" }, "kim");
    expect(mocks.upload).not.toHaveBeenCalled();
  });

  it("is refused without a service role key", async () => {
    mocks.hasKey = false;
    expect(await store()).toEqual(UNAVAILABLE);
    expect(logged.join()).toContain("no Supabase service role key");
  });

  it("is refused before it is uploaded when space is full", async () => {
    const bytes = makePdf();
    await saved("d1", { fileSizeBytes: 90 * MB - bytes.length + 1 });
    await sent("p1", null, { declaredSize: 10 * MB });
    expect(await store(bytes)).toEqual(FULL);
    expect(mocks.upload).not.toHaveBeenCalled();

    await prisma.document.update({ where: { id: "d1" }, data: { fileSizeBytes: 90 * MB - bytes.length } });
    expect(await store(bytes)).toMatchObject({ status: "success" });
  });

  it("is removed again when the space ran out during the upload", async () => {
    nextTransaction(async (run) => { await saved("d1", { fileSizeBytes: 100 * MB }); return run(); });
    expect(await store()).toEqual(FULL);
    expect(mocks.files.size).toBe(0);
    expect(await prisma.document.count()).toBe(1);
  });

  it("is reused without an upload, even when space is full", async () => {
    const bytes = makePdf();
    await saved("d1", { fileSizeBytes: 100 * MB, contentHash: await hashOf(bytes) });
    expect(await store(bytes)).toMatchObject({ documentId: "d1", reused: true });
    expect(mocks.upload).not.toHaveBeenCalled();
    expect(mocks.remove).not.toHaveBeenCalled();
  });

  it.each([
    ["reports an error", async () => ({ data: null, error: new Error("storage is away") })],
    ["throws", async () => { throw new Error("storage is away"); }],
  ])("saves nothing when the upload %s, and removes the file in case it got there", async (_how, answer) => {
    mocks.upload.mockImplementation(async (_bucket: string, path: string, body: Uint8Array<ArrayBuffer>) => {
      mocks.files.set(path, body);
      return answer();
    });
    expect(await store()).toEqual({ status: "error", message: "The PDF upload failed: storage is away" });
    expect(await prisma.document.count()).toBe(0);
    expect(mocks.files.size).toBe(0);
    expect(logged.join()).not.toContain("untracked");
  });

  it("logs that a file may remain, without its path, when that can't be undone", async () => {
    mocks.upload.mockResolvedValue({ data: null, error: new Error("storage is away") });
    mocks.remove.mockResolvedValue({ data: null, error: new Error("still away") });
    expect(await store()).toMatchObject({ status: "error" });
    expect(logged.join()).toContain("an untracked file may remain");
    expect(logged.join()).not.toContain("kim-auth");
  });

  it("logs the same when it can't tell whether the document was saved", async () => {
    nextTransaction(async () => { throw new Error("connection lost"); }).mockRejectedValueOnce(new Error("still away"));
    expect(await store()).toEqual(INTERRUPTED);
    expect(mocks.files.size).toBe(1);
    expect(logged.join()).toContain("an untracked file may remain");
    expect(logged.join()).not.toContain("kim-auth");
  });
});
