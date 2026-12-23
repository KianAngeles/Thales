import type { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import type { PrismaClient } from "@prisma/client";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createDatabase } from "./support/database";

// Who may use Thales, against the real schema in memory. The settings are read
// for real: each load sets them and imports the modules again.

let db: PGlite;
let server: PGLiteSocketServer;
let databaseUrl: string;
let prisma: PrismaClient;

type Settings = { INVITE_ONLY?: string; OWNER_EMAIL?: string; NODE_ENV?: string };

async function load({ INVITE_ONLY, OWNER_EMAIL, NODE_ENV = "test" }: Settings = {}) {
  // Both settings are always stubbed, so a local .env can't change a result.
  vi.stubEnv("DATABASE_URL", databaseUrl);
  vi.stubEnv("INVITE_ONLY", INVITE_ONLY);
  vi.stubEnv("OWNER_EMAIL", OWNER_EMAIL);
  vi.stubEnv("NODE_ENV", NODE_ENV);
  vi.resetModules();
  return import("@/src/server/auth/access");
}

beforeAll(async () => {
  db = await createDatabase();
  server = new PGLiteSocketServer({ db, port: 0, host: "127.0.0.1", maxConnections: 20 });
  await server.start();
  databaseUrl = `postgresql://postgres@${server.getServerConn()}/postgres?sslmode=disable`;
  // One client for every load: it's kept on globalThis outside production.
  vi.stubEnv("DATABASE_URL", databaseUrl);
  ({ prisma } = await import("@/src/lib/db/client"));
}, 60_000);

afterAll(async () => {
  vi.unstubAllEnvs();
  await (globalThis as { pgPool?: { end(): Promise<void> } }).pgPool?.end();
  await server?.stop();
  await db?.close();
});

let errors: string[];

beforeEach(async () => {
  errors = [];
  vi.spyOn(console, "error").mockImplementation((...parts) => { errors.push(JSON.stringify(parts)); });
  delete (globalThis as { ownerEmailMissingLogged?: boolean }).ownerEmailMissingLogged;
  await db.exec('TRUNCATE "InvitedEmail"');
});

afterEach(() => { vi.unstubAllEnvs(); });

const invite = (email: string) => prisma.invitedEmail.create({ data: { email } });

/** Any read of the list fails while this runs. */
async function withoutTheList(work: () => Promise<void>) {
  await db.exec('ALTER TABLE "InvitedEmail" RENAME TO "Hidden"');
  try {
    await work();
  } finally {
    await db.exec('ALTER TABLE "Hidden" RENAME TO "InvitedEmail"');
  }
}

describe("INVITE_ONLY", () => {
  it.each([undefined, "", "   "])("set to %j is on in production and off otherwise", async (value) => {
    expect((await load({ INVITE_ONLY: value, NODE_ENV: "production" })).isInviteOnly()).toBe(true);
    expect((await load({ INVITE_ONLY: value, NODE_ENV: "development" })).isInviteOnly()).toBe(false);
    expect((await load({ INVITE_ONLY: value })).isInviteOnly()).toBe(false);
  });

  it.each(["false", "FALSE", " False "])("set to %j is off everywhere", async (value) => {
    for (const NODE_ENV of ["production", "development"]) {
      expect((await load({ INVITE_ONLY: value, NODE_ENV })).isInviteOnly()).toBe(false);
    }
  });

  it.each(["true", "0", "off", "no", "fasle", "\"false\""])("set to %j is on everywhere", async (value) => {
    for (const NODE_ENV of ["production", "development"]) {
      expect((await load({ INVITE_ONLY: value, NODE_ENV })).isInviteOnly()).toBe(true);
    }
  });
});

describe("the owner", () => {
  it("is matched whatever the case and spaces, on both sides", async () => {
    const access = await load({ OWNER_EMAIL: "  Owner@Example.com " });

    expect(access.isOwnerEmail("owner@example.com")).toBe(true);
    expect(access.isOwnerEmail(" OWNER@EXAMPLE.COM ")).toBe(true);
    expect(access.isOwnerEmail("other@example.com")).toBe(false);
    for (const nobody of ["", null, undefined]) expect(access.isOwnerEmail(nobody)).toBe(false);
  });

  it("gets in with an empty list, without the list being read", async () => {
    const access = await load({ INVITE_ONLY: "true", OWNER_EMAIL: "owner@example.com" });

    await withoutTheList(async () => {
      await expect(access.mayUseThales(" Owner@example.com")).resolves.toBe(true);
    });
    expect(errors).toEqual([]);
  });

  it.each([undefined, "", "  "])("is nobody when OWNER_EMAIL is %j", async (value) => {
    const access = await load({ INVITE_ONLY: "true", OWNER_EMAIL: value });

    for (const email of ["owner@example.com", "", "  ", null, undefined]) {
      expect(access.isOwnerEmail(email)).toBe(false);
    }
    await expect(access.mayUseThales("")).resolves.toBe(false);
  });

  it("is nobody when OWNER_EMAIL isn't an email, and nothing breaks", async () => {
    const access = await load({ INVITE_ONLY: "true", OWNER_EMAIL: "not an email" });
    await invite("sam@example.com");

    await expect(access.mayUseThales("owner@example.com")).resolves.toBe(false);
    await expect(access.mayUseThales("sam@example.com")).resolves.toBe(true);
  });
});

describe("mayUseThales", () => {
  const on = { INVITE_ONLY: "true", OWNER_EMAIL: "owner@example.com" };

  it("lets in an invited email written another way, and nobody else", async () => {
    const access = await load(on);
    await invite("sam@example.com");

    await expect(access.mayUseThales(" Sam@Example.COM ")).resolves.toBe(true);
    await expect(access.mayUseThales("lee@example.com")).resolves.toBe(false);
    await expect(access.mayUseThales("sa_@example.com")).resolves.toBe(false);
    await expect(access.mayUseThales("%")).resolves.toBe(false);
  });

  it("lets anyone in while the switch is off, without reading the list", async () => {
    const access = await load({ INVITE_ONLY: "false" });

    await withoutTheList(async () => {
      await expect(access.mayUseThales("anyone@example.com")).resolves.toBe(true);
    });
    expect(errors).toEqual([]);
  });

  it("throws when the list can't be read", async () => {
    const access = await load(on);
    await invite("sam@example.com");

    await withoutTheList(async () => {
      await expect(access.mayUseThales("sam@example.com")).rejects.toThrow();
    });
  });

  it("without OWNER_EMAIL, lets in invited emails only and logs one error per process", async () => {
    const first = await load({ INVITE_ONLY: "true" });
    await invite("sam@example.com");

    await expect(first.mayUseThales("sam@example.com")).resolves.toBe(true);
    await expect(first.mayUseThales("lee@example.com")).resolves.toBe(false);
    // Another copy of the module in the same process, as Next's bundles can make.
    const second = await load({ INVITE_ONLY: "true" });
    await expect(second.mayUseThales("lee@example.com")).resolves.toBe(false);

    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain("OWNER_EMAIL");
    expect(errors[0]).not.toContain("@example.com");
  });
});

it("turns on row level security for the list", async () => {
  const { rows } = await db.query<{ relrowsecurity: boolean }>(
    `SELECT relrowsecurity FROM pg_class WHERE oid = '"InvitedEmail"'::regclass`,
  );
  expect(rows).toEqual([{ relrowsecurity: true }]);
});
