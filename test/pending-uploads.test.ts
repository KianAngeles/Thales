import type { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import type { PrismaClient } from "@prisma/client";
import { Client } from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { MAX_STUDENT_STORAGE_BYTES, STORAGE_FULL_MESSAGE } from "@/src/features/documents/domain/storage-space";
import { createDatabase } from "./support/database";

// The pass a browser gets before it sends a PDF to storage, against the real
// schema in memory. Only sign-in, the rate limit and storage are doubles.

const mocks = vi.hoisted(() => ({
  databaseUrl: "",
  hasKey: true,
  checkRateLimit: vi.fn(),
  sign: vi.fn(),
  remove: vi.fn(),
  inRequest: true,
  later: [] as (() => Promise<unknown>)[],
}));

vi.mock("next/server", () => ({
  after: (work: () => Promise<unknown>) => {
    if (!mocks.inRequest) throw new Error("`after` was called outside a request scope.");
    mocks.later.push(work);
  },
}));

vi.mock("@/src/lib/config/env", () => ({
  isProduction: false,
  env: { get databaseUrl() { return mocks.databaseUrl; }, supabaseStorageBucket: "documents" },
}));
vi.mock("@/src/server/auth/session", () => ({
  requireOnboardedAppUser: async () => ({ id: "kim" }),
  requireUser: async () => ({ id: "kim-auth" }),
}));
vi.mock("@/src/server/guards/rate-limit", () => ({
  rateLimits: { upload: { scope: "upload" } },
  checkRateLimit: mocks.checkRateLimit,
}));
vi.mock("@/src/lib/supabase/admin", () => ({
  createSupabaseAdminClient: () => mocks.hasKey
    ? { storage: { from: (bucket: string) => ({
      createSignedUploadUrl: (path: string) => mocks.sign(bucket, path),
      upload: async () => ({ data: {}, error: null }),
      remove: (paths: string[]) => mocks.remove(bucket, paths),
    }) } }
    : null,
}));

const MB = 1024 * 1024;
const HOUR = 60 * 60_000;
const UNAVAILABLE = "Uploads aren't available right now. Please try again later.";
const TOO_MANY = "You have too many uploads in progress. Wait for one to finish, then try again.";

let db: PGlite;
let server: PGLiteSocketServer;
let prisma: PrismaClient;
let pool: { end(): Promise<void> } | undefined;
let logged: string[];
// Loaded once the database is up: the client reads its address on import.
let startPdfUploadAction: typeof import("@/src/features/documents/actions/pdf-upload").startPdfUploadAction;
let uploads: typeof import("@/src/features/documents/server/pending-uploads");

beforeAll(async () => {
  db = await createDatabase();
  server = new PGLiteSocketServer({ db, port: 0, host: "127.0.0.1", maxConnections: 20 });
  await server.start();
  mocks.databaseUrl = `postgresql://postgres@${server.getServerConn()}/postgres?sslmode=disable`;
  ({ prisma } = await import("@/src/lib/db/client"));
  pool = (globalThis as { pgPool?: typeof pool }).pgPool;
  ({ startPdfUploadAction } = await import("@/src/features/documents/actions/pdf-upload"));
  uploads = await import("@/src/features/documents/server/pending-uploads");
}, 60_000);

afterAll(async () => { await pool?.end(); await server?.stop(); await db?.close(); });

beforeEach(async () => {
  logged = [];
  for (const level of ["warn", "error"] as const) {
    vi.spyOn(console, level).mockImplementation((...parts) => { logged.push(JSON.stringify(parts)); });
  }
  Object.assign(mocks, { hasKey: true, inRequest: true, later: [] });
  mocks.checkRateLimit.mockReset().mockResolvedValue({ ok: true });
  mocks.sign.mockReset().mockImplementation(async (_bucket: string, path: string) => ({
    data: { signedUrl: `http://files.test/${path}?token=SECRET`, token: "SECRET", path }, error: null,
  }));
  mocks.remove.mockReset().mockResolvedValue({ data: [], error: null });
  await db.exec('TRUNCATE "User" CASCADE');
  await prisma.user.createMany({ data: ["kim", "lee"].map((id) => ({ id, authUserId: `${id}-auth`, email: `${id}@example.test` })) });
});

afterEach(() => { vi.useRealTimers(); });

const ago = (ms: number) => new Date(Date.now() - ms);
const pass = (id: string, extra: object = {}) => prisma.pendingUpload.create({
  data: { id, userId: "kim", storagePath: `kim-auth/documents/${id}.pdf`, fileName: `${id}.pdf`, declaredSize: MB, ...extra },
});
const saved = (id: string, fileSizeBytes: number, extra: object = {}) => prisma.document.create({
  data: { id, userId: "kim", title: id, content: "", storageBucket: "documents", storagePath: `kim-auth/documents/${id}.pdf`, fileSizeBytes, ...extra },
});
const passes = async () => (await prisma.pendingUpload.findMany({ orderBy: { id: "asc" } })).map((row) => row.id);
const start = (name: unknown = "Thesis.pdf", size: unknown = MB) => startPdfUploadAction({ name, size } as never);

// First, so that no other test's upload has already asked for a sweep.
describe("the sweep that rides along with uploads", () => {
  it("is left for the next upload where there is no request, and the upload still starts", async () => {
    mocks.inRequest = false;
    await pass("old", { createdAt: ago(4 * HOUR) });
    expect(await start()).toHaveProperty("url");
    expect(await passes()).toContain("old");
  });

  it("runs after the answer, at most once every 10 minutes", async () => {
    await pass("old1", { createdAt: ago(4 * HOUR) });
    expect(await start()).toHaveProperty("url");
    expect(mocks.later).toHaveLength(1);
    expect(mocks.remove).not.toHaveBeenCalled();
    await mocks.later[0]();
    expect(await passes()).not.toContain("old1");

    await start();
    expect(mocks.later).toHaveLength(1);

    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 10 * 60_000 });
    await start();
    expect(mocks.later).toHaveLength(2);
  });
});

