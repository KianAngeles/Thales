import type { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import { NextRequest } from "next/server";
import { isValidElement, type ReactNode } from "react";
import type { PrismaClient } from "@prisma/client";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { AGREEMENT_VERSION } from "@/src/features/legal/domain/agreement";
import { createDatabase } from "./support/database";

// Problem reports: what is checked, what is saved, the one email that follows,
// and the cleanup. The schema and the hourly limit are the real ones, in
// memory. Sign-in and Cloudflare are doubles: no email can leave from here.

vi.setConfig({ testTimeout: 20_000 });

const mocks = vi.hoisted(() => ({
  databaseUrl: "",
  user: "sam",
  inviteOnly: "false",
  settings: {} as Record<string, string | undefined>,
  inRequest: true,
  later: [] as (() => unknown)[],
}));

vi.mock("@/src/lib/config/env", () => ({
  isProduction: false,
  env: {
    get databaseUrl() { return mocks.databaseUrl; },
    get inviteOnly() { return mocks.inviteOnly; },
    ownerEmail: "owner@example.test",
    rateLimitHmacKey: "x".repeat(32),
    get cloudflareAccountId() { return mocks.settings.cloudflareAccountId; },
    get cloudflareEmailToken() { return mocks.settings.cloudflareEmailToken; },
    get reportFromEmail() { return mocks.settings.reportFromEmail; },
    get reportToEmail() { return mocks.settings.reportToEmail; },
  },
}));
vi.mock("@/src/lib/config/public-env", () => ({ publicEnv: {}, supabaseUrl: "http://supabase.test", supabaseAnonKey: "anon" }));
vi.mock("next/server", async (original) => ({
  ...await original<typeof import("next/server")>(),
  after: (work: () => unknown) => {
    if (!mocks.inRequest) throw new Error("`after` was called outside a request scope.");
    mocks.later.push(work);
  },
}));
vi.mock("next/navigation", () => ({ redirect: (url: string) => { throw new Error(`redirect ${url}`); } }));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
const supabase = vi.hoisted(() => () => ({
  auth: { getUser: async () => ({ data: { user: mocks.user ? { id: `${mocks.user}-auth`, email: `${mocks.user}@example.test`, identities: [] } : null }, error: null }) },
}));
vi.mock("@/src/lib/supabase/server", () => ({ createServerSupabaseClient: async () => supabase() }));
vi.mock("@/src/lib/supabase/route-handler", async (original) => ({
  ...await original<typeof import("@/src/lib/supabase/route-handler")>(),
  createRouteHandlerSupabaseClient: (_request: unknown, response: { cookies: { set(name: string, value: string): void } }) => {
    // As when the session is renewed during the request.
    response.cookies.set("session", "renewed");
    return supabase();
  },
}));

const NOW = new Date("2026-12-31T07:40:00Z");
const DAY = 24 * 60 * 60_000;
const ACCOUNT = "account-id-1234";
const TOKEN = "secret-token-5678";
const SETTINGS = { cloudflareAccountId: ACCOUNT, cloudflareEmailToken: TOKEN, reportFromEmail: "reports@example.test", reportToEmail: "kian@example.test" };
const SEND = `https://api.cloudflare.com/client/v4/accounts/${ACCOUNT}/email/sending/send`;
const WORDS = "The quiz froze on question three.";
const NOT_SENT = "Could not send your report. Try again in a moment.";

let db: PGlite;
let server: PGLiteSocketServer;
let prisma: PrismaClient;
let logged: string[];
let unexpected: string[];
let sent: { url: string; init: RequestInit }[];
/** Cloudflare's answer. Without one, any request fails the test. */
let cloudflare: undefined | ((init: RequestInit) => Response | Promise<Response>);

const answer = (body: unknown, status = 200) => Response.json(body, { status });
const accepted = (result: object = {}) => answer({ success: true, errors: [], result: { delivered: ["kian@example.test"], queued: [], permanent_bounces: [], ...result } });
const refused = (status: number, code: number) =>
  answer({ success: false, errors: [{ code, message: `No: ${TOKEN} ${ACCOUNT} kian@example.test ${WORDS}` }], result: null }, status);

beforeAll(async () => {
  db = await createDatabase();
  server = new PGLiteSocketServer({ db, port: 0, host: "127.0.0.1", maxConnections: 20 });
  await server.start();
  mocks.databaseUrl = `postgresql://postgres@${server.getServerConn()}/postgres?sslmode=disable`;
  ({ prisma } = await import("@/src/lib/db/client"));
}, 60_000);

afterAll(async () => {
  await (globalThis as { pgPool?: { end(): Promise<void> } }).pgPool?.end();
  await server?.stop();
  await db?.close();
});

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: NOW });
  Object.assign(mocks, { user: "sam", inviteOnly: "false", settings: { ...SETTINGS }, inRequest: true, later: [] });
  delete (globalThis as { nextReportSweepAt?: number }).nextReportSweepAt;
  logged = [];
  unexpected = [];
  sent = [];
  cloudflare = undefined;
  for (const level of ["log", "info", "warn", "error"] as const) {
    vi.spyOn(console, level).mockImplementation((...parts) => { logged.push(parts.map(String).join(" ") + JSON.stringify(parts)); });
  }
  vi.stubGlobal("fetch", async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = input instanceof Request ? input.url : String(input);
    if (url !== SEND || !cloudflare) {
      unexpected.push(url);
      throw new Error("no request was expected");
    }
    sent.push({ url, init });
    return cloudflare(init);
  });
  await db.exec('TRUNCATE "User", "InvitedEmail", "RateLimitBucket" CASCADE');
  await prisma.user.createMany({ data: ["sam", "lee"].map((id) => ({ id, authUserId: `${id}-auth`, email: `${id}@example.test`, agreedVersion: AGREEMENT_VERSION, timeZone: "Asia/Manila" })) });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  expect(unexpected).toEqual([]);
});

