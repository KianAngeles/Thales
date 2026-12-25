import type { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import type { PrismaClient } from "@prisma/client";
import { NextRequest } from "next/server";
import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { AGREEMENT_VERSION } from "@/src/features/legal/domain/agreement";
import { createDatabase } from "./support/database";

// Every way in, while Thales is invite-only. The database is the real schema in
// memory and the Supabase clients are the real ones, so cookies are too. Only
// Supabase's own server, behind `fetch`, is a double.

const INVITE_ONLY = "Thales is invite-only for now. Ask the person who shared it with you for an invite.";
const SIGN_IN = "Thales is invite-only for now. Sign in with the Google account that was invited.";
const OWNER = "owner@example.com";

const mocks = vi.hoisted(() => ({
  databaseUrl: "",
  inviteOnly: "true",
  jar: new Map<string, string>(),
}));

vi.mock("@/src/lib/config/env", () => ({
  isProduction: false,
  env: {
    get databaseUrl() { return mocks.databaseUrl; },
    get inviteOnly() { return mocks.inviteOnly; },
    ownerEmail: "owner@example.com",
    supabaseStorageBucket: "documents", supabaseServiceRoleKey: "service", rateLimitHmacKey: "x".repeat(32),
    geminiApiKey: "gemini", groqApiKey: "groq",
  },
}));
vi.mock("@/src/lib/config/public-env", () => ({
  publicEnv: { googleAuthFlag: true }, supabaseUrl: "https://signin.supabase.test", supabaseAnonKey: "anon",
}));
vi.mock("@/src/ui/app/notice-toast", () => ({ NoticeToast: () => null }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));
vi.mock("next/navigation", () => {
  const redirect = (url: string) => { throw new Error(`redirect ${url}`); };
  return { redirect, permanentRedirect: redirect, notFound: () => { throw new Error("not found"); } };
});
vi.mock("next/headers", () => ({
  headers: async () => new Headers(),
  cookies: async () => ({
    get: (name: string) => (mocks.jar.has(name) ? { name, value: mocks.jar.get(name) } : undefined),
    getAll: () => [...mocks.jar].map(([name, value]) => ({ name, value })),
    set: (name: string, value: string) => { mocks.jar.set(name, value); },
  }),
}));

type Person = { id: string; email: string; identities?: { provider: string; identity_data: { email: string } }[] };

const SESSION = "sb-signin-auth-token";
const SAM = "11111111-1111-4111-8111-111111111111";
const LEE = "22222222-2222-4222-8222-222222222222";

const viaGoogle = (id: string, email: string, googleEmail = email): Person => ({
  id, email, identities: [{ provider: "google", identity_data: { email: googleEmail } }],
});

let db: PGlite;
let server: PGLiteSocketServer;
let prisma: PrismaClient;
let person: Person;
let calls: string[];
let aiCalls: number;
let logged: string;
let logoutStatus: number;
let deletion: () => Response;

const session = () => ({
  access_token: "access", refresh_token: "refresh", token_type: "bearer", expires_in: 3600,
  expires_at: Math.floor(Date.now() / 1000) + 3600, user: person,
});

async function fakeFetch(input: string | URL | Request, init?: RequestInit) {
  const url = new URL(input instanceof Request ? input.url : input);
  if (url.hostname !== "signin.supabase.test") {
    aiCalls += 1;
    return Response.json({ error: { message: "Service Unavailable" } }, { status: 503 });
  }
  const call = `${init?.method ?? "GET"} ${url.pathname.replace("/auth/v1", "")}`;
  calls.push(call);
  if (call === "POST /token") return Response.json(session());
  if (call === "GET /user") return Response.json(person);
  if (call === "POST /logout") return new Response(logoutStatus === 204 ? null : "{}", { status: logoutStatus });
  if (call === "GET /user/identities/authorize") return Response.json({ url: "https://google.test/authorize" });
  if (call.startsWith("DELETE /admin/users/")) return deletion();
  throw new Error(`unexpected ${call}`);
}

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
  mocks.inviteOnly = "true";
  mocks.jar.clear();
  person = viaGoogle(LEE, "lee@example.com");
  calls = [];
  aiCalls = 0;
  logged = "";
  logoutStatus = 204;
  deletion = () => Response.json({});
  for (const level of ["log", "info", "warn", "error"] as const) {
    vi.spyOn(console, level).mockImplementation((...parts) => { logged += `${JSON.stringify(parts)}\n`; });
  }
  vi.stubGlobal("fetch", vi.fn(fakeFetch));
  await db.exec('TRUNCATE "User", "InvitedEmail", "RateLimitBucket" CASCADE');
});

