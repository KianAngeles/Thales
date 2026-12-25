import { execFile } from "node:child_process";
import dns from "node:dns";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { inspect } from "node:util";
import { Client } from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { databaseConnection, prismaAddress } from "@/src/lib/db/connection.mjs";
import { createPool } from "@/src/lib/db/pool";
import { createAuthority, startDatabaseServer, startPostgres } from "@/test/support/tls-database";

// Real encrypted servers with a real Postgres behind them. `db.example.test`
// is made to lead here, so the app sees a server that isn't this computer.

const HOST = "db.example.test";
const SECRETS = [HOST, "someone", "hunter2", "127.0.0.1", "other.test"];
const REPOSITORY = path.resolve(__dirname, "..");

const NOT_TRUSTED = "The database connection was refused: the server's certificate could not be trusted.";
const WRONG_NAME = "The database connection was refused: the server's certificate is for another name.";
const NOT_ENCRYPTED = "The database connection was refused: the server did not offer encryption.";
const NO_CERTIFICATE = "The database certificate, certs/supabase-ca.crt, is missing or can't be read. Nothing connects without it.";

type Server = Awaited<ReturnType<typeof startDatabaseServer>>;
let postgres: Awaited<ReturnType<typeof startPostgres>>;
let servers: Record<"right" | "wrongRoot" | "wrongName" | "plain", Server>;
let folder: string;
let otherRoot: string;
let clientFiles: { cert: string; key: string };

beforeAll(async () => {
  const authority = createAuthority();
  const other = createAuthority();
  folder = mkdtempSync(path.join(tmpdir(), "thales tls "));
  mkdirSync(path.join(folder, "certs"));
  writeFileSync(path.join(folder, "certs", "supabase-ca.crt"), authority.root);
  otherRoot = path.join(folder, "other.crt");
  writeFileSync(otherRoot, other.root);
  const files = other.issue("someone");
  clientFiles = { cert: path.join(folder, "client.crt"), key: path.join(folder, "client.key") };
  writeFileSync(clientFiles.cert, files.cert);
  writeFileSync(clientFiles.key, files.key);

  postgres = await startPostgres();
  servers = {
    right: await startDatabaseServer(postgres.port, authority.issue(HOST, "localhost")),
    wrongRoot: await startDatabaseServer(postgres.port, other.issue(HOST, "localhost")),
    wrongName: await startDatabaseServer(postgres.port, authority.issue("other.test")),
    plain: await startDatabaseServer(postgres.port),
  };
}, 60_000);

afterAll(async () => {
  for (const server of Object.values(servers ?? {})) server.stop();
  await postgres?.stop();
  rmSync(folder, { recursive: true, force: true });
});

let logged: string[];

beforeEach(() => {
  for (const server of Object.values(servers)) server.seen.clear = server.seen.encrypted = "";
  for (const name of ["PGHOST", "PGSSLMODE"]) vi.stubEnv(name, undefined);
  vi.spyOn(process, "cwd").mockReturnValue(folder);
  logged = [];
  vi.spyOn(console, "error").mockImplementation((...parts) => { logged.push(parts.map((part) => typeof part === "string" ? part : inspect(part)).join(" ")); });
  const lookup = dns.lookup;
  vi.spyOn(dns, "lookup").mockImplementation(((name: string, ...rest: unknown[]) =>
    (lookup as (...all: unknown[]) => void)(name === HOST ? "127.0.0.1" : name, ...rest)) as typeof dns.lookup);
});

afterEach(() => { vi.unstubAllEnvs(); });

const address = (server: Server, query = "", host = HOST) =>
  `postgresql://someone:hunter2@${host}:${server.port}/postgres${query}`;

async function ask(connectionString: string) {
  const pool = createPool(connectionString, { max: 1 });
  try {
    return (await pool.query("SELECT 'an answer' AS said")).rows[0].said as string;
  } finally {
    await pool.end();
  }
}

const refusal = (connectionString: string) => ask(connectionString).then(
  () => { throw new Error("It connected."); },
  (error: Error) => error,
);