/** The request itself, whose body and type can be anything. */
const post = async (body: BodyInit | undefined, type: string | null = "application/json") => {
  const { POST } = await import("@/app/api/reports/route");
  const request = new NextRequest("http://localhost/api/reports", { method: "POST", body });
  request.headers.delete("content-type");
  if (type) request.headers.set("content-type", type);
  return POST(request);
};
/** What the browser sends, which can be anything. Gives the answer's status too. */
const sendFor = async (...given: unknown[]) => {
  const input = given.length ? given[0] : {};
  const whole = typeof input === "object" && input !== null && !Array.isArray(input) ? { text: WORDS, path: "/study", ...input } : input;
  const response = await post(JSON.stringify(whole));
  return { status: response.status, body: await response.json() };
};
const send = async (...given: unknown[]) => (await sendFor(...given)).body;
/** What Next does once the student has the answer. */
const finish = async () => { for (const work of mocks.later.splice(0)) await work(); };
const rows = () => prisma.problemReport.findMany({ orderBy: [{ createdAt: "asc" }, { id: "asc" }] });
const email = () => JSON.parse(String(sent.at(-1)!.init.body)) as Record<string, string>;
const emailed = async (input: object) => {
  cloudflare = () => accepted();
  await expect(send(input)).resolves.toEqual({ ok: true });
  await finish();
  return email();
};
const noSecrets = () => {
  for (const secret of [TOKEN, ACCOUNT, "example.test", "froze", "cloudflare.com"]) expect(logged.join("\n")).not.toContain(secret);
};

