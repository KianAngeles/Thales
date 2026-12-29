/**
 * Counts the pages of PDFs saved before Thales counted them, so their prices
 * use the real pages instead of a guess from the file size.
 *
 * Opens every stored PDF without a count and says how many there are and what
 * would happen to the prices. Prints numbers only. Changes nothing unless run
 * with --write, which fills in empty counts one document at a time and can be
 * stopped and run again.
 *
 *   npm run save:page-counts
 *   npm run save:page-counts -- --write
 *
 * The reader and the price rules are the app's own files, loaded as they are
 * by the Vite that vitest already uses, so they can't differ from the app's.
 */
import { fileURLToPath } from "node:url";
import { createClient } from "@supabase/supabase-js";
import { Pool } from "pg";
import { createViteServer } from "vitest/node";
import { databaseConnection } from "../src/lib/db/connection.mjs";

const write = process.argv.includes("--write");
const DOWNLOADS_AT_ONCE = 3;
const DOWNLOAD_TIMEOUT_MS = 60_000;
const CLOSE_TIMEOUT_MS = 5_000;
// A connection can go quiet without closing. The longest wait is for reading the
// text of every PDF without a count. The tests set shorter ones.
const CONNECT_TIMEOUT_MS = Number(process.env.PAGE_COUNTS_CONNECT_TIMEOUT_MS) || 30_000;
const QUERY_TIMEOUT_MS = Number(process.env.PAGE_COUNTS_QUERY_TIMEOUT_MS) || 180_000;

const print = (line = "") => process.stdout.write(`${line}\n`);
// The app's files and the PDF reader can log a name or an address. This prints
// numbers only, so nothing but `print` gets out.
for (const level of ["log", "info", "warn", "error", "debug"]) console[level] = () => {};

/** Ends the script. The message can hold an address, so only the error's code is shown. */
let stopping = false;
function stop(error) {
  if (stopping) return;
  stopping = true;
  const code = String(error?.code ?? "");
  // Not left to end by itself: a dropped connection can keep it open for ever.
  process.stdout.write(
    `Stopped by an error (${/^\w{1,40}$/.test(code) ? code : "no code"}). Counts saved before it are kept; run this again.\n`,
    () => process.exit(1),
  );
}
// Node's own report of an error nobody caught is full of paths.
process.on("uncaughtException", stop);
process.on("unhandledRejection", stop);

async function openApp() {
  const root = fileURLToPath(new URL("..", import.meta.url));
  // What Next.js puts in place of the marker on the server.
  const marker = fileURLToPath(new URL("../node_modules/server-only/empty.js", import.meta.url));
  const vite = await createViteServer({
    root,
    configFile: false,
    envFile: false,
    appType: "custom",
    logLevel: "silent",
    resolve: { tsconfigPaths: true, alias: { "server-only": marker } },
    server: { middlewareMode: true, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true, include: [] },
  });
  const load = (path) => vite.ssrLoadModule(path);
  const [reader, estimates, chat, grounding, budget] = await Promise.all([
    load("/src/lib/pdf/extraction.ts"),
    load("/src/features/usage/domain/estimates.ts"),
    load("/src/features/usage/domain/chat-message-price.ts"),
    load("/src/lib/ai/grounding/fallback.ts"),
    load("/src/lib/ai/grounding/budget.ts"),
  ]);

  return { ...reader, ...estimates, ...chat, ...grounding, ...budget, close: () => vite.close() };
}

/**
 * Every stored PDF without a count, and how many have one. One connection, one
 * transaction the database itself keeps read-only.
 */
async function readDocuments(pool, maxChars) {
  const client = await pool.connect();
  let dropped;
  // The pool only listens while a client is idle. The query in progress fails too.
  client.on("error", (error) => { dropped = error; });

  try {
    await client.query("begin read only");
    const stored = `coalesce(d."storageBucket", '') <> '' AND coalesce(d."storagePath", '') <> ''`;
    const { rows: [{ counted }] } = await client.query(
      `SELECT count(*)::int AS "counted" FROM "Document" d WHERE ${stored} AND d."pageCount" IS NOT NULL`,
    );
    const { rows: missing } = await client.query(
      // No text past the cap is ever sent or priced.
      `SELECT d."id", d."title", d."content", left(d."extractedText", $1::int) AS "extractedText",
         d."extractionStatus", d."storageBucket", d."storagePath", d."fileSizeBytes", d."pageCount", s."content" AS "summary"
       FROM "Document" d LEFT JOIN "Summary" s ON s."documentId" = d."id"
       WHERE ${stored} AND d."pageCount" IS NULL
       ORDER BY d."createdAt", d."id"`,
      [maxChars],
    );

    return { counted, missing };
  } finally {
    // Neither may hide the error that brought us here. A connection that can't
    // be rolled back is closed, which rolls it back.
    await client.query({ text: "rollback", query_timeout: CLOSE_TIMEOUT_MS }).catch((error) => { dropped ??= error; });
    client.release(dropped);
  }
}