const invite = (email: string) => prisma.invitedEmail.create({ data: { email } });
const account = (authUserId: string | null, email: string, onboardingCompleted = true) =>
  prisma.user.create({ data: { authUserId, email, onboardingCompleted, agreedVersion: onboardingCompleted ? AGREEMENT_VERSION : null, timeZone: "UTC" } });
const emails = async () => (await prisma.user.findMany({ orderBy: { email: "asc" } })).map((user) => user.email);
const deletions = () => calls.filter((call) => call.startsWith("DELETE"));

/** Signed in at Supabase as this person, however they managed it. */
function signedInAs(who: Person) {
  person = who;
  mocks.jar.set(SESSION, JSON.stringify(session()));
}

/** Any read of this table fails while the work runs. */
async function without(table: string, work: () => Promise<void>) {
  await db.exec(`ALTER TABLE "${table}" RENAME TO "Hidden"`);
  try {
    await work();
  } finally {
    await db.exec(`ALTER TABLE "Hidden" RENAME TO "${table}"`);
  }
}

const everyRow = async () => {
  const { rows } = await db.query<{ tablename: string }>("SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY 1");
  const found: string[] = [];
  for (const { tablename } of rows) {
    const table = await db.query<{ row: string }>(`SELECT to_jsonb(t)::text AS row FROM "${tablename}" t ORDER BY 1`);
    found.push(...table.rows.map(({ row }) => `${tablename} ${row}`));
  }
  return found;
};

/** Where a page or action sends the student, or what it gave back. */
async function redirectOf(work: () => Promise<unknown>) {
  try {
    await work();
  } catch (error) {
    const { message } = error as Error;
    if (message.startsWith("redirect ")) return message.slice("redirect ".length);
    throw error;
  }
  return "stayed";
}

const request = (path: string, init?: { method: string; body: string }) => {
  const made = new NextRequest(`http://localhost${path}`, init);
  for (const [name, value] of mocks.jar) made.cookies.set(name, value);
  return made;
};

/** Google sends the browser back, with the code from the start of the sign-in. */
async function comeBackFromGoogle(who: Person, query = "") {
  person = who;
  mocks.jar.set(`${SESSION}-code-verifier`, "verifier");
  const { GET } = await import("@/app/api/auth/callback/route");
  const response = await GET(request(`/api/auth/callback?code=code${query}`));
  // What the browser holds once it has the answer.
  for (const cookie of response.headers.getSetCookie()) {
    const [, name, value] = cookie.match(/^([^=]+)=([^;]*)/)!;
    if (value && !/max-age=0/i.test(cookie)) mocks.jar.set(name, decodeURIComponent(value));
    else mocks.jar.delete(name);
  }
  const popup = response.status === 200 ? (await response.text()).match(/"redirectTo":"([^"]*)"/)?.[1].replaceAll("\\u0026", "&") : undefined;
  const location = response.headers.get("location");
  return popup ?? (location && location.replace("http://localhost", ""));
}

const loginPage = async (query: { notice?: string; next?: string } = {}) =>
  (await import("@/app/(auth)/login/page")).default({ searchParams: Promise.resolve(query) }) as Promise<ReactElement<{ notice?: { message: string } }>>;
const signupPage = async (query: { notice?: string; next?: string } = {}) =>
  (await import("@/app/(auth)/signup/page")).default({ searchParams: Promise.resolve(query) });
