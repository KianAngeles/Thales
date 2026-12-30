import type { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import type { DocumentOrigin, PrismaClient } from "@prisma/client";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createDatabase } from "./support/database";
import { makePdf } from "./support/pdf";

// A PDF's real page count: saved wherever one is added or read, and used for
// every price. The schema, the reader and the PDFs are real; sign-in, storage
// and the page cache are doubles, and no AI is asked.

const mocks = vi.hoisted(() => ({ databaseUrl: "", files: new Map<string, Uint8Array<ArrayBuffer>>() }));

const storage = vi.hoisted(() => ({ from: () => ({
  download: async (path: string) => {
    const bytes = mocks.files.get(path);
    return bytes ? { data: new Blob([bytes]), error: null } : { data: null, error: new Error("Object not found") };
  },
  upload: async (path: string, body: Uint8Array<ArrayBuffer>) => { mocks.files.set(path, body); return { data: { path }, error: null }; },
  remove: async () => ({ data: [], error: null }),
}) }));

vi.mock("@/src/lib/config/env", () => ({
  isProduction: false,
  env: { get databaseUrl() { return mocks.databaseUrl; }, supabaseStorageBucket: "documents", geminiApiKey: "fixture" },
}));
vi.mock("@/src/lib/config/public-env", () => ({ publicEnv: {} }));
vi.mock("@/src/server/auth/session", () => ({
  requireOnboardedAppUser: async () => ({ id: "kim" }),
  requireUser: async () => ({ id: "kim-auth" }),
}));
vi.mock("@/src/server/guards/rate-limit", () => ({ rateLimits: { upload: {} }, checkRateLimit: async () => ({ ok: true }) }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect: vi.fn(), notFound: vi.fn() }));
vi.mock("@/src/lib/supabase/admin", () => ({ createSupabaseAdminClient: () => ({ storage }) }));

const supabase = { storage } as never;
/** Pages without a text layer, as a scanner makes them. */
const scan = (pages: number) => makePdf({ text: "", pages, title: String(Math.random()) });
const BROKEN = new TextEncoder().encode("%PDF-1.4\nnothing in here\n%%EOF");

let db: PGlite;
let server: PGLiteSocketServer;
let prisma: PrismaClient;
let pool: { end(): Promise<void> } | undefined;
let uploads: typeof import("@/src/features/documents/server/uploads");
let grounding: typeof import("@/src/features/documents/server/grounding");
let estimates: typeof import("@/src/features/usage/domain/estimates");

beforeAll(async () => {
  db = await createDatabase();
  server = new PGLiteSocketServer({ db, port: 0, host: "127.0.0.1", maxConnections: 20 });
  await server.start();
  mocks.databaseUrl = `postgresql://postgres@${server.getServerConn()}/postgres?sslmode=disable`;
  ({ prisma } = await import("@/src/lib/db/client"));
  pool = (globalThis as { pgPool?: typeof pool }).pgPool;
  uploads = await import("@/src/features/documents/server/uploads");
  grounding = await import("@/src/features/documents/server/grounding");
  estimates = await import("@/src/features/usage/domain/estimates");
}, 60_000);
afterAll(async () => { await pool?.end(); await server?.stop(); await db?.close(); });

beforeEach(async () => {
  for (const level of ["log", "warn", "error"] as const) vi.spyOn(console, level).mockImplementation(() => {});
  mocks.files.clear();
  await db.exec('TRUNCATE "User" CASCADE');
  await prisma.user.create({ data: { id: "kim", authUserId: "kim-auth", email: "kim@example.test" } });
});
afterEach(() => { vi.restoreAllMocks(); });

const pathOf = (id: string) => `kim-auth/documents/${id}.pdf`;

async function upload(id: string, bytes: Uint8Array<ArrayBuffer>, extra: object = {}) {
  mocks.files.set(pathOf(id), bytes);
  await prisma.pendingUpload.create({ data: { id, userId: "kim", storagePath: pathOf(id), fileName: `${id}.pdf`, declaredSize: bytes.length } });
  return uploads.finishPdfUpload({ uploadId: id, ...extra });
}
async function stored(bytes: Uint8Array<ArrayBuffer> | null, extra: object = {}) {
  if (bytes) mocks.files.set(pathOf("doc"), bytes);
  await prisma.document.create({ data: {
    id: "doc", userId: "kim", title: "Sleep", content: "", sourceType: "PDF", storageBucket: "documents", storagePath: pathOf("doc"),
    fileSizeBytes: bytes?.length ?? 1, updatedAt: new Date("2026-01-01T00:00:00Z"), ...extra,
  } });
}
const row = () => prisma.document.findFirstOrThrow({ include: { summary: true } });