describe("a report", () => {
  it("is saved with the page, the time and the student", async () => {
    mocks.settings = {};
    await expect(send({ path: "/documents/abc", reference: "7f3a", messageId: "cm123" })).resolves.toEqual({ ok: true });

    await expect(rows()).resolves.toEqual([
      { id: expect.any(String), userId: "sam", text: WORDS, path: "/documents/abc", reference: "7f3a", messageId: "cm123", createdAt: NOW },
    ]);
  });

  it("is 10 to 2,000 characters, without the spaces around it", async () => {
    mocks.settings = {};
    const short = { ok: false, message: "Write at least 10 characters." };
    const long = { ok: false, message: "Write at most 2,000 characters." };

    for (const text of ["", " \n ", "123456789", "  123456789\n\n"]) await expect(sendFor({ text })).resolves.toEqual({ status: 400, body: short });
    await expect(sendFor({ text: "a".repeat(2_001) })).resolves.toEqual({ status: 400, body: long });
    await expect(rows()).resolves.toEqual([]);

    for (const text of ["  1234567890 \n", ` ${"a".repeat(2_000)} `]) await expect(send({ text })).resolves.toEqual({ ok: true });
    expect((await rows()).map(({ text }) => text.length).sort()).toEqual([10, 2_000]);
  });

  it("is measured as a text box measures it: CRLF as one, an emoji as its parts", async () => {
    const { cleanReportText, reportTextProblem } = await import("@/src/features/support/domain/report");

    expect(cleanReportText(" one\r\ntwo\rthree\n")).toBe("one\ntwo\nthree");
    expect(reportTextProblem(`${"a".repeat(1_998)}\r\na`)).toBeNull();
    expect(reportTextProblem(`${"a".repeat(1_998)}👍`)).toBeNull();
    expect(reportTextProblem(`${"a".repeat(1_999)}👍`)).toBe("Write at most 2,000 characters.");
  });

  it("is saved even with characters a database refuses", async () => {
    mocks.settings = {};
    await expect(send({ text: `${WORDS}\0 half an emoji \ud83d` })).resolves.toEqual({ ok: true });
    await expect(rows()).resolves.toMatchObject([{ text: `${WORDS} half an emoji \ufffd` }]);
  });

  it.each([
    ["/study?set=private", "/study"],
    ["/study#private", "/study"],
    ["/study#private?set=1", "/study"],
    [`/${"a".repeat(600)}`, `/${"a".repeat(499)}`],
    [`/${"a".repeat(498)}?private`, `/${"a".repeat(498)}`],
  ])("keeps only the page's path: %s", async (path, kept) => {
    const { text } = await emailed({ path });

    await expect(rows()).resolves.toMatchObject([{ path: kept }]);
    expect(text).toContain(`\nPage: ${kept}\n`);
    expect(text).not.toContain("private");
  });

  it.each<[string, unknown]>([
    ["nothing", undefined],
    ["null", null],
    ["a word", "report"],
    ["a list", [WORDS, "/study"]],
    ["text that isn't text", { text: { length: 50 } }],
    ["a list for text", { text: [WORDS] }],
    ["no text", { text: undefined }],
    ["no path", { path: undefined }],
    ["a number for a path", { path: 7 }],
    ["another website for a path", { path: "https://elsewhere.test/study" }],
    ["an empty path", { path: "?set=1" }],
    ["a path of two lines", { path: "/study\r\nBcc: x@y.z" }],
    ["a reference that isn't text", { reference: { a: 1 } }],
    ["a reference of two lines", { reference: "7f3a\nReply: x" }],
    ["a reference with a line separator", { reference: "7f3a\u2028x" }],
    ["a long reference", { reference: "a".repeat(101) }],
    ["a reply id of two lines", { messageId: "a\r\nb" }],
    ["a long reply id", { messageId: "a".repeat(101) }],
  ])("is refused when it's forged: %s", async (_what, input) => {
    await expect(sendFor(input)).resolves.toEqual({ status: 400, body: { ok: false, message: NOT_SENT } });
    await expect(rows()).resolves.toEqual([]);
    expect(mocks.later).toEqual([]);
  });

  it.each([
    ["text/plain", 415], ["application/x-www-form-urlencoded", 415], ["multipart/form-data; boundary=x", 415],
    ["application/jsonp", 415], [null, 415], ["Application/JSON; charset=utf-8", 200],
  ])("must be JSON, which another website can't send: %s", async (type, status) => {
    mocks.settings = {};
    const response = await post(JSON.stringify({ text: WORDS, path: "/study" }), type);

    expect(response.status).toBe(status);
    await expect(prisma.problemReport.count()).resolves.toBe(status === 200 ? 1 : 0);
    await expect(prisma.rateLimitBucket.count()).resolves.toBe(status === 200 ? 1 : 0);
    // No website is allowed to read or send across.
    expect([...response.headers.keys()].filter((name) => name.startsWith("access-control"))).toEqual([]);
    expect(response.headers.get("set-cookie")).toContain("session=renewed");
  });

  it("can hold the longest report in any letters, and nothing huge or broken", async () => {
    mocks.settings = {};
    const escaped = (text: string) => [...Array(text.length).keys()].map((n) => `\\u${text.charCodeAt(n).toString(16).padStart(4, "0")}`).join("");
    for (const text of ["ก".repeat(2_000), "👍".repeat(1_000)]) {
      expect((await sendFor({ text })).status).toBe(200);
      expect((await post(`{"text":"${escaped(text)}","path":"/study"}`)).status).toBe(200);
    }
    await expect(prisma.problemReport.count()).resolves.toBe(4);

    const huge = JSON.stringify({ text: "a".repeat(100_000), path: "/study" });
    for (const [body, status] of [[huge, 413], ["{", 400], ["", 400], [new Uint8Array([0x22, 0xff, 0x22]), 400]] as const) {
      const response = await post(body as BodyInit);
      expect(response.status).toBe(status);
      await expect(response.json()).resolves.toEqual({ ok: false, message: NOT_SENT });
    }
    await expect(prisma.problemReport.count()).resolves.toBe(4);
  });

  it("takes nothing else from the browser", async () => {
    const message = await emailed({ userId: "lee", to: "x@y.z", from: "x@y.z", bcc: "x@y.z", id: "mine", createdAt: "2020-01-01", email: "x@y.z" });

    await expect(rows()).resolves.toMatchObject([{ userId: "sam", createdAt: NOW }]);
    expect((await rows())[0]!.id).not.toBe("mine");
    expect(JSON.stringify(message)).not.toContain("x@y.z");
  });

  it("says so when it can't be saved, keeps nothing and emails nothing", async () => {
    vi.spyOn(prisma.problemReport, "create").mockRejectedValue(new Error(`lost ${WORDS} sam@example.test`) as never);

    await expect(sendFor()).resolves.toEqual({ status: 500, body: { ok: false, message: NOT_SENT } });
    await expect(rows()).resolves.toEqual([]);
    expect(mocks.later).toEqual([]);
    expect(logged).toHaveLength(1);
    noSecrets();
  });
});