const onboardingPage = async () =>
  (await import("@/app/(auth)/onboarding/page")).default({ searchParams: Promise.resolve({}) });
const sessions = () => import("@/src/server/auth/session");
/** The page alone: following a link inside the app doesn't run the shell's own check again. */
const openPage = async (path: string): Promise<unknown> => {
  const { pathname, searchParams } = new URL(path, "http://localhost");
  const pages: Record<string, () => Promise<{ default: unknown }>> = {
    "/home": () => import("@/app/(app)/home/page"),
    "/library": () => import("@/app/(app)/library/page"),
    "/study": () => import("@/app/(app)/study/page"),
    "/quizzes": () => import("@/app/(app)/quizzes/page"),
    "/flashcards": () => import("@/app/(app)/flashcards/page"),
    "/research": () => import("@/app/(app)/research/page"),
    "/study-partner": () => import("@/app/(app)/study-partner/page"),
  };
  const page = (await pages[pathname]()).default as (props: object) => Promise<unknown>;
  return page({ params: Promise.resolve({}), searchParams: Promise.resolve(Object.fromEntries(searchParams)) });
};
const LINKS = [
  "/library", "/study", "/quizzes", "/quizzes?set=mine", "/flashcards", "/flashcards?set=mine",
  "/research", "/study-partner", "/study-partner?session=mine",
];
/** Every address on the way, from the link to the page that shows itself. */
async function follow(path: string) {
  const trail = [path];
  for (;;) {
    const at = new URL(trail.at(-1)!, "http://localhost");
    const next = await redirectOf(() => at.pathname === "/login" ? loginPage(Object.fromEntries(at.searchParams)) : openPage(trail.at(-1)!));
    if (next === "stayed") return trail;
    trail.push(next);
    expect(trail.length, trail.join(" -> ")).toBeLessThan(5);
  }
}
const guard = async (mode: "json" | "redirect") =>
  (await import("@/src/server/guards/require-api-user")).requireApiUser(request("/api/x"), { mode, next: "/library" });
const credentials = () => {
  const form = new FormData();
  form.set("email", "sam@example.com");
  form.set("password", "valid-password");
  return form;
};

describe("deleting the account", () => {
  const saved = async () => (await prisma.invitedEmail.findMany({ orderBy: { email: "asc" } })).map(({ email }) => email);
  const deleteAccount = async () =>
    (await import("@/src/features/settings/actions/data-privacy")).deleteAccountAction("delete my account");
  const sam = viaGoogle(SAM, "sam_lee@example.com");

  it("removes its invite in any letter case, and no one else's", async () => {
    for (const email of ["sam_lee@example.com", "Sam_Lee@Example.com", "samxlee@example.com", "sam%lee@example.com", "sam@example.com"]) await invite(email);
    await account(SAM, "SAM_Lee@example.com");
    signedInAs(sam);

    await expect(deleteAccount()).resolves.toMatchObject({ ok: true });
    await expect(emails()).resolves.toEqual([]);
    expect((await saved()).sort()).toEqual(["sam%lee@example.com", "sam@example.com", "samxlee@example.com"]);
    // So coming back takes a new invite.
    await expect(comeBackFromGoogle(sam)).resolves.toBe("/login?notice=invite-only");
  });

  it("removes it while Thales is open to anyone, too", async () => {
    mocks.inviteOnly = "false";
    await invite("sam_lee@example.com");
    await account(SAM, "sam_lee@example.com");
    signedInAs(sam);

    await expect(deleteAccount()).resolves.toMatchObject({ ok: true });
    await expect(saved()).resolves.toEqual([]);
  });

  it("keeps the invite when the account can't be deleted", async () => {
    await invite("sam_lee@example.com");
    await account(SAM, "sam_lee@example.com");
    signedInAs(sam);
    await db.exec(`CREATE FUNCTION refuse() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'no'; END $$;
      CREATE TRIGGER refuse BEFORE DELETE ON "User" FOR EACH ROW EXECUTE FUNCTION refuse()`);
    try {
      const before = await everyRow();
      await expect(deleteAccount()).resolves.toEqual({ message: "Could not delete your account. Nothing was removed — try again in a moment." });
      await expect(everyRow()).resolves.toEqual(before);
      expect(deletions()).toEqual([]);
    } finally {
      await db.exec('DROP FUNCTION refuse CASCADE');
    }
  });

  it("keeps the account when its invite can't be removed", async () => {
    mocks.inviteOnly = "false";
    await account(SAM, "sam_lee@example.com");
    signedInAs(sam);

    await without("InvitedEmail", async () => {
      await expect(deleteAccount()).resolves.toEqual({ message: "Could not delete your account. Nothing was removed — try again in a moment." });
    });
    await expect(emails()).resolves.toEqual(["sam_lee@example.com"]);
    expect(deletions()).toEqual([]);
  });

  it("lets the owner back in without an invite", async () => {
    const owner = viaGoogle(SAM, OWNER);
    await account(SAM, OWNER);
    signedInAs(owner);

    await expect(deleteAccount()).resolves.toMatchObject({ ok: true });
    await expect(comeBackFromGoogle(owner)).resolves.toBe("/onboarding");
  });
});

