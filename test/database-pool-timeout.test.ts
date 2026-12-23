import { connect, createServer, type Server, type Socket } from "node:net";
import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, expect, it } from "vitest";
import { createPool } from "@/src/lib/db/pool";

// A query that hangs inside a transaction, then finishes late. The driver gives
// up on it but does not cancel it, and the ROLLBACK is dropped behind it. If
// that connection went back to the pool, its transaction would still be open,
// and later saves on it would report success and never be kept.

let db: PGlite;
let server: PGLiteSocketServer;
let proxy: Server;
let pool: ReturnType<typeof createPool>;
let prisma: PrismaClient;

beforeAll(async () => {
  db = new PGlite();
  await db.exec('CREATE TABLE "RateLimitBucket" ("id" TEXT PRIMARY KEY, "key" TEXT, "windowStart" TIMESTAMP(3), "count" INT DEFAULT 0, "createdAt" TIMESTAMP(3) DEFAULT now())');
  server = new PGLiteSocketServer({ db, port: 0, host: "127.0.0.1", maxConnections: 10 });
  await server.start();
  const [host, port] = server.getServerConn().split(":");

  // Holds back a statement that mentions "stuck", and all after it, for a while.
  proxy = createServer((client: Socket) => {
    const upstream = connect(Number(port), host);
    let held: Buffer[] | null = null;
    client.on("data", (data: Buffer) => {
      if (!held && data.includes("stuck")) {
        held = [];
        setTimeout(() => { for (const part of held!) if (!upstream.destroyed) upstream.write(part); held = null; }, 900);
      }
      if (held) held.push(data); else upstream.write(data);
    });
    upstream.on("data", (data) => { if (!client.destroyed) client.write(data); });
    client.on("close", () => { held = held && []; upstream.destroy(); });
    upstream.on("close", () => client.destroy());
    client.on("error", () => {});
    upstream.on("error", () => {});
  });
  await new Promise<void>((done) => proxy.listen(0, "127.0.0.1", done));
  const address = proxy.address() as { port: number };

  pool = createPool(`postgresql://postgres@127.0.0.1:${address.port}/postgres?sslmode=disable`, { max: 1, query_timeout: 300 });
  prisma = new PrismaClient({ adapter: new PrismaPg(pool) });
}, 60_000);

afterAll(async () => { await pool?.end().catch(() => {}); proxy?.close(); await server?.stop(); await db?.close(); });

const bucket = (key: string) => ({ data: { id: key, key, windowStart: new Date() } });

it("keeps later saves after a query times out inside a transaction", async () => {
  await expect(prisma.$transaction(async (tx) => {
    await tx.rateLimitBucket.create(bucket("first"));
    await tx.rateLimitBucket.create(bucket("stuck"));
  }, { timeout: 200 })).rejects.toThrow();
  await new Promise((done) => setTimeout(done, 1_200));

  await prisma.rateLimitBucket.create(bucket("later"));
  await pool.end();
  await new Promise((done) => setTimeout(done, 200));

  const { rows } = await db.query<{ id: string }>('SELECT "id" FROM "RateLimitBucket" ORDER BY 1');
  expect(rows.map((row) => row.id)).toEqual(["later"]);
}, 20_000);