describe("who can send", () => {
  it.each([
    ["signed out", () => { mocks.user = ""; }, 401, "Not authenticated."],
    ["not invited, or removed", () => { mocks.inviteOnly = "true"; }, 403, "Thales is invite-only for now. Ask the person who shared it with you for an invite."],
    ["who hasn't agreed", () => prisma.user.updateMany({ data: { agreedVersion: "2026-12-25" } }), 403, "Agree to the terms to keep using Thales. Reload this page."],
  ])("isn't someone %s", async (_who, prepare, status, message) => {
    await prepare();

    await expect(sendFor()).resolves.toEqual({ status, body: { message } });
    await expect(rows()).resolves.toEqual([]);
    await expect(prisma.rateLimitBucket.count()).resolves.toBe(0);
    expect(mocks.later).toEqual([]);
  });

  it("can send 5 an hour, however many at once", async () => {
    const tooMany = { ok: false, message: "You've sent 5 reports this hour. Try again later, or write to thales@kianangeles.dev." };
    cloudflare = () => accepted();

    const answers = await Promise.all(Array.from({ length: 6 }, () => send()));
    await finish();
    expect(answers.filter(({ ok }) => ok)).toHaveLength(5);
    expect(answers.filter(({ ok }) => !ok)).toEqual([tooMany]);
    await expect(prisma.problemReport.count()).resolves.toBe(5);
    expect(sent).toHaveLength(5);

    // Another student has their own five, and the next hour brings five more.
    mocks.user = "lee";
    await expect(send()).resolves.toEqual({ ok: true });
    mocks.user = "sam";
    const refused = await post(JSON.stringify({ text: WORDS, path: "/study" }));
    expect(refused.status).toBe(429);
    expect(refused.headers.get("retry-after")).toBe("1200");
    await expect(refused.json()).resolves.toEqual(tooMany);
    vi.setSystemTime(new Date("2026-12-31T08:00:00Z"));
    await expect(send()).resolves.toEqual({ ok: true });
  });

  it("doesn't use one up with a report that is too short or too long", async () => {
    mocks.settings = {};
    for (let n = 0; n < 6; n += 1) await send({ text: n % 2 ? "short" : "a".repeat(2_001) });

    for (let n = 0; n < 5; n += 1) await expect(send()).resolves.toEqual({ ok: true });
  });
});