describe("coming back from Google", () => {
  it("makes the account of an invited student, as before", async () => {
    await invite("sam@example.com");

    await expect(comeBackFromGoogle(viaGoogle(SAM, "Sam@Example.com"), "&next=%2Fresearch")).resolves.toBe("/onboarding?next=%2Fresearch");
    await expect(prisma.user.findMany()).resolves.toMatchObject([{ authUserId: SAM, email: "sam@example.com", onboardingCompleted: false }]);
    expect(mocks.jar.has(SESSION)).toBe(true);
    expect(calls).toEqual(["POST /token"]);
  });

  it("lets the owner in with an empty list", async () => {
    await expect(comeBackFromGoogle(viaGoogle(SAM, OWNER))).resolves.toBe("/onboarding");
    await expect(emails()).resolves.toEqual([OWNER]);
  });

  it.each([
    ["the normal flow", "", "/login?notice=invite-only"],
    ["the popup flow", "&popup=1", "/login?notice=invite-only"],
    ["a link to a page", "&next=%2Fresearch", "/login?notice=invite-only&next=%2Fresearch"],
  ])("refuses anyone else in %s, and leaves nothing of them behind", async (_flow, query, destination) => {
    await expect(comeBackFromGoogle(viaGoogle(LEE, "lee@example.com"), query)).resolves.toBe(destination);

    await expect(emails()).resolves.toEqual([]);
    expect([...mocks.jar.keys()]).toEqual([]);
    expect(calls).toEqual(["POST /token", "POST /logout", `DELETE /admin/users/${LEE}`]);
  });

  it.each([
    ["sign-in", () => account(LEE, "old@example.com")],
    ["email", () => account(SAM, "lee@example.com")],
    ["email, never connected", () => account(null, "lee@example.com")],
  ])("keeps the sign-in record when an account has that %s", async (_match, seed) => {
    await seed();
    const before = await everyRow();

    await expect(comeBackFromGoogle(viaGoogle(LEE, " Lee@Example.com "))).resolves.toBe("/login?notice=invite-only");
    expect([...mocks.jar.keys()]).toEqual([]);
    expect(deletions()).toEqual([]);
    await expect(everyRow()).resolves.toEqual(before);
  });

  it.each([
    ["is refused by Supabase", () => Response.json({ msg: "no" }, { status: 500 })],
    ["never gets there", () => { throw new TypeError("fetch failed"); }],
  ])("still refuses, and logs it, when the deletion %s", async (_how, fails) => {
    deletion = fails;

    await expect(comeBackFromGoogle(viaGoogle(LEE, "lee@example.com"))).resolves.toBe("/login?notice=invite-only");
    expect([...mocks.jar.keys()]).toEqual([]);
    expect(deletions()).toHaveLength(1);
    expect(logged).toContain("[auth-callback]");
    expect(logged).not.toContain("lee@example.com");
    expect(logged).not.toContain(LEE);
  });

  it.each([
    ["the owner's", OWNER],
    ["an invited one", "sam@example.com"],
    ["a stranger's", "lee@example.com"],
  ])("refuses a Google account that isn't the account's email, when that is %s", async (_whose, email) => {
    await invite("sam@example.com");

    for (const who of [viaGoogle(LEE, email, "other@example.com"), { id: LEE, email }, { id: LEE, email, identities: [{ provider: "email", identity_data: { email } }] }]) {
      logged = "";
      await expect(comeBackFromGoogle(who)).resolves.toBe("/login?notice=invite-only");
      expect([...mocks.jar.keys()]).toEqual([]);
      // One fixed line, naming nobody.
      expect(logged.trim().split("\n")).toEqual([expect.stringContaining("Refused a sign-in: no Google sign-in has the account's email")]);
      for (const secret of [email, "other@example.com", LEE]) expect(logged).not.toContain(secret);
    }
    await expect(emails()).resolves.toEqual([]);
    expect(deletions()).toEqual([]);
  });

  it("lets nobody in, and deletes nothing, when the list can't be read", async () => {
    await invite("sam@example.com");

    await without("InvitedEmail", async () => {
      await expect(comeBackFromGoogle(viaGoogle(SAM, "sam@example.com"))).resolves.toBe("/login?notice=google-failed");
      expect([...mocks.jar.keys()]).toEqual([]);
      // Nothing is left that would send them round again.
      expect(renderToStaticMarkup(await loginPage())).toContain(SIGN_IN);
    });
    await expect(emails()).resolves.toEqual([]);
    expect(deletions()).toEqual([]);
    expect(logged).not.toContain("sam@example.com");
  });

  it("deletes nothing when it can't tell whether there is an account", async () => {
    await without("User", async () => {
      await expect(comeBackFromGoogle(viaGoogle(LEE, "lee@example.com"))).resolves.toBe("/login?notice=invite-only");
    });
    expect([...mocks.jar.keys()]).toEqual([]);
    expect(deletions()).toEqual([]);
  });

  it("leaves no session behind when Supabase can't sign them out", async () => {
    logoutStatus = 500;
    // Someone else's session was in this browser, in the pieces a long one is kept in.
    mocks.jar.set(`${SESSION}.0`, "old");
    mocks.jar.set(`${SESSION}.1`, "old");

    await expect(comeBackFromGoogle(viaGoogle(LEE, "lee@example.com"))).resolves.toBe("/login?notice=invite-only");
    expect([...mocks.jar.keys()]).toEqual([]);
  });
});