describe("starting an upload", () => {
  it("writes one row for this student and returns its id and address", async () => {
    const result = await start("My Thesis.PDF", 20 * MB);

    const rows = await prisma.pendingUpload.findMany();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ userId: "kim", fileName: "My Thesis.PDF", declaredSize: 20 * MB, claimedAt: null, settledAt: null });
    expect(rows[0].storagePath).toMatch(/^kim-auth\/documents\/[0-9a-f-]{36}\.pdf$/);
    expect(result).toEqual({ uploadId: rows[0].id, url: `http://files.test/${rows[0].storagePath}?token=SECRET` });
    expect(mocks.sign).toHaveBeenCalledExactlyOnceWith("documents", rows[0].storagePath);
    expect(mocks.checkRateLimit).toHaveBeenCalledWith({ scope: "upload" }, "kim");
    expect(logged).toEqual([]);
  });

  it.each(["Ana Reyes thesis.pdf", "../lee-auth/x.pdf", "論文.PDF", ".pdf"])("keeps the name %s out of the path, and in the database", async (name) => {
    await start(name);
    const [row] = await prisma.pendingUpload.findMany();
    expect(row.storagePath).toMatch(/^kim-auth\/documents\/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}\.pdf$/);
    expect(row.fileName).toBe(name);
  });

  it("ignores a path, bucket or owner sent along with the name", async () => {
    await startPdfUploadAction({ name: "a.pdf", size: 1, userId: "lee", storagePath: "lee-auth/x.pdf", bucket: "other" } as never);
    const [row] = await prisma.pendingUpload.findMany();
    expect(row.userId).toBe("kim");
    expect(row.storagePath).toMatch(/^kim-auth\//);
    expect(mocks.sign.mock.calls[0][0]).toBe("documents");
  });

  it.each([
    ["a Word file", "thesis.docx", MB, "Only PDF files can be uploaded."],
    ["a name that is not text", ["a.pdf"], MB, "Only PDF files can be uploaded."],
    ["a name with a NUL", "a\u0000.pdf", MB, "Only PDF files can be uploaded."],
    ["a name with a line break", "a\n.pdf", MB, "Only PDF files can be uploaded."],
    ["a name with a C1 control", "a\u0085.pdf", MB, "Only PDF files can be uploaded."],
    ["an empty file", "a.pdf", 0, "Choose a PDF file to upload."],
    ["a negative size", "a.pdf", -1, "Choose a PDF file to upload."],
    ["a size that is not whole", "a.pdf", 1.5, "Choose a PDF file to upload."],
    ["a size that is not a number", "a.pdf", "1024", "Choose a PDF file to upload."],
    ["a file over 20 MB", "a.pdf", 20 * MB + 1, "Keep the PDF under 20 MB."],
    ["a name over 255 characters", `${"a".repeat(252)}.pdf`, MB, "Keep the file name to 255 characters or fewer."],
  ])("refuses %s", async (_what, name, size, message) => {
    expect(await start(name, size)).toEqual({ message });
    expect(await passes()).toEqual([]);
    expect(mocks.sign).not.toHaveBeenCalled();
  });

  it("allows a name of exactly 255 characters", async () => {
    expect(await start(`${"a".repeat(251)}.pdf`)).toHaveProperty("uploadId");
  });

  it.each([undefined, null, "a.pdf", 5])("refuses the input %j without throwing", async (input) => {
    expect(await startPdfUploadAction(input as never)).toEqual({ message: "Only PDF files can be uploaded." });
    expect(await passes()).toEqual([]);
  });

  it("refuses past the upload rate limit", async () => {
    mocks.checkRateLimit.mockResolvedValue({ ok: false });
    expect(await start()).toEqual({ message: "Too many uploads at once. Wait a few minutes and try again." });
    expect(await passes()).toEqual([]);
  });

  it("refuses an 11th upload in progress", async () => {
    for (let index = 0; index < 9; index += 1) await pass(`p${index}`);
    await pass("lees", { userId: "lee" });
    expect(await start()).toHaveProperty("uploadId");
    expect(await start()).toEqual({ message: TOO_MANY });
    expect(await passes()).toHaveLength(11);
  });

  it("does not count settled or expired passes as in progress", async () => {
    for (let index = 0; index < 5; index += 1) {
      await pass(`settled${index}`, { claimedAt: new Date(), settledAt: new Date(), declaredSize: 20 * MB });
      await pass(`expired${index}`, { createdAt: ago(3 * HOUR + 1_000), declaredSize: 20 * MB });
    }
    expect(await start()).toHaveProperty("uploadId");
  });

  it("allows exactly 100 MB in all, and not a byte more", async () => {
    await saved("d1", 60 * MB);
    await pass("p1", { declaredSize: 20 * MB });
    expect(await start("a.pdf", 20 * MB)).toHaveProperty("uploadId");
    expect(await start("b.pdf", 1)).toEqual({ message: "Your storage is full (100 MB). Delete a PDF you no longer need, then try again." });
    expect(await passes()).toHaveLength(2);
  });

  it("only refuses new uploads to a student already over 100 MB", async () => {
    await saved("d1", 80 * MB);
    await saved("d2", 80 * MB);
    expect(await start("a.pdf", 1)).toEqual({ message: STORAGE_FULL_MESSAGE });
    expect(await prisma.document.count()).toBe(2);
    expect(mocks.remove).not.toHaveBeenCalled();
  });

  it("gives the last of the space to one of two requests at once", async () => {
    await saved("d1", 90 * MB);
    const results = await Promise.all([start("a.pdf", 10 * MB), start("b.pdf", 10 * MB)]);
    expect(results.filter((result) => "uploadId" in result)).toHaveLength(1);
    expect(results).toContainEqual({ message: STORAGE_FULL_MESSAGE });
    expect(await passes()).toHaveLength(1);
  });

  // The in-memory database runs one transaction at a time, so the test above
  // can't tell that the lock is there. This one reads the statements.
  it("locks the student's row before it reads the space", async () => {
    const query = vi.spyOn(Client.prototype, "query");
    await start();
    const sent = query.mock.calls.map(([first]) => {
      const statement = first as unknown as string | { text: string };
      return typeof statement === "string" ? statement : statement.text;
    });
    const begin = sent.findIndex((text) => /^BEGIN/i.test(text));
    const commit = sent.findIndex((text) => /^COMMIT/i.test(text));
    const inside = sent.slice(begin + 1, commit);
    expect(inside[0]).toMatch(/FROM "User" WHERE "id" = \$1 FOR UPDATE/);
    expect(inside.at(-1)).toMatch(/^INSERT INTO "public"."PendingUpload"/);
    // Passes first: a file saved in between is then counted twice, never missed.
    expect(inside[1]).toMatch(/FROM .*"PendingUpload"/);
    expect(inside[2]).toMatch(/FROM .*"Document"/);
    expect(inside.length).toBeLessThanOrEqual(4);
  });

  it("says uploads aren't available without a service role key, and logs why", async () => {
    mocks.hasKey = false;
    expect(await start()).toEqual({ message: UNAVAILABLE });
    expect(await passes()).toEqual([]);
    expect(logged.join()).toContain("no Supabase service role key");
  });

  it.each([
    ["returns an error", async () => ({ data: null, error: new Error("bucket is away") })],
    ["throws", async () => { throw new Error("bucket is away"); }],
  ])("removes the row when storage %s", async (_how, sign) => {
    mocks.sign.mockImplementation(sign);
    expect(await start()).toEqual({ message: UNAVAILABLE });
    expect(await passes()).toEqual([]);
    expect(logged.join()).toContain("bucket is away");
  });
});

