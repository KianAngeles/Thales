import { readdirSync, readFileSync } from "node:fs";
import type { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import type { PrismaClient } from "@prisma/client";
import { NextRequest, NextResponse } from "next/server";
import { Client } from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { DELETE_ACCOUNT_PHRASE, DELETE_DATA_PHRASE } from "@/src/features/settings/domain/data-privacy";
import { createDatabase } from "./support/database";
import { makePdf } from "./support/pdf";

// Uploads that end without a document: closed by the browser, refused before they
// are finished, or left behind by a deletion. Runs against the real schema in
// memory. Storage is a double that, like Supabase, refuses a second file while
// one is there.

const mocks = vi.hoisted(() => ({
  databaseUrl: "",
  hasKey: true,
  user: "kim",
  signedIn: true,
  files: new Map<string, Uint8Array<ArrayBuffer>>(),
  upload: vi.fn(),
  download: vi.fn(),
  remove: vi.fn(),
  sign: vi.fn(),
  deleteUser: vi.fn(),
  later: [] as Promise<unknown>[],
}));

vi.mock("@/src/lib/config/env", () => ({
  isProduction: false,
  env: { get databaseUrl() { return mocks.databaseUrl; }, supabaseStorageBucket: "documents" },
}));
vi.mock("@/src/server/auth/session", () => ({
  requireOnboardedAppUser: async () => ({ id: mocks.user }),
  requireAppUser: async () => ({ id: mocks.user, email: `${mocks.user}@example.test` }),
  requireUser: async () => ({ id: `${mocks.user}-auth` }),
  getOptionalUser: async () => ({ id: `${mocks.user}-auth` }),
}));
vi.mock("@/src/server/guards/require-api-user", () => ({
  requireApiUser: async () => mocks.signedIn
    ? { ok: true, appUser: { id: mocks.user }, finalizeResponse: (response: Response) => response }
    : { ok: false, response: NextResponse.json({ message: "Not authenticated." }, { status: 401 }) },
}));
vi.mock("@/src/server/guards/rate-limit", () => ({
  rateLimits: { upload: { scope: "upload" } },
  checkRateLimit: async () => ({ ok: true }),
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", async (original) => ({ ...await original<typeof import("next/navigation")>(), redirect: (url: string) => { throw new Error(`redirect ${url}`); } }));
vi.mock("next/server", async (original) => ({
  ...await original<typeof import("next/server")>(),
  after: (work: () => Promise<unknown>) => { mocks.later.push(work()); },
}));
vi.mock("@/src/lib/supabase/admin", () => ({
  createSupabaseAdminClient: () => mocks.hasKey
    ? {
      auth: { admin: { deleteUser: mocks.deleteUser } },
      storage: { from: () => ({
        createSignedUploadUrl: mocks.sign, upload: mocks.upload, download: mocks.download, remove: mocks.remove,
      }) },
    }
    : null,
}));
// Any use of the student's own session in storage fails the test.
vi.mock("@/src/lib/supabase/server", () => ({
  createServerSupabaseClient: async () => ({
    auth: { signOut: async () => ({ error: null }) },
    get storage() { throw new Error("the student's session was used in storage"); },
  }),
}));

const MB = 1024 * 1024;
const HOUR = 60 * 60_000;
const PLACEHOLDER = "%PDF-1.4\n%%EOF\n";
const INTERRUPTED = { status: "error", message: "The upload was interrupted. Check your connection and try again." };

let db: PGlite;
let server: PGLiteSocketServer;
let prisma: PrismaClient;
let pool: { end(): Promise<void> } | undefined;
let logged: string[];
/** For each placeholder, whether its pass was already settled when it went in. */
let settledWhenPlaced: boolean[];
let passes: typeof import("@/src/features/documents/server/pending-uploads");
let uploads: typeof import("@/src/features/documents/server/uploads");

beforeAll(async () => {
  db = await createDatabase();
  server = new PGLiteSocketServer({ db, port: 0, host: "127.0.0.1", maxConnections: 20 });
  await server.start();
  mocks.databaseUrl = `postgresql://postgres@${server.getServerConn()}/postgres?sslmode=disable`;
  ({ prisma } = await import("@/src/lib/db/client"));
  pool = (globalThis as { pgPool?: typeof pool }).pgPool;
  passes = await import("@/src/features/documents/server/pending-uploads");
  uploads = await import("@/src/features/documents/server/uploads");
}, 60_000);

afterAll(async () => { await pool?.end(); await server?.stop(); await db?.close(); });

beforeEach(async () => {
  logged = [];
  settledWhenPlaced = [];
  for (const level of ["warn", "error"] as const) {
    vi.spyOn(console, level).mockImplementation((...parts) => { logged.push(JSON.stringify(parts)); });
  }
  Object.assign(mocks, { hasKey: true, user: "kim", signedIn: true, later: [] });
  mocks.files.clear();
  mocks.sign.mockReset().mockImplementation(async (path: string) => ({ data: { signedUrl: `http://files.test/${path}?token=SECRET` }, error: null }));
  mocks.download.mockReset().mockImplementation(async (path: string) => {
    const bytes = mocks.files.get(path);
    return bytes ? { data: new Blob([bytes]), error: null } : { data: null, error: new Error("Object not found") };
  });
  mocks.upload.mockReset().mockImplementation(async (path: string, body: Uint8Array<ArrayBuffer>, options: { upsert: boolean }) => {
    if (mocks.files.has(path) && !options.upsert) return { data: null, error: new Error("The resource already exists") };
    settledWhenPlaced.push(Boolean((await prisma.pendingUpload.findUnique({ where: { storagePath: path } }))?.settledAt));
    mocks.files.set(path, body);
    return { data: { path }, error: null };
  });
  mocks.remove.mockReset().mockImplementation(async (paths: string[]) => {
    for (const path of paths) mocks.files.delete(path);
    return { data: [], error: null };
  });
  mocks.deleteUser.mockReset().mockResolvedValue({ error: null });
  await db.exec('TRUNCATE "User", "PendingUpload" CASCADE');
  await prisma.user.createMany({ data: ["kim", "lee"].map((id) => ({ id, authUserId: `${id}-auth`, email: `${id}@example.test` })) });
});

afterEach(() => { vi.restoreAllMocks(); });

const ago = (ms: number) => new Date(Date.now() - ms);
const pathOf = (id: string) => `kim-auth/documents/${id}.pdf`;
/** The browser's PUT to its one-time address: 409 while anything is at the path. */
function put(id: string, bytes: Uint8Array<ArrayBuffer> = makePdf()) {
  if (mocks.files.has(pathOf(id))) return 409;
  mocks.files.set(pathOf(id), bytes);
  return 200;
}
/** A pass whose file has arrived. */
async function sent(id: string, extra: object = {}) {
  put(id);
  await prisma.pendingUpload.create({
    data: { id, userId: "kim", storagePath: pathOf(id), fileName: "My thesis.pdf", declaredSize: MB, ...extra },
  });
}
const pass = (id: string) => prisma.pendingUpload.findUniqueOrThrow({ where: { id } });
const contentOf = (id: string) => new TextDecoder().decode(mocks.files.get(pathOf(id)));
const finish = (uploadId: string) => uploads.finishPdfUpload({ uploadId });
const close = (...ids: string[]) => passes.closeUploads("kim", ids);
const storageFails = [
  ["returns an error", async () => ({ data: null, error: new Error("storage is away") })],
  ["throws", async () => { throw new Error("storage is away"); }],
] as const;

/** The address is dead, and the pass no longer counts. */
async function expectClosed(id: string) {
  expect(contentOf(id)).toBe(PLACEHOLDER);
  expect(put(id)).toBe(409);
  expect(await pass(id)).toMatchObject({ claimedAt: expect.any(Date), settledAt: expect.any(Date) });
}
/** Run something in place of, before or after the next transaction. */
function nextTransaction(replace: (run: () => Promise<unknown>) => Promise<unknown>) {
  const original = prisma.$transaction.bind(prisma) as (...args: unknown[]) => Promise<unknown>;
  return vi.spyOn(prisma, "$transaction").mockImplementationOnce(((...args: unknown[]) => replace(() => original(...args))) as never);
}

describe("closing an upload", () => {
  it("puts the placeholder in place first, then settles the record", async () => {
    await sent("p1");
    await close("p1");
    await expectClosed("p1");
    expect(settledWhenPlaced).toEqual([false]);
    expect(mocks.remove).not.toHaveBeenCalled();
    expect(await passes.usedStorageBytes("kim")).toEqual({ saved: 0, pending: 0 });
    expect(logged).toEqual([]);
  });

  it("closes one whose file never arrived, so that it can't arrive later", async () => {
    await sent("p1");
    mocks.files.clear();
    await close("p1");
    await expectClosed("p1");
  });

  it("is only for the student who owns the upload", async () => {
    await sent("p1");
    const before = await pass("p1");
    await passes.closeUploads("lee", ["p1"]);
    expect(await pass("p1")).toEqual(before);
    expect(mocks.upload).not.toHaveBeenCalled();
  });

  it.each([
    ["already being finished", { claimedAt: new Date() }],
    ["finished", { claimedAt: new Date(), settledAt: new Date() }],
    ["settled without a claim", { settledAt: new Date() }],
  ])("never touches an upload that is %s", async (_what, extra) => {
    await sent("p1", extra);
    const before = await pass("p1");
    const file = mocks.files.get(pathOf("p1"));
    await close("p1");
    expect(await pass("p1")).toEqual(before);
    expect(mocks.files.get(pathOf("p1"))).toBe(file);
    expect(mocks.upload).not.toHaveBeenCalled();
  });

  it("does nothing the second time", async () => {
    await sent("p1");
    await close("p1");
    const before = await pass("p1");
    await close("p1");
    expect(await pass("p1")).toEqual(before);
    expect(mocks.upload).toHaveBeenCalledTimes(1);
  });

  it("happens once when it is asked twice at the same time", async () => {
    await sent("p1");
    await Promise.all([close("p1"), close("p1")]);
    expect(mocks.upload).toHaveBeenCalledTimes(1);
    await expectClosed("p1");
  });

  it.each(storageFails)("leaves the upload counting when the placeholder %s, for the clean-up after 3 hours", async (_how, upload) => {
    await sent("p1");
    mocks.upload.mockImplementation(upload);
    await close("p1");
    expect(await pass("p1")).toMatchObject({ claimedAt: expect.any(Date), settledAt: null });
    expect(await passes.usedStorageBytes("kim")).toEqual({ saved: 0, pending: MB });

    await prisma.pendingUpload.update({ where: { id: "p1" }, data: { createdAt: ago(4 * HOUR), claimedAt: ago(4 * HOUR) } });
    expect(await passes.sweepPendingUploads()).toBe(1);
    expect(mocks.files.size).toBe(0);
  });

  it("is done by the 3-hour clean-up when the browser never managed to ask", async () => {
    await sent("p1", { createdAt: ago(3 * HOUR + 1_000) });
    expect(await passes.sweepPendingUploads()).toBe(1);
    expect(mocks.files.size).toBe(0);
  });

  it("closes the ones it can and ignores the rest, at most 10 at a time", async () => {
    for (let index = 0; index < 11; index += 1) await sent(`p${index}`);
    await sent("lees", { userId: "lee" });
    await close("lees", "unknown", "a", ...Array.from({ length: 11 }, (_, index) => `p${index}`));
    const settled = await prisma.pendingUpload.count({ where: { settledAt: { not: null } } });
    expect(settled).toBe(7);
    expect((await pass("lees")).claimedAt).toBeNull();
  });

  it("never throws, and leaves the upload free without a service role key", async () => {
    await sent("p1");
    await expect(close("a\u0000b")).resolves.toBeUndefined();
    mocks.hasKey = false;
    await close("p1");
    expect((await pass("p1")).claimedAt).toBeNull();
    expect(logged.join()).toContain("no Supabase service role key");
  });
});

describe("a file's real name", () => {
  it("is nowhere in its path, and is what the document and its download show", async () => {
    const started = await (await import("@/src/features/documents/actions/pdf-upload")).startPdfUploadAction({ name: "Sleep in teens.pdf", size: MB });
    if (!("uploadId" in started)) throw new Error("not started");
    const { storagePath } = await pass(started.uploadId);
    expect(storagePath).toMatch(/^kim-auth\/documents\/[0-9a-f-]{36}\.pdf$/);
    mocks.files.set(storagePath, makePdf());
    const result = await finish(started.uploadId);
    if (result.status !== "success") throw new Error("not saved");
    expect(result.documentTitle).toBe("Sleep In Teens");
    expect(await prisma.document.findFirst()).toMatchObject({ storagePath, originalFileName: "Sleep in teens.pdf" });

    const { GET } = await import("@/app/api/documents/[documentId]/export/route");
    const download = await GET(new NextRequest("http://localhost/x"), { params: Promise.resolve({ documentId: result.documentId }) });
    expect(download.headers.get("content-disposition")).toContain("sleep-in-teens");
    expect(await download.text()).toContain("Source: Sleep in teens.pdf");
  });
});

describe("closing against finishing", () => {
  it("loses to a finish that began first: the document is saved and its file is kept", async () => {
    await sent("p1");
    const file = mocks.files.get(pathOf("p1"));
    // The student leaves while it says "Reading your PDF…".
    mocks.download.mockImplementationOnce(async () => {
      await close("p1");
      return { data: new Blob([file!]), error: null };
    });
    expect(await finish("p1")).toMatchObject({ status: "success" });
    await close("p1");
    expect(await prisma.document.findMany()).toMatchObject([{ storagePath: pathOf("p1"), originalFileName: "My thesis.pdf" }]);
    expect(mocks.files.get(pathOf("p1"))).toBe(file);
    expect(mocks.upload).not.toHaveBeenCalled();
  });

  it("wins when it came first: nothing is saved", async () => {
    await sent("p1");
    await close("p1");
    expect(await finish("p1")).toEqual(INTERRUPTED);
    expect(await prisma.document.count()).toBe(0);
    await expectClosed("p1");
  });

  it("has one winner when both come at once", async () => {
    await sent("p1");
    const [result] = await Promise.all([finish("p1"), close("p1")]);
    const saved = result.status === "success";
    expect(await prisma.document.count()).toBe(saved ? 1 : 0);
    expect(contentOf("p1") === PLACEHOLDER).toBe(!saved);
  });
});

describe("POST /api/uploads/close", () => {
  async function post(body: unknown, type = "application/json") {
    const { POST } = await import("@/app/api/uploads/close/route");
    return POST(new NextRequest("http://localhost/api/uploads/close", {
      method: "POST", headers: { "content-type": type }, body: typeof body === "string" ? body : JSON.stringify(body),
    }));
  }

  it("closes the student's uploads, and answers the same whatever the ids were", async () => {
    await sent("p1");
    await sent("lees", { userId: "lee" });
    await sent("finishing", { claimedAt: new Date() });
    for (const uploadIds of [["p1"], ["p1"], ["lees"], ["finishing"], ["unknown"], ["a\u0000b"]]) {
      const response = await post({ uploadIds });
      expect([response.status, await response.text()]).toEqual([204, ""]);
    }
    await expectClosed("p1");
    expect(mocks.upload).toHaveBeenCalledTimes(1);
  });

  it("needs a signed-in student", async () => {
    await sent("p1");
    mocks.signedIn = false;
    expect((await post({ uploadIds: ["p1"] })).status).toBe(401);
    expect((await pass("p1")).claimedAt).toBeNull();
  });

  it.each([
    ["broken JSON", "{", 400],
    ["no list", {}, 400],
    ["an empty list", { uploadIds: [] }, 400],
    ["ids that aren't text", { uploadIds: [{ not: "" }] }, 400],
    ["more than 10 ids", { uploadIds: Array.from({ length: 11 }, (_, index) => `p${index}`) }, 400],
    ["null", null, 400],
  ])("refuses %s", async (_what, body, status) => {
    expect((await post(body)).status).toBe(status);
  });

  it("takes JSON only, which another site can't send without permission", async () => {
    await sent("p1");
    expect((await post({ uploadIds: ["p1"] }, "text/plain")).status).toBe(415);
    expect((await pass("p1")).claimedAt).toBeNull();
  });
});

describe("a refusal before the upload is finished", () => {
  const form = (fields: Record<string, string | string[]>) => {
    const data = new FormData();
    for (const [name, values] of Object.entries(fields)) for (const value of [values].flat()) data.append(name, value);
    return data;
  };
  const addSources = async (fields: Record<string, string | string[]>) => {
    const result = await (await import("@/src/features/research/actions/sources")).addUploadedSourceAction({}, form(fields));
    await Promise.all(mocks.later);
    return result;
  };
  const attach = async (fields: Record<string, string>) => {
    const result = await (await import("@/src/features/research/actions/scholar")).attachScholarPdfAction({}, form(fields));
    await Promise.all(mocks.later);
    return result;
  };
  const project = (id: string, extra: object = {}) => prisma.researchProject.create({ data: { id, title: id, field: "Health", template: "FIVE_CHAPTER", userId: "kim", ...extra } as never });
  const sources = (projectId: string, count: number, extra: object = {}) => prisma.researchSource.createMany({
    data: Array.from({ length: count }, (_, position) => ({ id: `${projectId}-s${position}`, title: "S", projectId, userId: "kim", position, ...extra })),
  });

  it("closes the uploads when the project is missing or not named", async () => {
    await sent("p1");
    await sent("p2");
    expect(await addSources({ projectId: "gone", uploadId: ["p1"] })).toEqual({ message: "That project could not be found." });
    await expectClosed("p1");
    expect(await addSources({ uploadId: ["p2"] })).toEqual({ message: "Project reference is missing." });
    await expectClosed("p2");
  });

  it("closes the uploads when there are too many", async () => {
    await project("full");
    await sent("p1");
    const uploadId = ["p1", ...Array.from({ length: 10 }, (_, index) => `x${index}`)];
    expect((await addSources({ projectId: "full", uploadId })).message).toMatch(/^That is 11 files/);
    await expectClosed("p1");
  });

  it("closes every upload it won't finish when the project is full, and only those", async () => {
    const { MAX_SOURCES_PER_PROJECT } = await import("@/src/features/research/domain/limits");
    await project("full");
    await sources("full", MAX_SOURCES_PER_PROJECT - 1);
    for (const id of ["p1", "p2", "p3"]) await sent(id);
    const result = await addSources({ projectId: "full", uploadId: ["p1", "p2", "p3"], fileName: ["1", "2", "3"] });
    expect(result).toMatchObject({ tally: { added: 1, capped: true } });
    expect(await prisma.document.findMany()).toMatchObject([{ storagePath: pathOf("p1") }]);
    expect(contentOf("p1")).not.toBe(PLACEHOLDER);
    await expectClosed("p2");
    await expectClosed("p3");
  });

  it("closes the upload when a source can't take a PDF", async () => {
    await project("open");
    await project("archived", { archivedAt: new Date() });
    await prisma.document.create({ data: { id: "read", userId: "kim", title: "Read", content: "" } });
    await sources("open", 1, { access: "FULL_TEXT", documentId: "read" });
    await sources("archived", 1);
    const refusals = [
      ["p1", "open", "gone", "Source not found."],
      ["p2", "archived", "archived-s0", "Restore this project before attaching a PDF."],
      ["p3", "open", "open-s0", "This source already has a readable PDF."],
    ];
    for (const [uploadId, projectId, sourceId, message] of refusals) {
      await sent(uploadId);
      expect(await attach({ projectId, sourceId, uploadId })).toEqual({ message });
      await expectClosed(uploadId);
    }
  });

  it("keeps a batch going when files fail unexpectedly: nothing stays open, and a saved PDF is kept", async () => {
    await project("open");
    const ids = ["p1", "p2", "p3", "p4", "p5"];
    for (const id of ids) await sent(id);
    // The second fails before its upload is taken.
    const count = prisma.researchSource.count.bind(prisma.researchSource);
    vi.spyOn(prisma.researchSource, "count").mockImplementationOnce(count).mockImplementationOnce(count)
      .mockRejectedValueOnce(new Error("the database is away"));
    // The fourth is saved, but another tab adds a source at the same place first.
    const create = prisma.researchSource.create.bind(prisma.researchSource);
    vi.spyOn(prisma.researchSource, "create").mockImplementationOnce(create).mockImplementationOnce(create)
      .mockImplementationOnce((async (args: Parameters<typeof create>[0]) => {
        await prisma.researchSource.createMany({ data: [{ id: "other", title: "Other", projectId: "open", userId: "kim", position: args.data.position! }] });
        return create(args);
      }) as never);

    const batch = { projectId: "open", uploadId: ids, fileName: ids.map((id) => `${id}.pdf`) };
    expect(await addSources(batch)).toMatchObject({
      message: `3 of 5 added. 2 files: p2.pdf, p4.pdf. ${INTERRUPTED.message}`,
      uploads: [{ name: "p1.pdf" }, { name: "p3.pdf" }, { name: "p5.pdf" }],
    });

    await expectClosed("p2");
    expect(await prisma.pendingUpload.count({ where: { settledAt: null } })).toBe(0);
    expect(await prisma.document.count({ where: { storagePath: pathOf("p4") } })).toBe(1);
    expect(contentOf("p4")).not.toBe(PLACEHOLDER);
    expect(await prisma.researchSource.count({ where: { projectId: "open" } })).toBe(4);
    expect(logged.join()).not.toContain("kim-auth/");

    // Sent again, the saved PDF becomes a source without a second document.
    const bytes = mocks.files.get(pathOf("p4"))!;
    await sent("again");
    mocks.files.set(pathOf("again"), bytes);
    expect(await addSources({ projectId: "open", uploadId: "again" })).toMatchObject({ saved: true });
    expect(await prisma.document.count()).toBe(4);
  });

  it("closes the uploads when the project or the source can't be read", async () => {
    await project("open");
    await sources("open", 1);
    for (const id of ["p1", "p2", "p3"]) await sent(id);
    const away = () => vi.spyOn(prisma.researchProject, "findFirst").mockRejectedValueOnce(new Error("the database is away"));
    away();
    await expect(addSources({ projectId: "open", uploadId: ["p1", "p2"] })).rejects.toThrow("the database is away");
    away();
    await expect(attach({ projectId: "open", sourceId: "open-s0", uploadId: "p3" })).rejects.toThrow("the database is away");
    await Promise.all(mocks.later);
    for (const id of ["p1", "p2", "p3"]) await expectClosed(id);
  });

  it("closes the upload when it can't be taken", async () => {
    await sent("p1");
    vi.spyOn(prisma.pendingUpload, "updateManyAndReturn").mockRejectedValueOnce(new Error("the database is away"));
    expect(await finish("p1")).toEqual(INTERRUPTED);
    await Promise.all(mocks.later);
    await expectClosed("p1");
  });

  it("never closes another student's upload", async () => {
    await sent("lees", { userId: "lee" });
    await addSources({ projectId: "gone", uploadId: ["lees"] });
    expect((await pass("lees")).claimedAt).toBeNull();
  });

  it("answers without waiting for the closing", async () => {
    await sent("p1");
    let release = () => {};
    mocks.upload.mockImplementation(() => new Promise((resolve) => { release = () => resolve({ data: {}, error: null }); }));
    const { addUploadedSourceAction } = await import("@/src/features/research/actions/sources");
    expect(await addUploadedSourceAction({}, form({ projectId: "gone", uploadId: "p1" }))).toEqual({ message: "That project could not be found." });
    await vi.waitFor(() => expect(mocks.upload).toHaveBeenCalled());
    expect((await pass("p1")).settledAt).toBeNull();
    release();
    await Promise.all(mocks.later);
  });
});

const deleteData = async () => (await import("@/src/features/settings/actions/data-privacy")).deleteStudyDataAction(DELETE_DATA_PHRASE);
const deleteAccount = async () => (await import("@/src/features/settings/actions/data-privacy")).deleteAccountAction(DELETE_ACCOUNT_PHRASE);
const start = async () => (await import("@/src/features/documents/actions/pdf-upload")).startPdfUploadAction({ name: "Late.pdf", size: MB });
/** A document whose upload is still on record. */
async function saved(id: string) {
  await sent(id);
  const result = await finish(id);
  if (result.status !== "success") throw new Error("not saved");
  return result.documentId;
}
/** A document from before uploads had passes. */
async function savedLongAgo(id: string) {
  put(id);
  await prisma.document.create({ data: { id, userId: "kim", title: id, content: "", storageBucket: "documents", storagePath: pathOf(id), fileSizeBytes: 9 } });
}
const clearFiles = async () => {
  await prisma.pendingUpload.updateMany({ data: { createdAt: ago(4 * HOUR), claimedAt: ago(4 * HOUR) } });
  return passes.sweepPendingUploads();
};

describe.each([
  ["study data", deleteData, { userId: "kim", fileName: "My thesis.pdf" }],
  ["an account", deleteAccount, { userId: null, fileName: "" }],
])("deleting %s", (what, remove, kept) => {
  it("closes every address that could still work, and removes the files that have no pass", async () => {
    await saved("saved");
    await sent("unfinished");
    await sent("finishing", { claimedAt: new Date() });
    await sent("old-unfinished", { createdAt: ago(4 * HOUR) });
    await savedLongAgo("old");
    settledWhenPlaced = [];

    expect(await remove()).toMatchObject({ ok: true, storageWarningCount: 0 });

    expect(await prisma.document.count()).toBe(0);
    for (const id of ["saved", "unfinished", "finishing", "old-unfinished"]) {
      await expectClosed(id);
      expect(await pass(id)).toMatchObject(kept);
    }
    expect(settledWhenPlaced).toEqual([false, false, false, false]);
    expect(mocks.remove).toHaveBeenCalledExactlyOnceWith([pathOf("old")]);
    expect(mocks.files.has(pathOf("old"))).toBe(false);
  });

  it("leaves an upload alone that already has its placeholder", async () => {
    await sent("refused");
    await close("refused");
    mocks.upload.mockClear();
    const before = await pass("refused");
    expect(await remove()).toMatchObject({ ok: true, storageWarningCount: 0 });
    expect(mocks.upload).not.toHaveBeenCalled();
    expect(await pass("refused")).toEqual({ ...before, ...kept });
    expect(contentOf("refused")).toBe(PLACEHOLDER);
  });

  it("leaves another student's uploads and documents alone", async () => {
    await sent("lees", { userId: "lee" });
    await prisma.document.create({ data: { id: "lees", userId: "lee", title: "Lee", content: "" } });
    const before = await pass("lees");
    await remove();
    expect(await pass("lees")).toEqual(before);
    expect(await prisma.document.count()).toBe(1);
  });

  it("takes the passes over before anything else can go wrong, and lets the clean-up finish", async () => {
    await saved("saved");
    await sent("unfinished");
    const seen: unknown[] = [];
    mocks.upload.mockImplementation(async () => {
      // As it would be if the server stopped here.
      seen.push([await prisma.document.count(), await prisma.pendingUpload.count({ where: { claimedAt: { not: null }, settledAt: null } })]);
      return { data: null, error: new Error("storage is away") };
    });

    expect(await remove()).toMatchObject({ ok: true, storageWarningCount: 2 });
    expect(seen).toEqual([[0, 2], [0, 2]]);
    for (const id of ["saved", "unfinished"]) expect(await pass(id)).toMatchObject({ ...kept, settledAt: null });

    expect(await clearFiles()).toBe(2);
    expect(mocks.files.size).toBe(0);
    expect(await prisma.pendingUpload.count()).toBe(0);
  });

  it("has its placeholders and passes removed by the clean-up", async () => {
    await saved("saved");
    await sent("unfinished");
    await remove();
    expect(mocks.files.size).toBe(2);
    expect(await passes.sweepPendingUploads()).toBe(0);
    expect(await clearFiles()).toBe(2);
    expect(mocks.files.size).toBe(0);
    expect(await prisma.pendingUpload.count()).toBe(0);
  });

  it("changes nothing when the database refuses", async () => {
    await saved("saved");
    await sent("unfinished");
    const before = [await pass("saved"), await pass("unfinished")];

    await db.exec(`CREATE FUNCTION refuse() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'no'; END $$;
      CREATE TRIGGER refuse BEFORE DELETE ON "Document" FOR EACH ROW EXECUTE FUNCTION refuse();`);
    try {
      const result = await remove();
      expect(result.ok).not.toBe(true);
      expect(result.message).toMatch(/Nothing was removed/);
    } finally {
      await db.exec('DROP TRIGGER refuse ON "Document"; DROP FUNCTION refuse();');
    }
    expect([await pass("saved"), await pass("unfinished")]).toEqual(before);
    expect(await prisma.document.count()).toBe(1);
    expect(contentOf("saved")).not.toBe(PLACEHOLDER);
    expect(mocks.deleteUser).not.toHaveBeenCalled();
  });

  it("closes many addresses a few at a time", async () => {
    await prisma.pendingUpload.createMany({ data: Array.from({ length: 25 }, (_, index) => ({
      id: `p${index}`, userId: "kim", storagePath: pathOf(`p${index}`), fileName: "x.pdf", declaredSize: 1,
    })) });
    let now = 0;
    let most = 0;
    mocks.upload.mockImplementation(async (path: string, body: Uint8Array<ArrayBuffer>) => {
      most = Math.max(most, (now += 1));
      await new Promise((done) => setTimeout(done, 5));
      now -= 1;
      mocks.files.set(path, body);
      return { data: { path }, error: null };
    });
    expect(await remove()).toMatchObject({ ok: true, storageWarningCount: 0 });
    expect(await prisma.pendingUpload.count({ where: { settledAt: { not: null } } })).toBe(25);
    expect(most).toBe(10);
  });

  it("locks the student first, and keeps the transaction short", async () => {
    await saved("saved");
    const query = vi.spyOn(Client.prototype, "query");
    await remove();
    const all = query.mock.calls.map(([first]) => { const text = first as unknown as string | { text: string }; return typeof text === "string" ? text : text.text; });
    const begin = all.findIndex((text) => /^BEGIN/i.test(text));
    const inside = all.slice(begin + 1, all.findIndex((text, index) => index > begin && /^COMMIT/i.test(text)));
    expect(inside[0]).toMatch(/FROM "User" WHERE "id" = \$1 FOR UPDATE/);
    expect(inside.length).toBeLessThanOrEqual(12);
  });

  describe("against a finish at the same time", () => {
    it.each([
      ["while the file is read", () => mocks.download.mockImplementationOnce(async (path: string) => {
        const file = mocks.files.get(path)!;
        await remove();
        return { data: new Blob([file]), error: null };
      })],
      ["just before the document is saved", () => nextTransaction(async (run) => { await remove(); return run(); })],
    ])("saves no document when the deletion comes first, %s", async (_when, deleteDuring) => {
      await sent("p1");
      deleteDuring();
      expect(await finish("p1")).toEqual(INTERRUPTED);
      expect(await prisma.document.count()).toBe(0);
      await expectClosed("p1");
      expect(mocks.upload).toHaveBeenCalledTimes(1);
      expect(await pass("p1")).toMatchObject(kept);
    });

    it("deletes the document when the finish comes first", async () => {
      await sent("p1");
      nextTransaction(async (run) => { const result = await run(); await remove(); return result; });
      await finish("p1");
      expect(await prisma.document.count()).toBe(0);
      await expectClosed("p1");
    });

    it("leaves nothing behind when both come at once", async () => {
      await sent("p1");
      await Promise.all([finish("p1"), remove()]);
      expect(await prisma.document.count()).toBe(0);
      await expectClosed("p1");
    });
  });

  describe("against a start at the same time", () => {
    const only = () => prisma.pendingUpload.findFirstOrThrow();

    it("closes an address that was being made", async () => {
      mocks.sign.mockImplementationOnce(async () => { await remove(); return { data: { signedUrl: "http://files.test/x" }, error: null }; });
      await start();
      const row = await only();
      expect(row).toMatchObject({ userId: kept.userId, settledAt: expect.any(Date) });
      expect(new TextDecoder().decode(mocks.files.get(row.storagePath))).toBe(PLACEHOLDER);
    });

    it("keeps the pass of its placeholder when the address could not be made after all", async () => {
      mocks.sign.mockImplementationOnce(async () => { await remove(); return { data: null, error: new Error("The resource already exists") }; });
      expect(await start()).toHaveProperty("message");
      expect(mocks.files.has((await only()).storagePath)).toBe(true);
    });

    it("gives an address with a pass, or none, when the start comes second", async () => {
      nextTransaction(async (run) => { await remove(); return run(); });
      const result = await start();
      expect("url" in result).toBe(what === "study data");
      expect(await prisma.pendingUpload.count()).toBe(what === "study data" ? 1 : 0);
      expect(mocks.sign).toHaveBeenCalledTimes(what === "study data" ? 1 : 0);
    });
  });
});

// Students can't remove files with their own session, so every delete has to go
// through the server's key. The session double above fails on any use in storage.
describe("every delete works without the student's own access to storage", () => {
  const form = (name: string, value: string) => { const data = new FormData(); data.set(name, value); return data; };
  const documents = () => import("@/src/features/documents/actions/documents");
  const projects = () => import("@/src/features/research/actions/projects");

  it.each([
    ["a document", async (id: string) => (await documents()).deleteDocumentAction(form("documentId", id))],
    ["several documents", async (id: string) => { await (await documents()).deleteDocumentsAction([id, "old"]); }],
    ["a project", async (id: string) => {
      await prisma.document.updateMany({ data: { origin: "RESEARCH_SOURCE" } });
      await prisma.researchProject.create({ data: { id: "project", title: "P", field: "Health", template: "FIVE_CHAPTER", userId: "kim" } });
      await prisma.researchSource.createMany({ data: [id, "old"].map((documentId, position) => ({ title: "S", projectId: "project", userId: "kim", position, documentId, access: "FULL_TEXT" as const })) });
      return (await projects()).deleteResearchProjectAction({}, form("projectId", "project"));
    }],
    ["study data", deleteData],
    ["an account", deleteAccount],
  ])("%s", async (what, remove) => {
    const id = await saved("saved");
    await savedLongAgo("old");
    await remove(id).catch((error: Error) => { if (!error.message.startsWith("redirect ")) throw error; });
    await expectClosed("saved");
    expect(mocks.files.has(pathOf("old"))).toBe(what === "a document");
    expect(await prisma.document.count()).toBe(what === "a document" ? 1 : 0);
    expect(logged).toEqual([]);
  });

  it("and no code removes a file in another way", () => {
    const files = ["src", "app", "scripts"].flatMap((folder) =>
      readdirSync(folder, { recursive: true, encoding: "utf8" }).map((path) => `${folder}/${path.replaceAll("\\", "/")}`));
    const removing = files.filter((path) => /\.(ts|tsx|mjs|js)$/.test(path))
      .filter((path) => /\.storage\s*\.from\([^)]*\)\s*\.remove\(/.test(readFileSync(path, "utf8")));
    expect(removing.sort()).toEqual([
      "scripts/cleanup-orphan-documents.mjs",
      "scripts/dedupe-documents.mjs",
      "src/features/documents/server/pending-uploads.ts",
      "src/features/documents/server/remove-stored-files.ts",
      "src/features/documents/server/uploads.ts",
    ]);
    for (const path of removing) {
      const source = readFileSync(path, "utf8");
      expect(source, path).toMatch(/createSupabaseAdminClient\(\)|SUPABASE_SERVICE_ROLE_KEY/);
      expect(source, path).not.toMatch(/createServerSupabaseClient|createRouteHandlerSupabaseClient|SUPABASE_ANON_KEY/);
    }
  });
});

describe("deleting without a service role key", () => {
  it("counts study data's files as warnings, and keeps the passes for the clean-up", async () => {
    await saved("saved");
    await savedLongAgo("old");
    mocks.hasKey = false;
    expect(await deleteData()).toMatchObject({ ok: true, deletedCount: 2, storageWarningCount: 2 });
    expect(await pass("saved")).toMatchObject({ settledAt: null });
  });

  it("refuses an account before anything is touched", async () => {
    await saved("saved");
    mocks.hasKey = false;
    expect((await deleteAccount()).message).toMatch(/Your data has not been touched/);
    expect(await prisma.document.count()).toBe(1);
  });
});