// Each of these has a working Supabase session.
const refusedStudents: [string, () => Promise<unknown>][] = [
  ["a removed student", async () => { await account(LEE, "lee@example.com"); signedInAs(viaGoogle(LEE, "lee@example.com")); }],
  ["a student removed before onboarding", async () => { await account(LEE, "lee@example.com", false); signedInAs(viaGoogle(LEE, "lee@example.com")); }],
  ["a stranger who skipped the callback", async () => { signedInAs({ id: LEE, email: "lee@example.com" }); }],
  ["a student who took the owner's email in Supabase", async () => { await account(LEE, "lee@example.com"); signedInAs({ id: LEE, email: OWNER }); }],
  ["a student who took an invited email in Supabase", async () => {
    await account(LEE, "lee@example.com");
    await invite("sam@example.com");
    signedInAs({ id: LEE, email: "sam@example.com" });
  }],
];

describe.each(refusedStudents)("%s", (_who, arrive) => {
  beforeEach(async () => { await arrive(); });

  it("has no account on any page", async () => {
    const auth = await sessions();
    const refused = "/login?notice=invite-only";

    await expect(auth.getCurrentUserState()).resolves.toMatchObject({ refused: true, appUser: null });
    await expect(redirectOf(auth.requireUser)).resolves.toBe(refused);
    await expect(redirectOf(auth.requireAppUser)).resolves.toBe(refused);
    await expect(redirectOf(auth.requireOnboardedAppUser)).resolves.toBe(refused);
    await expect(redirectOf(auth.resolveAppShellViewer)).resolves.toBe(refused);
    await expect(redirectOf(onboardingPage)).resolves.toBe(refused);
    await expect(redirectOf(auth.getOptionalOnboardedAppUser)).resolves.toBe(refused);
  });

  it.each(["/home", ...LINKS])("is told why when they click to %s from an open page", async (link) => {
    const trail = await follow(link);

    // The sign-in page is where it ends: it shows itself, with the message.
    expect(trail.at(-1)).toBe("/login?notice=invite-only");
    expect(trail.filter((path) => path.startsWith("/login"))).toHaveLength(1);
    expect((await loginPage({ notice: "invite-only" })).props.notice?.message).toBe(INVITE_ONLY);
  });

  it("gets no further in the API", async () => {
    const json = await guard("json");
    if (json.ok) throw new Error("let in");
    expect(json.response.status).toBe(403);
    await expect(json.response.json()).resolves.toEqual({ message: INVITE_ONLY });

    const page = await guard("redirect");
    if (page.ok) throw new Error("let in");
    expect(page.response.headers.get("location")).toBe("http://localhost/login?notice=invite-only");

    const { GET } = await import("@/app/api/auth/google/link/route");
    expect((await GET(request("/api/auth/google/link"))).headers.get("location")).toBe("http://localhost/login?notice=invite-only");
    expect(calls).not.toContain("GET /user/identities/authorize");
  });

  it("ends on the sign-in page from anywhere, without a loop", async () => {
    const visit = async (path: string) => {
      const { pathname, searchParams } = new URL(path, "http://localhost");
      const query = Object.fromEntries(searchParams);
      if (pathname === "/login") return redirectOf(() => loginPage(query));
      if (pathname === "/signup") return redirectOf(() => signupPage(query));
      if (pathname === "/onboarding") return redirectOf(onboardingPage);
      if (pathname === "/home") return redirectOf((await sessions()).resolveAppShellViewer);
      const answer = await guard("redirect");
      return answer.ok ? "stayed" : answer.response.headers.get("location")!;
    };

    for (const start of ["/login", "/login?next=/library", "/signup", "/signup?next=/library", "/onboarding", "/home", "/api/file"]) {
      const trail = [start];
      for (let next = await visit(start); next !== "stayed"; next = await visit(next)) {
        trail.push(next);
        expect(trail.length, trail.join(" -> ")).toBeLessThan(4);
      }
      expect(trail.at(-1)).toMatch(/^(http:\/\/localhost)?\/login/);
    }
    // Told why, even when a page's own redirect dropped the notice.
    expect((await loginPage({ next: "/library" })).props.notice?.message).toBe(INVITE_ONLY);
  });
});