describe("the email", () => {
  it("is one request with exactly these fields, after the student has the answer", async () => {
    cloudflare = () => accepted();
    await expect(send({ path: "/documents/abc", reference: "7f3a", messageId: "cm123" })).resolves.toEqual({ ok: true });
    expect(sent).toEqual([]);

    await finish();
    expect(sent).toHaveLength(1);
    const { url, init } = sent[0]!;
    expect(url).toBe(SEND);
    expect(init.method).toBe("POST");
    expect(init.headers).toEqual({ Authorization: `Bearer ${TOKEN}`, "Content-Type": "application/json" });
    // The token never follows a redirect to another place.
    expect(init.redirect).toBe("manual");
    expect(email()).toEqual({
      from: "reports@example.test",
      to: "kian@example.test",
      reply_to: "sam@example.test",
      subject: `Thales report: ${WORDS}`,
      text: [
        WORDS,
        "",
        "---",
        "Page: /documents/abc",
        "Time: 31 Dec 2026, 3:40 PM (Asia/Manila)",
        "From: sam@example.test",
        "Reference: 7f3a",
        "Reply: cm123",
      ].join("\n"),
    });
    expect(logged).toEqual([]);
  });

  it("leaves out a reference and a reply it doesn't have", async () => {
    await prisma.user.updateMany({ data: { timeZone: null } });
    const { text } = await emailed({ reference: "" });

    expect(text).toBe(`${WORDS}\n\n---\nPage: /study\nTime: 31 Dec 2026, 7:40 AM (UTC)\nFrom: sam@example.test`);
    await expect(rows()).resolves.toMatchObject([{ reference: null, messageId: null }]);
  });

  it.each([
    ["a header on its own line", "It broke here.\nBcc: x@y.z\nand again", "It broke here. Bcc: x@y.z and again"],
    ["a header first", "Bcc: x@y.z\r\nSubject: hi", "Bcc: x@y.z Subject: hi"],
    ["quotes and brackets", `He said "no" \\ '}, "to": "x@y.z" <b>hi</b>`, `He said "no" \\ '}, "to": "x@y.z" <b>hi</b>`],
    ["control characters", "one\u0000\u0007two\u2028three\u2029four\tfive", "one two three four five"],
    ["emoji", "👩‍🎓🇵🇭 hindi gumana 👍", "👩‍🎓🇵🇭 hindi gumana 👍"],
  ])("carries the words as plain text, and nothing they type is an instruction: %s", async (_what, text, subject) => {
    const message = await emailed({ text });

    expect(Object.keys(message).sort()).toEqual(["from", "reply_to", "subject", "text", "to"]);
    expect(message).toMatchObject({ from: "reports@example.test", to: "kian@example.test", reply_to: "sam@example.test", subject: `Thales report: ${subject}` });
    expect(message.text!.startsWith(`${text.replaceAll("\r\n", "\n").replaceAll("\0", "")}\n\n---\n`)).toBe(true);
  });

  it.each([
    ["60 letters", "a".repeat(60), "a".repeat(60)],
    ["61 letters", "a".repeat(61), "a".repeat(60)],
    ["an emoji that just fits", `${"a".repeat(58)}👍 more`, `${"a".repeat(58)}👍`],
    ["an emoji across the edge", `${"a".repeat(59)}👍 more`, "a".repeat(59)],
    ["an emoji made of several, across the edge", `${"a".repeat(57)}👩‍🎓 more`, "a".repeat(57)],
    ["a flag across the edge", `${"a".repeat(58)}🇵🇭 more`, "a".repeat(58)],
  ])("has the first 60 characters in its subject, never half of one: %s", async (_what, text, subject) => {
    expect((await emailed({ text })).subject).toBe(`Thales report: ${subject}`);
  });

  it.each(Object.keys(SETTINGS))("isn't sent without %s, and the report is still saved", async (name) => {
    for (const value of [undefined, ""]) {
      mocks.settings = { ...SETTINGS, [name]: value };
      await expect(send()).resolves.toEqual({ ok: true });
      await finish();
    }

    await expect(prisma.problemReport.count()).resolves.toBe(2);
    expect(sent).toEqual([]);
    noSecrets();
  });

  const timedOut = () => new DOMException(`The operation timed out: ${SEND}`, "TimeoutError");

  it.each<[string, () => Response | Promise<Response>, unknown]>([
    ["can't be reached", () => { throw new TypeError(`fetch failed ${SEND} Bearer ${TOKEN}`); }, { error: "TypeError" }],
    ["refuses the token", () => refused(401, 10000), { status: 401, codes: [10000] }],
    ["has had too many", () => refused(429, 10429), { status: 429, codes: [10429] }],
    ["breaks", () => refused(500, 10002), { status: 500, codes: [10002] }],
    ["answers with a page", () => new Response(`<html>${TOKEN} ${WORDS}</html>`, { status: 503 }), { status: 503, codes: [] }],
    ["answers 200 with a page", () => new Response("<html></html>"), { status: 200, codes: [] }],
    ["answers with another shape", () => answer([null, "success"]), { status: 200, codes: [] }],
    ["says no with a 200", () => refused(200, 10001), { status: 200, codes: [10001] }],
    ["puts words where a code goes", () => answer({ success: false, errors: [{ code: WORDS }] }, 400), { status: 400, codes: [] }],
    ["sends it elsewhere", () => new Response(null, { status: 302, headers: { location: "https://elsewhere.test" } }), { status: 302, codes: [] }],
    ["says the address bounced", () => accepted({ delivered: [], permanent_bounces: ["kian@example.test"] }), { status: 200, codes: [] }],
    ["drops the address, with nothing about a bounce", () => accepted({ delivered: [], suppressed_recipients: ["kian@example.test"] }), { status: 200, codes: [] }],
    ["drops the address, and says no more", () => answer({ success: true, errors: [], result: { suppressed_recipients: ["kian@example.test"] } }), { status: 200, codes: [] }],
  ])("is logged, not told to the student, when Cloudflare %s", async (_what, respond, context) => {
    cloudflare = respond;
    await expect(send()).resolves.toEqual({ ok: true });
    await expect(finish()).resolves.toBeUndefined();

    await expect(prisma.problemReport.count()).resolves.toBe(1);
    // No second try.
    expect(sent).toHaveLength(1);
    expect(logged).toHaveLength(1);
    expect(logged[0]).toContain(JSON.stringify(context));
    noSecrets();
  });

  it.each<[string, (signal: AbortSignal) => Response | Promise<Response>]>([
    ["never answers", (signal) => new Promise((_, reject) => signal.addEventListener("abort", () => reject(signal.reason)))],
    ["starts an answer and stops", (signal) => new Response(new ReadableStream({
      start(body) {
        body.enqueue(new TextEncoder().encode('{"success":'));
        signal.addEventListener("abort", () => body.error(signal.reason));
      },
    }))],
  ])("is given up after 10 seconds when Cloudflare %s", async (_what, hang) => {
    const clock = new AbortController();
    const timeout = vi.spyOn(AbortSignal, "timeout").mockReturnValue(clock.signal);
    let asked = () => {};
    const waiting = new Promise<void>((resolve) => { asked = resolve; });
    cloudflare = (init) => { asked(); return hang(init.signal!); };

    await expect(send()).resolves.toEqual({ ok: true });
    await expect(prisma.problemReport.count()).resolves.toBe(1);
    timeout.mockClear();
    const work = finish();
    await waiting;
    expect(timeout).toHaveBeenCalledExactlyOnceWith(10_000);
    clock.abort(timedOut());
    await expect(work).resolves.toBeUndefined();

    expect(logged).toHaveLength(1);
    expect(logged[0]).toContain('{"error":"TimeoutError"}');
    noSecrets();
  });
});

