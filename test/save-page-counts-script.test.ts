import { execFile } from "node:child_process";
import { createServer, type Server } from "node:http";
import { connect, createServer as createSocketServer, type AddressInfo, type Socket } from "node:net";
import type { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { createDatabase } from "./support/database";
import { makePdf } from "./support/pdf";

// The real script, started as it is by hand, on a database in memory and a
// pretend storage on this computer. It gets those addresses and no others.

vi.mock("@/src/lib/config/env", () => ({ isProduction: false, env: { databaseUrl: "postgresql://nobody@127.0.0.1:1/none", geminiApiKey: "fixture" } }));
vi.mock("@/src/lib/config/public-env", () => ({ publicEnv: {} }));

import { chatMessagePrice } from "@/src/features/usage/domain/chat-message-price";
import { estimateSummary, storedChatDocumentSize, storedSourceSize } from "@/src/features/usage/domain/estimates";

const KEY = "secret-service-key";
const files = new Map<string, Uint8Array>();
let atOnce = 0;
let mostAtOnce = 0;
let onDownload: () => Promise<void>;
let db: PGlite;
let database: PGLiteSocketServer;
let storage: Server;
let environment: NodeJS.ProcessEnv;

beforeAll(async () => {
  db = await createDatabase();
  database = new PGLiteSocketServer({ db, port: 0, host: "127.0.0.1", maxConnections: 20 });
  await database.start();
  storage = createServer(async (request, response) => {
    atOnce += 1;
    mostAtOnce = Math.max(mostAtOnce, atOnce);
    await onDownload();
    const bytes = files.get(decodeURIComponent(request.url!.split("/documents/")[1]!));
    atOnce -= 1;
    if (bytes) return response.writeHead(200, { "content-type": "application/pdf" }).end(bytes);
    response.writeHead(400, { "content-type": "application/json" }).end(JSON.stringify({ statusCode: "404", error: "not_found", message: "Object not found" }));
  });
  await new Promise<void>((resolve) => storage.listen(0, "127.0.0.1", resolve));
  environment = {
    PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, NODE_ENV: "test",
    DATABASE_URL: `postgresql://postgres@${database.getServerConn()}/postgres?sslmode=disable`,
    NEXT_PUBLIC_SUPABASE_URL: `http://127.0.0.1:${(storage.address() as AddressInfo).port}`,
    NEXT_PUBLIC_SUPABASE_ANON_KEY: "anon",
    SUPABASE_SERVICE_ROLE_KEY: KEY, GEMINI_API_KEY: "fixture",
  };
}, 60_000);
afterAll(async () => {
  await new Promise((resolve) => storage?.close(resolve));
  await database?.stop();
  await db?.close();
});

type Row = { id: string; bytes?: Uint8Array | null; size?: number; pageCount?: number | null; text?: string; status?: string };
const rows: Row[] = [
  // Its size suggests 178 pages.
  { id: "big-scan", bytes: makePdf({ text: "", pages: 20 }), size: 8_000_000, status: "INSUFFICIENT" },
  // Its size suggests 1.
  { id: "long-thesis", bytes: makePdf({ pages: 141 }), size: 30_000, text: "t".repeat(90_000), status: "READY" },
  { id: "as-guessed", bytes: makePdf({ pages: 2 }), size: 90_000, status: "READY" },
  { id: "already-counted", bytes: null, pageCount: 9 },
  { id: "broken-file", bytes: new TextEncoder().encode("%PDF-1.4\nnothing\n%%EOF") },
  { id: "gone-file", bytes: null },
];

beforeEach(async () => {
  files.clear();
  atOnce = mostAtOnce = 0;
  onDownload = async () => {};
  await db.exec(`TRUNCATE "User" CASCADE; INSERT INTO "User" ("id","authUserId","email") VALUES ('kim','kim-auth','kim@example.test');`);
  for (const { id, bytes, size = 45_000, pageCount = null, text = null, status = "PENDING" } of rows) {
    if (bytes) files.set(`kim-auth/${id}.pdf`, bytes);
    await db.query(
      `INSERT INTO "Document" ("id","title","content","userId","storageBucket","storagePath","fileSizeBytes","pageCount","extractedText","extractionStatus","updatedAt")
       VALUES ($1,$2,'','kim','documents',$3,$4,$5,$6,$7::"DocumentExtractionStatus",'2026-01-01')`,
      [id, `Private title ${id}`, `kim-auth/${id}.pdf`, size, pageCount, text, status],
    );
  }
  await db.exec(`INSERT INTO "Document" ("id","title","content","userId","updatedAt") VALUES ('note','A note','words','kim','2026-01-01')`);
});

/** Runs it, and checks that nothing but words of its own and numbers came out. */
async function run(...args: string[]) {
  const result = await new Promise<{ code: number; out: string }>((resolve) => {
    execFile(process.execPath, ["scripts/save-page-counts.mjs", ...args], { env: environment, timeout: 90_000 }, (error, stdout, stderr) => {
      resolve({ code: error ? Number(error.code ?? 1) : 0, out: stdout + stderr });
    });
  });
  for (const secret of ["kim", "Private", "http", "127.0.0.1", ".pdf", "documents/", KEY, ...rows.map(({ id }) => id)]) expect(result.out).not.toContain(secret);
  return result;
}
const documents = async () => (await db.query<{ id: string; pageCount: number | null }>(`SELECT * FROM "Document" ORDER BY "id"`)).rows;
const counts = async () => Object.fromEntries((await documents()).map(({ id, pageCount }) => [id, pageCount]));

const COUNTED = { "already-counted": 9, "as-guessed": 2, "big-scan": 20, "broken-file": null, "gone-file": null, "long-thesis": 141, note: null };

it("without --write says what would happen, in numbers from the app's own prices, and changes nothing", async () => {
  const before = await documents();
  const { code, out } = await run();

  const change = (id: string, price: (pageCount: number | null) => number) => price(COUNTED[id as keyof typeof COUNTED]) - price(null);
  const stored = (id: string, pageCount: number | null) => {
    const { size, text, status } = rows.find((entry) => entry.id === id)!;
    return { title: `Private title ${id}`, content: "", summary: null, extractedText: text ?? null, extractionStatus: status as "READY", fileSizeBytes: size!, pageCount, hasPdf: true };
  };
  const summary = (id: string) => change(id, (pageCount) => estimateSummary(storedSourceSize(stored(id, pageCount))).credits);
  const message = (id: string) => change(id, (pageCount) => {
    const row = stored(id, pageCount);
    return chatMessagePrice({ provider: "GEMINI", historyChars: 0, document: storedChatDocumentSize({
      ...row, title: row.title.length, notes: 0, summary: 0, extractedText: row.extractedText?.length ?? 0,
    }) });
  });

  expect(summary("big-scan")).toBeLessThan(0);
  expect(summary("long-thesis")).toBeGreaterThan(0);
  expect(out).toContain("DRY RUN");
  expect(out).toContain("Stored PDFs: 6\nAlready have a count: 1\nWould get one: 3\nCan't be opened: 1\nMissing in storage, or not downloaded: 1\n");
  expect(out).toContain(`A summary: 1 go up, 1 go down, 1 stay the same\n  change in credits: smallest ${summary("big-scan")}, middle 0, largest +${summary("long-thesis")}\n`);
  expect(out).toContain(`A chat message: 1 go up, 1 go down, 1 stay the same\n  change in credits: smallest ${message("big-scan")}, middle 0, largest +${message("long-thesis")}\n`);
  expect(code).toBe(0);
  expect(await documents()).toEqual(before);
  expect(mostAtOnce).toBeLessThanOrEqual(3);
}, 120_000);

it("reads no text of a PDF that already has a count", async () => {
  await db.exec(`UPDATE "Document" SET "content" = 'COUNTED-NOTES', "extractedText" = 'COUNTED-TEXT' WHERE "id" = 'already-counted'`);
  await db.exec(`UPDATE "Document" SET "content" = 'UNCOUNTED-NOTES' WHERE "id" = 'gone-file'`);
  let sent = "";
  const answer = db.execProtocolRawStream.bind(db);
  const spy = vi.spyOn(db, "execProtocolRawStream").mockImplementation((message, options) => answer(message, {
    ...options, onRawData: (data) => { sent += new TextDecoder().decode(data); options?.onRawData?.(data); },
  }));
  const { out } = await run().finally(() => spy.mockRestore());

  expect(out).toContain("Stored PDFs: 6\nAlready have a count: 1\n");
  expect(sent).toContain("UNCOUNTED-NOTES");
  expect(sent.replaceAll("UNCOUNTED-NOTES", "")).not.toContain("COUNTED-");
}, 120_000);

it("with --write fills only empty counts, keeps everything else, and can be run again", async () => {
  const before = await documents();
  const { code, out } = await run("--write");

  expect(out).toContain("Saved: 3\n");
  expect(code).toBe(0);
  expect(await documents()).toEqual(before.map((row) => ({ ...row, pageCount: COUNTED[row.id as keyof typeof COUNTED] })));

  const again = await run("--write");
  expect(again.out).toContain("Already have a count: 4\nCounted now: 0\n");
  expect(await counts()).toEqual(COUNTED);
}, 120_000);

it("never replaces a count the app saved in the meantime", async () => {
  onDownload = async () => { await db.exec(`UPDATE "Document" SET "pageCount" = 77 WHERE "id" = 'big-scan'`); };
  const { out } = await run("--write");
  expect(out).toContain("Saved: 2\nCounted by the app or removed meanwhile: 1\n");
  expect((await counts())["big-scan"]).toBe(77);
}, 120_000);

it("keeps each count it saved when it is stopped partway", async () => {
  // Every later file waits for ever, as if the script were stopped there.
  let release = () => {};
  const stopped = new Promise<void>((resolve) => { release = resolve; });
  let served = 0;
  onDownload = async () => { served += 1; if (served > 2) await stopped; };
  const child = execFile(process.execPath, ["scripts/save-page-counts.mjs", "--write"], { env: environment });
  await vi.waitFor(async () => { expect(Object.values(await counts()).filter((count) => count !== null).length).toBeGreaterThan(1); }, { timeout: 60_000, interval: 100 });
  child.kill();
  await new Promise((resolve) => child.once("exit", resolve));
  release();

  onDownload = async () => {};
  await run("--write");
  expect(await counts()).toEqual(COUNTED);
}, 120_000);

it("says it stopped, and nothing about where, when the database can't be reached", async () => {
  const real = environment.DATABASE_URL;
  environment.DATABASE_URL = "postgresql://nobody@127.0.0.1:1/none";
  const { code, out } = await run().finally(() => { environment.DATABASE_URL = real; });
  expect(code).toBe(1);
  expect(out).toContain("Stopped by an error (ECONNREFUSED)");
}, 120_000);

/** Lets the script give up sooner than it does by hand. */
const QUICK = { PAGE_COUNTS_CONNECT_TIMEOUT_MS: "1000", PAGE_COUNTS_QUERY_TIMEOUT_MS: "1000" };

/** Runs it against another address, with the short waits. */
async function runQuickly(address: string, ...args: string[]) {
  const before = environment;
  environment = { ...environment, ...QUICK, DATABASE_URL: address };
  return run(...args).finally(() => { environment = before; });
}

// A pretend database that lets the script in, answers this many of its queries
// and then hangs up, or says nothing more with the connection still open. With
// -1 it doesn't even let the script in.
it.each([
  ["drops", 0], ["drops", 1], ["goes quiet", -1], ["goes quiet", 0], ["goes quiet", 1],
])("says only that it stopped when the connection %s after %i answers", async (end, answers) => {
  const message = (type: string, body: Buffer) => {
    const head = Buffer.alloc(5);
    head.write(type);
    head.writeInt32BE(body.length + 4, 1);
    return Buffer.concat([head, body]);
  };
  const ready = (state: string) => message("Z", Buffer.from(state));
  let connections = 0;
  const sockets: Socket[] = [];
  const server = createSocketServer((socket) => {
    connections += 1;
    sockets.push(socket);
    let received = 0;
    socket.on("error", () => {});
    socket.on("data", () => {
      received += 1;
      if (answers < 0) return;
      if (received === 1) socket.write(Buffer.concat([message("R", Buffer.alloc(4)), ready("I")]));
      else if (received <= answers + 1) socket.write(Buffer.concat([message("C", Buffer.from("BEGIN\0")), ready("T")]));
      else if (end === "drops") socket.destroy();
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { code, out } = await runQuickly(
    `postgresql://nobody@127.0.0.1:${(server.address() as AddressInfo).port}/none?sslmode=disable`,
  ).finally(() => {
    for (const socket of sockets) socket.destroy();
    server.close();
  });

  expect(connections).toBe(1);
  expect(code).toBe(1);
  expect(out).toMatch(/^DRY RUN: nothing will be changed\. Pass --write to save the counts\.\n\nStopped by an error \((no code|[A-Z]+)\)\. Counts saved before it are kept; run this again\.\n$/);
}, 120_000);

it("ends, and says what to run again, when the connection goes quiet while saving", async () => {
  // Passes everything on to the database until the first count is to be saved.
  const sockets: Socket[] = [];
  const target = new URL(environment.DATABASE_URL!);
  const proxy = createSocketServer((socket) => {
    const onward = connect(Number(target.port), target.hostname);
    let quiet = false;
    sockets.push(socket, onward);
    for (const end of [socket, onward]) end.on("error", () => {});
    socket.on("data", (data) => {
      quiet ||= data.includes("UPDATE");
      if (!quiet) onward.write(data);
    });
    onward.on("data", (data) => { if (!quiet) socket.write(data); });
  });
  await new Promise<void>((resolve) => proxy.listen(0, "127.0.0.1", resolve));
  const { code, out } = await runQuickly(
    `postgresql://postgres@127.0.0.1:${(proxy.address() as AddressInfo).port}/postgres?sslmode=disable`, "--write",
  ).finally(() => {
    for (const socket of sockets) socket.destroy();
    proxy.close();
  });

  expect(out).toContain("Saved: 0\nCounted by the app or removed meanwhile: 0\nNot saved, run this again: 3\n");
  expect(out).toContain("A chat message:");
  expect(code).toBe(1);
  expect(Object.values(await counts()).filter((count) => count !== null)).toEqual([9]);
}, 120_000);