describe("a visitor who isn't signed in", () => {
  it.each(["true", "false"])("still gets empty pages, with the switch %s", async (inviteOnly) => {
    mocks.inviteOnly = inviteOnly;

    await expect((await sessions()).getOptionalOnboardedAppUser()).resolves.toBeNull();
    for (const link of ["/home", "/library", "/study", "/study-partner"]) {
      await expect(follow(link)).resolves.toEqual([link]);
    }
    await expect(follow("/quizzes")).resolves.toEqual(["/quizzes", "/study"]);
  });
});

describe("students who may use Thales", () => {
  it("go by the email saved in Thales, not the one in Supabase", async () => {
    await invite("sam@example.com");
    const { id } = await account(SAM, "sam@example.com");
    signedInAs({ id: SAM, email: "new@example.com" });

    await expect((await sessions()).requireOnboardedAppUser()).resolves.toMatchObject({ id });
    await expect(guard("json")).resolves.toMatchObject({ ok: true, appUser: { id } });
    await expect(redirectOf(loginPage)).resolves.toBe("/home");
    const { GET } = await import("@/app/api/auth/google/link/route");
    expect((await GET(request("/api/auth/google/link"))).headers.get("location")).toBe("https://google.test/authorize");
  });

  it("still need an account of their own", async () => {
    for (const email of [OWNER, "sam@example.com"]) {
      await prisma.invitedEmail.deleteMany();
      await invite("sam@example.com");
      signedInAs({ id: LEE, email });
      const auth = await sessions();
      const review = "/login?notice=google-link-review";

      await expect(auth.getCurrentUserState()).resolves.toMatchObject({ refused: false, appUser: null });
      await expect(redirectOf(auth.requireAppUser)).resolves.toBe(review);
      await expect(redirectOf(auth.resolveAppShellViewer)).resolves.toBe(review);
      await expect(auth.getOptionalOnboardedAppUser()).resolves.toBeNull();
      await expect(guard("json")).resolves.toMatchObject({ ok: false, response: { status: 403 } });
      const { GET } = await import("@/app/api/auth/google/link/route");
      expect((await GET(request("/api/auth/google/link"))).headers.get("location")).toBe(`http://localhost${review}`);
    }
  });

  it("get an error, not access, when the list can't be read", async () => {
    await invite("sam@example.com");
    await account(SAM, "sam@example.com");
    signedInAs(viaGoogle(SAM, "sam@example.com"));

    await without("InvitedEmail", async () => {
      await expect((await sessions()).getCurrentUserState()).rejects.toThrow();
      await expect(guard("json")).rejects.toThrow();
      await expect(guard("redirect")).rejects.toThrow();
    });
  });
});