describe("old reports", () => {
  const old = (id: string, days: number, userId = "sam") =>
    prisma.problemReport.create({ data: { id, userId, text: WORDS, path: "/study", createdAt: new Date(Date.now() - days * DAY) } });
  const sweep = async () => (await import("@/src/features/support/server/reports")).sweepOldReportsLater();
  const ids = async () => (await rows()).map(({ id }) => id).sort();

  it("are deleted after 180 days, all of them, once an hour at most", async () => {
    await old("kept", 179.9);
    await prisma.problemReport.createMany({ data: Array.from({ length: 700 }, (_, n) => ({ id: `old${n}`, userId: n % 2 ? "sam" : "lee", text: WORDS, path: "/study", createdAt: new Date(NOW.getTime() - 181 * DAY) })) });

    await sweep();
    // A second student at the same moment doesn't start another.
    await sweep();
    expect(mocks.later).toHaveLength(1);
    await finish();
    await expect(ids()).resolves.toEqual(["kept"]);

    vi.setSystemTime(new Date(NOW.getTime() + 59 * 60_000));
    await sweep();
    expect(mocks.later).toEqual([]);
    vi.setSystemTime(new Date(NOW.getTime() + 0.2 * DAY));
    await sweep();
    await finish();
    await expect(ids()).resolves.toEqual([]);
  });

  it("are deleted after a report is sent too", async () => {
    mocks.settings = {};
    await old("old", 181);
    await send();
    await finish();

    await expect(rows()).resolves.toMatchObject([{ createdAt: NOW }]);
  });

  it("never keep the student waiting: they are deleted after the answer", async () => {
    // A cleanup that never ends.
    const deleting = vi.spyOn(prisma.problemReport, "deleteMany").mockReturnValue(new Promise(() => {}) as never);
    const layout = (await import("@/app/(app)/layout")).default;
    await layout({ children: null });
    expect(deleting).not.toHaveBeenCalled();
    expect(mocks.later).toHaveLength(1);

    mocks.later = [];
    mocks.settings = {};
    vi.setSystemTime(new Date(NOW.getTime() + 61 * 60_000));
    await expect(send()).resolves.toEqual({ ok: true });
    expect(deleting).not.toHaveBeenCalled();

    // And it is what was left for later.
    for (const work of mocks.later) void work();
    expect(deleting).toHaveBeenCalledOnce();
  });

  it("are left for the next hour when the database fails, which breaks nothing", async () => {
    await old("old", 181);
    vi.spyOn(prisma.problemReport, "deleteMany").mockRejectedValueOnce(new Error(`lost ${WORDS}`) as never);
    await sweep();
    await expect(finish()).resolves.toBeUndefined();
    expect(logged).toHaveLength(1);
    noSecrets();

    vi.setSystemTime(new Date(NOW.getTime() + 61 * 60_000));
    await sweep();
    await finish();
    await expect(ids()).resolves.toEqual([]);
  });

  it("wait for the next page when there's no request to follow", async () => {
    await old("old", 181);
    mocks.inRequest = false;
    await sweep();
    mocks.inRequest = true;
    await sweep();
    await finish();
    await expect(ids()).resolves.toEqual([]);
  });

  it("go with the student's account, and only theirs", async () => {
    await old("sams", 1);
    await old("lees", 1, "lee");
    await prisma.user.delete({ where: { id: "sam" } });

    await expect(ids()).resolves.toEqual(["lees"]);
  });

  it("can't be read through the public API", async () => {
    await old("sams", 1);
    for (const role of ["anon", "authenticated"]) {
      await db.exec(`SET ROLE ${role}`);
      try {
        await expect(db.query('SELECT * FROM "ProblemReport"'), role).rejects.toThrow("permission denied");
      } finally {
        await db.exec("RESET ROLE");
      }
    }
  });
});