describe("a server that isn't this computer", () => {
  it("is reached through a checked, encrypted connection", async () => {
    await expect(ask(address(servers.right))).resolves.toBe("an answer");
    expect(servers.right.seen.encrypted).toContain("an answer");
    expect(servers.right.seen.clear).toBe("");
  });

  it.each([
    ["wrongRoot", NOT_TRUSTED],
    ["wrongName", WRONG_NAME],
    ["plain", NOT_ENCRYPTED],
  ] as const)("is refused before anything is sent to it: %s", async (server, message) => {
    const error = await refusal(address(servers[server]));

    expect(error.message).toBe(message);
    expect(logged).toEqual([`[database] ${message}`]);
    // The pool's error is what other code may log.
    for (const secret of [...SECRETS, String(servers[server].port)]) {
      expect(logged.join() + inspect(error, { depth: 9, showHidden: true })).not.toContain(secret);
    }
    expect(servers[server].seen).toEqual({ clear: "", encrypted: "" });
  });

  it("checks the number when the address has no name", async () => {
    const error = await refusal(address(servers.right, "?host=::ffff:127.0.0.1"));
    expect(error.message).toBe(WRONG_NAME);
  });

  const weaker = (): string[] => [
    ...["disable", "allow", "prefer", "require", "verify-ca", "verify-full", "no-verify"].flatMap((mode) => [
      `?sslmode=${mode}`,
      `?uselibpqcompat=true&sslmode=${mode}`,
    ]),
    ...["0", "1", "true", "false", "disable", "no-verify"].map((value) => `?ssl=${value}`),
    `?sslrootcert=${encodeURIComponent(otherRoot)}`,
    `?uselibpqcompat=true&sslmode=require&sslrootcert=${encodeURIComponent(otherRoot)}`,
    `?uselibpqcompat=true&sslmode=verify-ca&sslrootcert=${encodeURIComponent(otherRoot)}`,
    "?sslrootcert=missing.crt",
    `?sslcert=${encodeURIComponent(clientFiles.cert)}&sslkey=${encodeURIComponent(clientFiles.key)}`,
    "?sslnegotiation=direct",
    "?%73slmode=disable",
    "?ssl%6Dode=disable",
    "?ssl\tmode=disable",
    "?application_name=a b&sslmode=disable",
    "?application_name=x&ssl=0&sslmode=no-verify#note",
  ];

  it("can't be weakened by the address", async () => {
    for (const query of weaker()) {
      expect((await refusal(address(servers.wrongRoot, query))).message, query).toBe(NOT_TRUSTED);
      expect((await refusal(address(servers.plain, query))).message, query).toBe(NOT_ENCRYPTED);
      await expect(ask(address(servers.right, query)), query).resolves.toBe("an answer");
    }
    expect(servers.wrongRoot.seen).toEqual({ clear: "", encrypted: "" });
    expect(servers.plain.seen).toEqual({ clear: "", encrypted: "" });
    expect(servers.right.seen.clear).toBe("");
  }, 60_000);

  it.each([
    ["PGSSLMODE", "disable"],
    ["PGSSLMODE", "no-verify"],
    ["PGSSLROOTCERT", "missing.crt"],
    ["PGSSLNEGOTIATION", "direct"],
    ["NODE_TLS_REJECT_UNAUTHORIZED", "0"],
  ])("can't be weakened by the environment: %s=%s", async (name, value) => {
    vi.stubEnv(name, value);
    // Node warns about its own setting, which this test means to use.
    vi.spyOn(process, "emitWarning").mockImplementation(() => {});
    expect((await refusal(address(servers.wrongRoot))).message).toBe(NOT_TRUSTED);
    expect((await refusal(address(servers.wrongName))).message).toBe(WRONG_NAME);
    expect((await refusal(address(servers.plain))).message).toBe(NOT_ENCRYPTED);
  });

  it("can't be weakened by the pool's own options", async () => {
    const pool = createPool(address(servers.wrongRoot), { ssl: false });
    await expect(pool.query("SELECT 1")).rejects.toThrow(NOT_TRUSTED);
    await pool.end();
  });

  // Text that looks like a second host to one reader of the address and not to another.
  it.each([
    "?sslmode=disable#&host=localhost",
    "?ssl=0#&host=127.0.0.1",
    "?sslmode=disable&application_name=a b&ho\tst=localhost",
  ])("isn't taken for this computer because of %j", async (query) => {
    const options = databaseConnection(address(servers.plain, query));
    expect(new Client(options)).toMatchObject({ host: HOST, ssl: { rejectUnauthorized: true } });
    expect((await refusal(address(servers.plain, query))).message).toBe(NOT_ENCRYPTED);
    expect(servers.plain.seen).toEqual({ clear: "", encrypted: "" });
    await expect(ask(address(servers.right, query))).resolves.toBe("an answer");
  });

  it("keeps the rest of the address", async () => {
    const pool = createPool(address(servers.right, "?sslmode=disable&application_name=a%20%26%20b"), { max: 1 });
    const client = await pool.connect();
    expect(client).toMatchObject({ user: "someone", database: "postgres", connectionParameters: { application_name: "a & b" } });
    client.release();
    await pool.end();
  });
});