describe("a removed student's AI use", () => {
  const sendChatMessage = async () => {
    const { POST } = await import("@/app/api/study-partner/messages/route");
    const response = await POST(request("/api/study-partner/messages", { method: "POST", body: JSON.stringify({ message: "Why?", documentId: "notes" }) }));
    return { status: response.status, text: await response.text() };
  };
  const pressGenerate = async () => {
    const { generateSummaryAction } = await import("@/src/features/documents/actions/summaries");
    const form = new FormData();
    form.set("documentId", "notes");
    form.set("quotedCredits", "900");
    return redirectOf(() => generateSummaryAction({}, form));
  };

  beforeEach(async () => {
    const { id } = await account(LEE, "lee@example.com");
    await prisma.document.create({ data: { id: "notes", title: "Sleep", content: "Notes about sleep and screen time. ".repeat(40), userId: id } });
    signedInAs(viaGoogle(LEE, "lee@example.com"));
  });

  it("is refused before any AI provider or usage row", async () => {
    const before = await everyRow();

    await expect(sendChatMessage()).resolves.toEqual({ status: 403, text: JSON.stringify({ message: INVITE_ONLY }) });
    await expect(pressGenerate()).resolves.toBe("/login?notice=invite-only");
    expect(aiCalls).toBe(0);
    await expect(everyRow()).resolves.toEqual(before);
  });

  it.each([["chat message", sendChatMessage], ["generation", pressGenerate]])(
    "works again once they are invited again: %s", async (_what, use) => {
      await invite("lee@example.com");

      await use();
      // The fake provider answers 503. Being asked is the proof.
      expect(aiCalls).toBeGreaterThan(0);
      await expect(prisma.usageEntry.count()).resolves.toBeGreaterThan(0);
    });
});