/** The two prices the document page shows for this row. */
function pricesOf(app, document) {
  const row = { ...document, hasPdf: true };

  return {
    summary: app.estimateSummary(app.storedSourceSize(row)).credits,
    message: app.chatMessagePrice({
      provider: app.chatMessageProvider() ?? "GEMINI",
      historyChars: 0,
      document: app.storedChatDocumentSize({
        ...row,
        title: row.title.length,
        notes: row.content.length,
        summary: row.summary?.length ?? 0,
        extractedText: row.extractedText?.length ?? 0,
      }),
    }),
  };
}

function printChanges(name, changes) {
  const sorted = changes.toSorted((a, b) => a - b);
  const signed = (change) => (change > 0 ? `+${change}` : String(change));

  print(`${name}: ${changes.filter((change) => change > 0).length} go up, ${changes.filter((change) => change < 0).length} go down, ${changes.filter((change) => change === 0).length} stay the same`);
  if (sorted.length > 0) {
    print(`  change in credits: smallest ${signed(sorted[0])}, middle ${signed(sorted[Math.floor((sorted.length - 1) / 2)])}, largest ${signed(sorted.at(-1))}`);
  }
}

async function main() {
  const { DATABASE_URL, NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY } = process.env;

  if (!DATABASE_URL || !NEXT_PUBLIC_SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
    print("This needs DATABASE_URL, NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY. Nothing was changed.");
    process.exitCode = 1;
    return;
  }

  const pool = new Pool({
    ...databaseConnection(DATABASE_URL), max: 1,
    connectionTimeoutMillis: CONNECT_TIMEOUT_MS, query_timeout: QUERY_TIMEOUT_MS,
  });
  // A connection dropped while files are downloading is opened again when needed.
  pool.on("error", () => {});
  const { storage } = createClient(NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: (url, options) => fetch(url, { ...options, signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS) }) },
  });
  let app;

  try {
    app = await openApp();
    print(write ? "WRITING: empty page counts will be filled in.\n" : "DRY RUN: nothing will be changed. Pass --write to save the counts.\n");

    const { counted, missing } = await readDocuments(pool, app.maxGroundingChars);
    const tally = { saved: 0, filledMeanwhile: 0, notSaved: 0, notDownloaded: 0, notOpened: 0 };
    const changes = { summary: [], message: [] };

    print(`Stored PDFs: ${counted + missing.length}`);
    print(`Already have a count: ${counted}`);

    await app.mapWithConcurrency(missing, DOWNLOADS_AT_ONCE, async (document) => {
      const bytes = await storage.from(document.storageBucket).download(document.storagePath)
        .then(async ({ data }) => data && new Uint8Array(await data.arrayBuffer()), () => null);

      if (!bytes) {
        tally.notDownloaded += 1;
        return;
      }

      const pageCount = await app.countPdfPages(bytes);

      if (pageCount === null) {
        tally.notOpened += 1;
        return;
      }

      const before = pricesOf(app, document);
      const after = pricesOf(app, { ...document, pageCount });
      changes.summary.push(after.summary - before.summary);
      changes.message.push(after.message - before.message);

      if (write) {
        // By itself, so stopping halfway keeps what is done. `updatedAt` isn't
        // touched: the Library is sorted by it.
        await pool.query(`UPDATE "Document" SET "pageCount" = $1 WHERE "id" = $2 AND "pageCount" IS NULL`, [pageCount, document.id])
          .then(({ rowCount }) => { tally[rowCount ? "saved" : "filledMeanwhile"] += 1; }, () => { tally.notSaved += 1; });
      }
    });

    print(`${write ? "Counted now" : "Would get one"}: ${changes.summary.length}`);
    print(`Can't be opened: ${tally.notOpened}`);
    print(`Missing in storage, or not downloaded: ${tally.notDownloaded}`);
    if (write) {
      print(`Saved: ${tally.saved}`);
      print(`Counted by the app or removed meanwhile: ${tally.filledMeanwhile}`);
      print(`Not saved, run this again: ${tally.notSaved}`);
      if (tally.notSaved > 0) process.exitCode = 1;
    }
    print("\nPrices with the real pages, compared with today's guess from the file size:");
    printChanges("A summary", changes.summary);
    printChanges("A chat message", changes.message);
  } finally {
    // Closing waits for the other side, so a connection that went quiet can't hold it up.
    await Promise.race([
      Promise.allSettled([pool.end(), app?.close()]),
      new Promise((resolve) => { setTimeout(resolve, CLOSE_TIMEOUT_MS).unref(); }),
    ]);
  }
}

// It ends by itself, unless a connection that went quiet is still open.
main().then(() => { setTimeout(() => process.exit(), CLOSE_TIMEOUT_MS).unref(); }, stop);