describe("the space a student uses", () => {
  it("adds up their stored PDFs and their uploads in progress", async () => {
    expect(await uploads.usedStorageBytes("kim")).toEqual({ saved: 0, pending: 0 });

    await saved("d1", 3 * MB);
    await saved("d2", 4 * MB);
    await saved("text only", 50 * MB, { storagePath: null });
    await saved("lees", 9 * MB, { userId: "lee" });
    await pass("p1", { declaredSize: 5 });
    await pass("p2", { declaredSize: 6, claimedAt: new Date() });
    await pass("finishing", { declaredSize: 7, createdAt: ago(3 * HOUR + 1_000), claimedAt: ago(2_000) });
    await pass("settled", { settledAt: new Date() });
    await pass("expired", { createdAt: ago(4 * HOUR) });
    await pass("lees", { userId: "lee" });

    expect(await uploads.usedStorageBytes("kim")).toEqual({ saved: 7 * MB, pending: 18 });
    expect(MAX_STUDENT_STORAGE_BYTES).toBe(100 * MB);
  });
});

describe("the sweep", () => {
  it("removes passes older than 3 hours with their files, and keeps newer ones", async () => {
    expect(uploads.PENDING_UPLOAD_LIFETIME_MS).toBe(3 * HOUR);
    await pass("left", { createdAt: ago(3 * HOUR + 60_000) });
    await pass("settled", { createdAt: ago(4 * HOUR), claimedAt: ago(4 * HOUR - 1), settledAt: ago(4 * HOUR - 2) });
    await pass("new", { createdAt: ago(3 * HOUR - 60_000) });
    await pass("finishing", { createdAt: ago(4 * HOUR), claimedAt: ago(HOUR) });

    expect(await uploads.sweepPendingUploads()).toBe(2);
    expect(await passes()).toEqual(["finishing", "new"]);
    expect(mocks.remove).toHaveBeenCalledExactlyOnceWith("documents", ["kim-auth/documents/settled.pdf", "kim-auth/documents/left.pdf"]);
  });

  it("keeps the file of a saved document, and removes only its pass", async () => {
    await pass("kept", { createdAt: ago(4 * HOUR) });
    await saved("kept", MB);
    expect(await uploads.sweepPendingUploads()).toBe(1);
    expect(await passes()).toEqual([]);
    expect(mocks.remove).not.toHaveBeenCalled();
  });

  it.each([
    ["returns an error", async () => ({ data: null, error: new Error("storage is away") })],
    ["throws", async () => { throw new Error("storage is away"); }],
  ])("keeps the row when storage %s, so the next sweep tries again", async (_how, remove) => {
    await pass("left", { createdAt: ago(5 * HOUR) });
    await pass("kept", { createdAt: ago(4 * HOUR) });
    await saved("kept", MB);
    mocks.remove.mockImplementationOnce(remove);

    expect(await uploads.sweepPendingUploads()).toBe(1);
    expect(await passes()).toEqual(["left"]);
    expect(logged.join()).toContain("storage is away");

    expect(await uploads.sweepPendingUploads()).toBe(1);
    expect(await passes()).toEqual([]);
  });

  it("keeps a pass that a close or a deletion took meanwhile, so its new placeholder stays on record", async () => {
    await pass("taken", { createdAt: ago(4 * HOUR) });
    await pass("left", { createdAt: ago(4 * HOUR) });
    mocks.remove.mockImplementationOnce(async () => {
      await uploads.closeUploads("kim", ["taken"]);
      return { data: [], error: null };
    });
    expect(await uploads.sweepPendingUploads()).toBe(1);
    expect(await passes()).toEqual(["taken"]);
  });

  it("takes another age", async () => {
    await pass("recent", { createdAt: ago(2_000) });
    expect(await uploads.sweepPendingUploads(1_000)).toBe(1);
  });

  it("does nothing without a service role key", async () => {
    mocks.hasKey = false;
    await pass("left", { createdAt: ago(4 * HOUR) });
    expect(await uploads.sweepPendingUploads()).toBe(0);
    expect(await passes()).toEqual(["left"]);
  });
});