describe("email and password", () => {
  it("is refused before Supabase is called", async () => {
    await invite("sam@example.com");
    const { signInAction, signUpAction } = await import("@/src/features/auth/actions/auth");

    await expect(signInAction({}, credentials())).resolves.toEqual({ message: INVITE_ONLY });
    await expect(signUpAction({}, credentials())).resolves.toEqual({ message: INVITE_ONLY });
    expect(calls).toEqual([]);
  });

  it("isn't offered on the sign-in page", async () => {
    const page = await loginPage({ notice: "invite-only", next: "/research" });
    const html = renderToStaticMarkup(page);

    expect(page.props.notice).toEqual({ tone: "warning", message: INVITE_ONLY });
    expect(html).toContain(SIGN_IN);
    expect(html).toContain('href="/api/auth/google?next=%2Fresearch"');
    expect(html).not.toContain("<form");
    expect(html).not.toContain("<input");
    expect(html).not.toContain("or with email");
    expect(html).not.toContain("/signup");
    expect(html).not.toContain("Create an account");
  });

  it("sends the sign-up page to the sign-in page, and keeps where they were going", async () => {
    await expect(redirectOf(signupPage)).resolves.toBe("/login");
    await expect(redirectOf(() => signupPage({ next: "/quizzes?set=1&card=2" }))).resolves.toBe("/login?next=%2Fquizzes%3Fset%3D1%26card%3D2");
    await expect(redirectOf(() => signupPage({ next: "https://elsewhere.test" }))).resolves.toBe("/login");
  });
});

describe("with the switch off", () => {
  beforeEach(() => { mocks.inviteOnly = "false"; });

  it("nobody is refused and the list is never read", async () => {
    await account(LEE, "lee@example.com");

    await without("InvitedEmail", async () => {
      // A Google account with another email is as welcome as it was.
      await expect(comeBackFromGoogle(viaGoogle(LEE, "lee@example.com", "other@example.com"))).resolves.toBe("/home");
      await expect(comeBackFromGoogle(viaGoogle(SAM, "sam@example.com"))).resolves.toBe("/onboarding");

      signedInAs(viaGoogle(LEE, "lee@example.com"));
      const auth = await sessions();
      await expect(auth.getCurrentUserState()).resolves.toMatchObject({ refused: false, appUser: { email: "lee@example.com" } });
      await expect(auth.requireOnboardedAppUser()).resolves.toMatchObject({ email: "lee@example.com" });
      await expect(guard("json")).resolves.toMatchObject({ ok: true });
      await expect(redirectOf(loginPage)).resolves.toBe("/home");
      const { signInAction } = await import("@/src/features/auth/actions/auth");
      await expect(redirectOf(() => signInAction({}, credentials()))).resolves.toBe("/home");
    });
    await expect(emails()).resolves.toEqual(["lee@example.com", "sam@example.com"]);
    expect(deletions()).toEqual([]);
  });

  it("every page opens for a student who isn't on the list, with their own work", async () => {
    const { id } = await account(LEE, "lee@example.com");
    await prisma.document.create({ data: { title: "Sleep", content: "Notes about sleep.", userId: id } });
    signedInAs(viaGoogle(LEE, "lee@example.com"));

    await without("InvitedEmail", async () => {
      await expect((await sessions()).getOptionalOnboardedAppUser()).resolves.toMatchObject({ id });
      for (const link of ["/home", "/library", "/study", "/research", "/study-partner"]) {
        await expect(follow(link)).resolves.toEqual([link]);
      }
      const { listDocumentPageForCurrentUser } = await import("@/src/features/documents/server/documents");
      expect(JSON.stringify(await listDocumentPageForCurrentUser())).toContain("Sleep");
    });
  });

  it("someone signed in without an account still gets empty data", async () => {
    signedInAs(viaGoogle(LEE, "lee@example.com"));

    await expect((await sessions()).getOptionalOnboardedAppUser()).resolves.toBeNull();
  });

  it("the link to Google is only for an account", async () => {
    signedInAs({ id: LEE, email: "lee@example.com" });
    const { GET } = await import("@/app/api/auth/google/link/route");

    // Someone without an account hasn't agreed to the terms.
    expect((await GET(request("/api/auth/google/link"))).headers.get("location")).toBe("http://localhost/login?notice=google-link-review");
    expect(calls).not.toContain("GET /user/identities/authorize");
  });

  it("the pages offer email and password as before", async () => {
    const login = renderToStaticMarkup(await loginPage());
    expect(login).toContain('name="password"');
    expect(login).toContain('href="/signup"');
    expect(login).not.toContain("invite-only");
    expect(renderToStaticMarkup(await signupPage())).toContain('name="password"');
  });
});