describe("adding a PDF", () => {
  it.each(["LIBRARY", "CHAT_ATTACHMENT", "RESEARCH_SOURCE"] satisfies DocumentOrigin[])("saves its pages: %s", async (origin) => {
    expect(await upload("one", makePdf({ pages: 7 }), { origin })).toMatchObject({ status: "success", reused: false });
    expect(await row()).toMatchObject({ origin, extractionStatus: "READY", pageCount: 7 });
  });

  it("saves them for a scan", async () => {
    await upload("one", scan(20));
    expect(await row()).toMatchObject({ extractionStatus: "INSUFFICIENT", pageCount: 20 });
  });

  it("saves them for a paper added from search", async () => {
    await uploads.storePdfBytes({ bytes: makePdf({ pages: 3 }), fileName: "scholarly-paper.pdf", origin: "RESEARCH_SOURCE" });
    expect(await row()).toMatchObject({ origin: "RESEARCH_SOURCE", pageCount: 3 });
  });

  it("never takes them from the browser", async () => {
    await upload("one", makePdf({ pages: 4 }), { pageCount: 1 });
    expect((await row()).pageCount).toBe(4);
  });

  it.each(["finishPdfUpload", "storePdfBytes"])("fills them in on a document that has none, and changes nothing else (%s)", async (how) => {
    const bytes = makePdf({ pages: 6 });
    const { computeFileHash } = await import("@/src/lib/storage/documents");
    await stored(null, { contentHash: computeFileHash(bytes), extractionStatus: "READY", extractedText: "Kept" });
    const before = await row();

    const result = how === "storePdfBytes"
      ? await uploads.storePdfBytes({ bytes, fileName: "again.pdf" })
      : await upload("again", bytes);
    expect(result).toMatchObject({ status: "success", documentId: "doc", reused: true });
    expect(await row()).toEqual({ ...before, pageCount: 6 });
  });

  it("keeps the count a reused document already has", async () => {
    const bytes = makePdf({ pages: 6 });
    const { computeFileHash } = await import("@/src/lib/storage/documents");
    await stored(null, { contentHash: computeFileHash(bytes), pageCount: 9 });
    const before = await row();
    await upload("again", bytes);
    expect(await row()).toEqual(before);
  });

  it("still reuses a document when its pages can't be counted or saved", async () => {
    const { computeFileHash } = await import("@/src/lib/storage/documents");
    await stored(null, { contentHash: computeFileHash(BROKEN) });
    expect(await upload("again", BROKEN)).toMatchObject({ status: "success", reused: true });
    expect((await row()).pageCount).toBeNull();

    const bytes = makePdf({ pages: 2 });
    await prisma.document.update({ where: { id: "doc" }, data: { contentHash: computeFileHash(bytes) } });
    vi.spyOn(prisma, "$executeRaw").mockRejectedValue(new Error("database down"));
    expect(await upload("more", bytes)).toMatchObject({ status: "success", reused: true });
  });
});

it("counts nothing the database couldn't hold, or that isn't a number of pages", async () => {
  const { toPageCount } = await import("@/src/lib/pdf/page-count");
  expect([1, 500, 2_147_483_647].map(toPageCount)).toEqual([1, 500, 2_147_483_647]);
  expect([0, -1, 1.5, Number.NaN, 2_147_483_648].map(toPageCount)).toEqual([null, null, null, null, null]);
});

describe("a PDF read later", () => {
  const read = async () => grounding.buildDocumentGroundingContext(await row(), supabase);

  it.each([["with text", () => makePdf({ pages: 12 }), "READY", 12], ["scanned", () => scan(5), "INSUFFICIENT", 5], ["too long to read", () => scan(501), "FAILED", 501]] as const)(
    "saves its pages, and the server prices by them at once: %s", async (_, make, extractionStatus, pageCount) => {
      await stored(make());
      expect(await read()).toMatchObject({ extractionStatus, pageCount });
      expect(await row()).toMatchObject({ extractionStatus, pageCount });
    });

  it("saves none for one that can't be opened", async () => {
    await stored(BROKEN);
    expect((await read()).pageCount).toBeNull();
    expect(await row()).toMatchObject({ extractionStatus: "FAILED", pageCount: null });
  });

  it("keeps the count it has when a later reading fails", async () => {
    await stored(BROKEN, { pageCount: 12 });
    expect((await read()).pageCount).toBe(12);
    expect(await row()).toMatchObject({ extractionStatus: "FAILED", pageCount: 12 });
  });

  it("keeps it when the file can't be fetched", async () => {
    await stored(null, { pageCount: 12 });
    expect((await read()).pageCount).toBe(12);
    expect((await row()).pageCount).toBe(12);
  });

  it("saves its pages when a collection reads it", async () => {
    await stored(makePdf({ pages: 8 }));
    const { buildCollectionGroundingContext, collectionSourceSelect } = await import("@/src/features/documents/server/collection-grounding");
    const documents = await prisma.document.findMany({ select: collectionSourceSelect });
    await buildCollectionGroundingContext({ name: "Week 1" }, documents, supabase);
    expect((await row()).pageCount).toBe(8);
  });
});

describe("the price of an 8 MB scan of 20 pages", () => {
  const scanned = async (pageCount: number | null) => {
    await stored(new Uint8Array(8_000_000), { extractionStatus: "INSUFFICIENT", pageCount });
    const document = await row();
    const hasPdf = true;
    return {
      page: estimates.storedSourceSize({ ...document, summary: null, hasPdf }),
      listed: estimates.storedChatDocumentSize({ ...document, title: document.title.length, notes: 0, summary: 0, extractedText: 0, hasPdf }),
      server: await grounding.buildDocumentGroundingContext(document, supabase),
    };
  };

  it.each([["is for 20 pages", 20, 20], ["without a count is for the pages its size suggests", null, 178]])("%s, on the page and on the server", async (_, pageCount, pages) => {
    const { page, listed, server: context } = await scanned(pageCount);
    // 520 tokens a page at 4 characters a token, the title, and the prompt around it.
    expect(page.promptChars).toBe(1_200 + "Sleep".length + pages * 520 * 4);
    expect(estimates.studySourceSize([context])).toEqual(page);
    expect(listed.chars).toBe(page.promptChars - 1_200);
    expect(estimates.chatDocumentSize(context)).toEqual(listed);
  });

  it.each([0, -3])("ignores a count of %i", async (pageCount) => {
    const { page, server: context } = await scanned(pageCount);
    expect(page.promptChars).toBe(1_200 + "Sleep".length + 178 * 520 * 4);
    expect(estimates.studySourceSize([context])).toEqual(page);
  });
});