describe("which server is this computer", () => {
  it.each([
    "postgresql://u:p@localhost:5432/db",
    "postgresql://u:p@127.0.0.1/db",
    "postgresql://u:p@127.8.9.10/db",
    "postgresql://u:p@[::1]/db",
    "postgresql://u:p@db.example.test/db?host=::1",
    "postgresql://u:p@db.example.test/db?host=/var/run/postgresql",
    "postgresql://u:p@%2Fvar%2Frun%2Fpostgresql/db",
    "socket:/var/run/postgresql?db=db",
    "/var/run/postgresql db",
    "postgresql:///db",
  ])("leaves %s as it is", (local) => {
    expect(databaseConnection(local)).toMatchObject({ connectionString: local });
    expect(databaseConnection(local).ssl).toBeUndefined();
  });

  it.each([
    "postgresql://u:p@db.example.test/db",
    "postgresql://u:p@localhost/db?host=db.example.test",
    "postgresql://u:p@localhost/db?host=localhost&host=db.example.test",
    "postgresql://u:p@/db?host=db.example.test",
    "postgresql://u:p@localhost.example.test/db",
    "postgresql://u:p@127.0.0.1.example.test/db",
    "postgresql://u:p@localhost,db.example.test/db",
    "postgresql://u:p@10.0.0.1/db",
    "postgresql://u:p@0.0.0.0/db",
    "postgresql://u:p@[2001:db8::1]/db",
    "postgresql://u:p@x/db?host=::ffff:10.0.0.1",
    "postgresql://u:p@x/db?host=//server/pipe/postgres",
    "postgresql://u:p@x/db?host=/%5Cserver/pipe/postgres",
  ])("encrypts and checks %s", (remote) => {
    expect(databaseConnection(remote).ssl).toMatchObject({ rejectUnauthorized: true });
  });

  it("drops encryption settings from a local address too, so what is judged is what is used", () => {
    const options = databaseConnection("postgresql://u:p@localhost/db?sslmode=disable&application_name=x");
    expect(options.connectionString).toBe("postgresql://u:p@localhost/db?application_name=x");
    expect(new Client(options)).toMatchObject({ host: "localhost", ssl: false });
  });

  it("goes by PGHOST when the address names no server", () => {
    vi.stubEnv("PGHOST", HOST);
    expect(databaseConnection("postgresql:///db").ssl).toMatchObject({ rejectUnauthorized: true });
    expect(databaseConnection("postgresql://localhost/db").ssl).toBeUndefined();
  });

  it("still opens a local database without encryption", async () => {
    await expect(ask(address(servers.plain, "", "127.0.0.1"))).resolves.toBe("an answer");
    await expect(ask(address(servers.plain, "?sslmode=disable", "localhost"))).resolves.toBe("an answer");
    expect(logged).toEqual([]);
  });
});

describe("the certificate file", () => {
  it.each([["missing", null], ["empty", ""], ["damaged", "-----BEGIN CERTIFICATE-----\nnot one\n-----END CERTIFICATE-----"]])(
    "stops everything when it is %s", (_, content) => {
      const empty = mkdtempSync(path.join(tmpdir(), "thales-no-cert-"));
      if (content !== null) {
        mkdirSync(path.join(empty, "certs"));
        writeFileSync(path.join(empty, "certs", "supabase-ca.crt"), content);
      }
      vi.mocked(process.cwd).mockReturnValue(empty);
      expect(() => createPool(address(servers.right))).toThrow(NO_CERTIFICATE);
      expect(() => prismaAddress(address(servers.right))).toThrow(NO_CERTIFICATE);
      expect(() => createPool("postgresql://localhost/db")).not.toThrow();
      rmSync(empty, { recursive: true });
    });
});

/** Runs a program to its end, with only the environment given. */
const run = (args: string[], env: Record<string, string>, input = "") =>
  new Promise<{ code: number; output: string }>((done) => {
    const child = execFile(process.execPath, args, {
      cwd: folder,
      env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, NO_COLOR: "1", ...env } as unknown as NodeJS.ProcessEnv,
    }, (error, stdout, stderr) => done({ code: error ? Number(error.code) : 0, output: stdout + stderr }));
    child.stdin?.end(input);
  });