describe("the app's shell", () => {
  it.each([["", false], ["sam", true]])("gives the report form to a signed-in student only: %j", async (user, signedIn) => {
    const layout = (await import("@/app/(app)/layout")).default;
    const { ReportFormProvider } = await import("@/src/features/support/ui/report-form-provider");
    const { AppSidebar } = await import("@/src/ui/layout/app-sidebar");
    const { ChatWidget } = await import("@/src/features/study-partner/ui/widget/chat-widget");
    type Props = { children?: ReactNode; signedIn?: boolean };
    const find = (node: ReactNode, type: unknown): Props[] => {
      if (Array.isArray(node)) return node.flatMap((each) => find(each, type));
      if (!isValidElement<Props>(node)) return [];
      return [...(node.type === type ? [node.props] : []), ...find(node.props.children, type)];
    };
    mocks.user = user;
    const providers = find(await layout({ children: "the page" }), ReportFormProvider);

    expect(providers.map((props) => props.signedIn)).toEqual([signedIn]);
    // The places with a link are inside it: the page, the account menu, the small window.
    const inside = providers[0]!.children;
    expect(find(inside, "main").map(({ children }) => children)).toEqual(["the page"]);
    for (const part of [AppSidebar, ChatWidget]) expect(find(inside, part)).toHaveLength(1);
  });

  it("clears old reports after a signed-in student loads it, and never for a visitor", async () => {
    const layout = (await import("@/app/(app)/layout")).default;
    await prisma.problemReport.create({ data: { userId: "lee", text: WORDS, path: "/study", createdAt: new Date(NOW.getTime() - 181 * DAY) } });

    mocks.user = "";
    await layout({ children: null });
    await finish();
    await expect(prisma.problemReport.count()).resolves.toBe(1);

    mocks.user = "sam";
    await layout({ children: null });
    await finish();
    await expect(prisma.problemReport.count()).resolves.toBe(0);
  });
});

describe("the four settings", () => {
  const NAMES = ["CLOUDFLARE_ACCOUNT_ID", "CLOUDFLARE_EMAIL_TOKEN", "REPORT_FROM_EMAIL", "REPORT_TO_EMAIL"];
  const read = async (value: string | undefined) => {
    vi.resetModules();
    vi.stubEnv("DATABASE_URL", "postgresql://nobody@127.0.0.1:1/none");
    for (const name of NAMES) vi.stubEnv(name, value === undefined ? undefined : `${value}${value.trim() && name}`);
    try {
      const { env } = await vi.importActual<typeof import("@/src/lib/config/env")>("@/src/lib/config/env");
      return [env.cloudflareAccountId, env.cloudflareEmailToken, env.reportFromEmail, env.reportToEmail];
    } finally {
      vi.unstubAllEnvs();
    }
  };

  it("are read from the environment, and an empty one can't stop the app", async () => {
    await expect(read(" x-")).resolves.toEqual(NAMES.map((name) => `x-${name}`));
    await expect(read(undefined)).resolves.toEqual([undefined, undefined, undefined, undefined]);
    await expect(read("  ")).resolves.toEqual(["", "", "", ""]);
  });
});