describe("the scripts", () => {
  const leadHere = `data:text/javascript,${encodeURIComponent(`
    import dns from "node:dns";
    const lookup = dns.lookup;
    dns.lookup = (name, ...rest) => lookup(name === "${HOST}" ? "127.0.0.1" : name, ...rest);
  `)}`;
  const script = (name: string, server: Server) => run(["--import", leadHere, path.join(REPOSITORY, "scripts", name)], {
    DATABASE_URL: address(server, "?sslmode=disable"),
    NEXT_PUBLIC_SUPABASE_URL: "https://example.test",
    SUPABASE_SERVICE_ROLE_KEY: "none",
  });

  it.each(["cleanup-orphan-documents.mjs", "dedupe-documents.mjs", "estimate-accuracy.mjs", "flags-report.mjs"])(
    "%s encrypts and checks too", async (name) => {
      const [, ...refused] = await Promise.all([
        script(name, servers.right),
        script(name, servers.wrongRoot),
        script(name, servers.wrongName),
        script(name, servers.plain),
      ]);

      // The empty database has no tables, so getting as far as asking is enough.
      expect(servers.right.seen.encrypted).toContain("SELECT");
      expect(servers.right.seen.clear).toBe("");
      for (const { code, output } of refused) {
        expect(code).toBe(1);
        for (const secret of SECRETS) expect(output).not.toContain(secret);
      }
      for (const server of [servers.wrongRoot, servers.wrongName, servers.plain]) {
        expect(server.seen).toEqual({ clear: "", encrypted: "" });
      }
    }, 60_000);
});

describe("the Prisma command line", () => {
  it.each(["DIRECT_URL", "DATABASE_URL"])("is told to check the server in %s", async (name) => {
    vi.stubEnv("DIRECT_URL", "");
    vi.stubEnv(name, address(servers.right, "?sslmode=disable&sslaccept=accept_invalid_certs&sslidentity=x&schema=public"));
    vi.resetModules();
    const { default: config } = await import("@/prisma.config");

    expect(Object.fromEntries(new URL(config.datasource!.url!).searchParams)).toEqual({
      schema: "public",
      sslmode: "require",
      sslaccept: "strict",
      sslcert: path.join(folder, "certs", "supabase-ca.crt"),
      sslrootcert: "system",
    });
  });

  it("leaves a local database, or none, alone", () => {
    for (const local of [undefined, "postgresql://u:p@localhost/db", "postgresql://u:p@[::1]/db", "postgresql://u:p@localhost/db?host=/tmp"]) {
      expect(prismaAddress(local)).toBe(local);
    }
    expect(prismaAddress("postgresql://u:p@localhost/db?host=db.example.test")).toContain("sslaccept=strict");
  });

  it("gives Prisma only what was judged", () => {
    // Studio's driver looks for a list of hosts past the "#".
    expect(prismaAddress("postgresql://localhost#@one.example.test,db.example.test/db")).toBe("postgresql://localhost");
    expect(prismaAddress("postgresql://u:p@localhost/db?ho\tst=localhost#&host=db.example.test")).toBe("postgresql://u:p@localhost/db?host=localhost");
    expect(prismaAddress(`postgresql://u:p@${HOST}/db?sslmode=disable#&host=localhost`)).toMatch(/sslaccept=strict.*sslrootcert=system$/);
  });

  // The second kind can carry another address inside its key.
  it.each(["postgresql://someone:hunter2@:x/", "prisma+postgres://localhost:51213/?api_key=hunter2"])(
    "refuses an address it can't judge, without repeating it", (unreadable) => {
      expect(() => prismaAddress(unreadable)).toThrow(/^The database address can't be read\.$/);
    });

  it("refuses the wrong certificate, the wrong name and no encryption", async () => {
    // Its engine is a separate program, so the address is made for the test
    // name and then pointed at this computer.
    const migrate = async (server: Server) => {
      const config = path.join(folder, `prisma-${server.port}.config.mjs`);
      const url = prismaAddress(address(server, "?sslmode=disable"))!.replace(HOST, "localhost");
      writeFileSync(config, `export default ${JSON.stringify({ schema: path.join(REPOSITORY, "prisma/schema.prisma"), datasource: { url } })};`);
      return run([path.join(REPOSITORY, "node_modules/prisma/build/index.js"), "db", "execute", "--stdin", "--config", config],
        { CHECKPOINT_DISABLE: "1" }, "SELECT 'an answer';");
    };
    const [right, ...refused] = await Promise.all([servers.right, servers.wrongRoot, servers.wrongName, servers.plain].map(migrate));

    expect(right.output).toContain("executed successfully");
    expect(servers.right.seen.encrypted).toContain("an answer");
    for (const { code, output } of refused) {
      expect(code).toBe(1);
      expect(output).toContain("Error opening a TLS connection");
      for (const secret of [...SECRETS, "localhost"]) expect(output).not.toContain(secret);
    }
    for (const server of [servers.wrongRoot, servers.wrongName, servers.plain]) {
      expect(server.seen).toEqual({ clear: "", encrypted: "" });
    }
  }, 60_000);
});

it("ships the certificate with every page and route", async () => {
  const { default: config } = await import("@/next.config");
  expect(config.outputFileTracingIncludes).toMatchObject({ "/*": ["./certs/supabase-ca.crt"] });
  expect(readFileSync(path.join(REPOSITORY, "certs/supabase-ca.crt"), "utf8")).toMatch(/^-----BEGIN CERTIFICATE-----/);
});
