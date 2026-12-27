import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import type { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import type { PrismaClient } from "@prisma/client";
import { NextRequest } from "next/server";
import { Children, createElement, isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { proxy } from "@/proxy";
import { AGREEMENT_VERSION, mayUseApp } from "@/src/features/legal/domain/agreement";
import { ToastProvider } from "@/src/ui/toast-context";
import { createDatabase } from "./support/database";

// Nobody uses Thales before agreeing to the current terms. The database is the
// real schema in memory; only the servers behind `fetch` are doubles. Pages,
// actions and API routes are listed from the files, wherever they are, so a new
// one is checked too.

// A full run on a busy computer can take more than the usual 5 seconds.
vi.setConfig({ testTimeout: 20_000 });

const VERSION = "2026-12-25";
const STEP = "/onboarding";

const mocks = vi.hoisted(() => ({
  databaseUrl: "",
  inviteOnly: "true",
  jar: new Map<string, string>(),
  headers: new Headers(),
}));

vi.mock("@/src/lib/config/env", () => ({
  isProduction: false,
  env: {
    get databaseUrl() { return mocks.databaseUrl; },
    get inviteOnly() { return mocks.inviteOnly; },
    ownerEmail: "owner@example.com",
    supabaseStorageBucket: "documents", supabaseServiceRoleKey: "service", rateLimitHmacKey: "x".repeat(32),
    geminiApiKey: "gemini", groqApiKey: "groq",
    geminiDailyRequests: 1_000, geminiStudentRequests: 1_000, geminiScannedReserve: 4,
  },
}));
vi.mock("@/src/lib/config/public-env", () => ({
  publicEnv: { googleAuthFlag: true }, supabaseUrl: "https://signin.supabase.test", supabaseAnonKey: "anon",
}));
vi.mock("@/src/ui/app/notice-toast", () => ({ NoticeToast: () => null }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));
vi.mock("next/navigation", async (original) => {
  const redirect = (url: string) => { throw new Error(`redirect ${url}`); };
  return { ...(await original<object>()), redirect, permanentRedirect: redirect, notFound: () => { throw new Error("redirect not-found"); } };
});
vi.mock("next/headers", () => ({
  headers: async () => mocks.headers,
  cookies: async () => ({
    get: (name: string) => (mocks.jar.has(name) ? { name, value: mocks.jar.get(name) } : undefined),
    getAll: () => [...mocks.jar].map(([name, value]) => ({ name, value })),
    set: (name: string, value: string) => { mocks.jar.set(name, value); },
  }),
}));

type Person = { id: string; email: string; identities: { provider: string; identity_data: { email: string } }[] };
type Agreement = { agreedVersion?: string | null; agreedAt?: Date | null; onboardingCompleted?: boolean; onboardingCompletedAt?: Date | null };

const SESSION = "sb-signin-auth-token";
const SAM = "11111111-1111-4111-8111-111111111111";
const LEE = "22222222-2222-4222-8222-222222222222";
const someone = (id: string, email: string): Person => ({ id, email, identities: [{ provider: "google", identity_data: { email } }] });
const sam = someone(SAM, "sam@example.com");

let db: PGlite;
let server: PGLiteSocketServer;
let prisma: PrismaClient;
let person: Person;
/** Everything asked of Supabase, and of anyone else. */
let calls: string[];
let storageDown: boolean;

const session = () => ({
  access_token: "access", refresh_token: "refresh", token_type: "bearer", expires_in: 3600,
  expires_at: Math.floor(Date.now() / 1000) + 3600, user: person,
});

async function fakeFetch(input: string | URL | Request, init?: RequestInit) {
  const url = new URL(input instanceof Request ? input.url : input);
  const call = `${init?.method ?? "GET"} ${url.hostname === "signin.supabase.test" ? url.pathname.replace("/auth/v1", "") : url.href}`;
  calls.push(call);
  if (call === "POST /token" || call === "POST /signup") return Response.json(session());
  if (call === "GET /user") return Response.json(person);
  if (call === "POST /logout") return new Response(null, { status: 204 });
  if (call.startsWith("DELETE /admin/users/")) return Response.json({});
  if (call.startsWith("POST /storage/v1/object/sign/") && !storageDown) return Response.json({ signedURL: "/object/sign/documents/sam.pdf?token=t" });
  return Response.json({ error: { message: "Service Unavailable" } }, { status: 503 });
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
  mocks.headers = new Headers();
  person = sam;
  calls = [];
  storageDown = false;
  for (const level of ["log", "info", "warn", "error"] as const) vi.spyOn(console, level).mockImplementation(() => {});
  vi.stubGlobal("fetch", vi.fn(fakeFetch));
  await db.exec('TRUNCATE "User", "InvitedEmail", "RateLimitBucket" CASCADE');
  await prisma.invitedEmail.create({ data: { email: "sam@example.com" } });
});

const account = (who: Person, agreement: Agreement = {}) =>
  prisma.user.create({ data: { authUserId: who.id, email: who.email, onboardingCompleted: true, timeZone: "UTC", ...agreement } });
const saved = () => prisma.user.findFirstOrThrow({ where: { authUserId: SAM } });

function signedInAs(who: Person) {
  person = who;
  mocks.jar.set(SESSION, JSON.stringify(session()));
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

/** Where a page or action sends the student, or "stayed". */
async function redirectOf(work: () => unknown) {
  try {
    await work();
  } catch (error) {
    const { message } = error as Error;
    if (message.startsWith("redirect ")) return message.slice("redirect ".length);
    throw error;
  }
  return "stayed";
}

function request(path: string, init?: { method: string; body?: string; headers?: Record<string, string> }) {
  const made = new NextRequest(`http://localhost${path}`, init);
  for (const [name, value] of mocks.jar) made.cookies.set(name, value);
  return made;
}

/** The browser asks for this address: the real proxy decides what the server is told about it. */
async function arriveAt(path: string, init?: { method: string; headers?: Record<string, string> }) {
  const answer = await proxy(request(path, init));
  mocks.headers = new Headers();
  for (const [name, value] of answer.headers) {
    if (name.startsWith("x-middleware-request-")) mocks.headers.set(name.slice("x-middleware-request-".length), value);
  }
  return answer.headers.get("location")?.replace("http://localhost", "");
}

/** Runs the async server components inside a page, as Next does. */
async function renderServerParts(node: ReactNode): Promise<void> {
  for (const child of Children.toArray(node)) {
    if (!isValidElement<{ children?: ReactNode }>(child)) continue;
    if (typeof child.type === "function" && child.type.constructor.name === "AsyncFunction") {
      await renderServerParts(await (child.type as (props: object) => Promise<ReactNode>)(child.props));
    } else {
      await renderServerParts(child.props.children);
    }
  }
}

const files = (folder: string) =>
  readdirSync(folder, { recursive: true, encoding: "utf8" }).map((name) => `${folder}/${name.replaceAll("\\", "/")}`);
const sources = [...files("src"), ...files("app"), "proxy.ts"].filter((name) => /\.tsx?$/.test(name));
const code = (name: string) => readFileSync(name, "utf8").replace(/\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm, "");
const using = (pattern: RegExp) => sources.filter((name) => pattern.test(code(name))).sort();
const importAt = (name: string) => import(/* @vite-ignore */ `../${name}`);

const params = { documentId: "sleep", projectId: "thesis", sourceId: "paper", missing: ["nowhere"] };
const address = (name: string) => name
  .replace(/^app/, "").replace(/\/(page|route)\.\w+$/, "").replace(/\/\([^)]+\)/g, "")
  .replace(/\[(?:\.\.\.)?(\w+)\]/g, (_, key: keyof typeof params) => String(params[key]));

const isPage = (name: string) => /\/page\.[jt]sx?$/.test(name);
const isRoute = (name: string) => /\/route\.[jt]sx?$/.test(name);

/** Where a file says "use server": for the whole file, or inside a function. */
function serverActionsIn(text: string) {
  const found = new Set<"file" | "inline">();
  if (!text.includes("use server")) return [];

  const visit = (node: ts.Node) => {
    if (ts.isSourceFile(node) || ts.isBlock(node)) {
      for (const statement of node.statements) {
        // Only the strings a file or function starts with are directives.
        if (!ts.isExpressionStatement(statement) || !ts.isStringLiteral(statement.expression)) break;
        if (statement.expression.text === "use server") found.add(ts.isSourceFile(node) ? "file" : "inline");
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(ts.createSourceFile("a.tsx", text, ts.ScriptTarget.Latest, false, ts.ScriptKind.TSX));
  return [...found];
}

const allPages = files("app").filter(isPage);
const pages = allPages.filter((name) => name.startsWith("app/(app)/"));
const routes = files("app").filter(isRoute);
const withActions = (kind: "file" | "inline") =>
  [...files("src"), ...files("app")].filter((name) => /\.[jt]sx?$/.test(name) && serverActionsIn(readFileSync(name, "utf8")).includes(kind));
const actionFiles = withActions("file");

const openPage = async (name: string, query = {}) => {
  const page = (await importAt(name)).default as (props: object) => Promise<ReactNode>;
  await renderServerParts(await page({ params: Promise.resolve(params), searchParams: Promise.resolve(query) }));
};
const onboardingPage = async (query: { next?: string; notice?: string } = {}) =>
  (await import("@/app/(auth)/onboarding/page")).default({ searchParams: Promise.resolve(query) });

const ticks = (next?: string, boxes: [string, string][] = [["adult", "yes"], ["terms", "yes"], ["ai", "yes"]], versions = [VERSION]) => {
  const form = new FormData();
  for (const version of versions) form.append("version", version);
  for (const [name, value] of boxes) form.append(name, value);
  if (next !== undefined) form.set("next", next);
  return form;
};
/** The step as it is on the page, inside the app's toasts. */
const alone = (page: ReactElement) => createElement(ToastProvider, null, page);
const openPdf = async (documentId: string, dest = "document") => {
  const { GET } = await import("@/app/api/uploads/documents/[documentId]/file/route");
  return GET(request(`/api/uploads/documents/${documentId}/file`, { method: "GET", headers: { "sec-fetch-dest": dest } }), { params: Promise.resolve({ documentId }) });
};
const agree = async (form = ticks()) => (await import("@/src/features/auth/actions/onboarding")).agreeAction({}, form);

const notAgreed: [string, Agreement][] = [
  ["never agreed", {}],
  ["agreed to an older version", { agreedVersion: "2025-01-01", agreedAt: new Date("2025-01-02") }],
  ["is new", { onboardingCompleted: false }],
  ["agreed but was never set up", { agreedVersion: VERSION, onboardingCompleted: false }],
];

describe("the lists these tests go by", () => {
  it("know every page outside the app's shell", () => {
    expect(allPages.filter((name) => !pages.includes(name)).sort()).toEqual([
      "app/(auth)/login/page.tsx",
      "app/(auth)/onboarding/page.tsx",
      "app/(auth)/signup/page.tsx",
      "app/(legal)/privacy/page.tsx",
      "app/(legal)/terms/page.tsx",
      "app/page.tsx",
    ]);
  });

  it("find pages and routes anywhere, whatever their ending", () => {
    for (const name of ["app/page.tsx", "app/(app)/new/page.ts", "app/shared/[id]/page.jsx"]) expect(isPage(name), name).toBe(true);
    for (const name of ["app/api/new/route.ts", "app/files/[id]/route.ts", "app/api/image/route.tsx"]) expect(isRoute(name), name).toBe(true);
    expect(isPage("app/landing-page.tsx") || isRoute("app/api/subroute.ts")).toBe(false);
  });

  it("find an action anywhere, however it's written", () => {
    expect(serverActionsIn('"use server";\nexport async function a() {}')).toEqual(["file"]);
    expect(serverActionsIn("// About /* this */\n/* and that */\n'use server';\nexport async function a() {}")).toEqual(["file"]);
    expect(serverActionsIn('export default function Page() { async function save() { "use server"; } return <form action={save} />; }')).toEqual(["inline"]);
    expect(serverActionsIn('const save = async () => {\n  // Saves.\n  "use server";\n};')).toEqual(["inline"]);
    expect(serverActionsIn('// not a "use server" file\nconst text = "use server";')).toEqual([]);
  });

  it("have no action inside a function, which couldn't be called here", () => {
    expect(withActions("inline")).toEqual([]);
    expect(actionFiles).toContain("src/features/documents/actions/uploads.ts");
  });
});

describe("who may use the app", () => {
  it("is set up, and agreed to exactly this version", () => {
    expect(AGREEMENT_VERSION).toBe(VERSION);
    expect(mayUseApp({ onboardingCompleted: true, agreedVersion: VERSION })).toBe(true);
    for (const agreedVersion of [null, "", "2025-01-01", "2027-01-01", `${VERSION} `]) {
      expect(mayUseApp({ onboardingCompleted: true, agreedVersion })).toBe(false);
    }
    expect(mayUseApp({ onboardingCompleted: false, agreedVersion: VERSION })).toBe(false);
  });

  it("is decided in one place", () => {
    // Everyone else only saves these, or passes them on to `mayUseApp`.
    expect(using(/onboardingCompleted\b/)).toEqual([
      "app/api/export/route.ts",
      "src/features/auth/actions/onboarding.ts",
      "src/features/legal/domain/agreement.ts",
      "src/server/auth/users.ts",
    ]);
    expect(using(/agreedVersion|AGREEMENT_VERSION/)).toEqual([
      "app/api/export/route.ts",
      "src/features/auth/actions/onboarding.ts",
      "src/features/legal/domain/agreement.ts",
      "src/features/legal/ui/agreement-form.tsx", // says which one it shows
      "src/server/auth/users.ts",
    ]);
    // Neither saves nor reads it to decide: no condition on either field.
    for (const name of ["app/api/export/route.ts", "src/features/auth/actions/onboarding.ts", "src/server/auth/users.ts"]) {
      expect(code(name), name).not.toMatch(/(?:if \(|&&|\|\||!|return )[^;\n]*(?:onboardingCompleted\b|agreedVersion)/);
    }
  });

  it("is asked by everything that reads an account without the usual check", () => {
    expect(using(/\b(?:requireAppUser|requireUser|getOptionalUser|getCurrentUserState|getAllowedAppUser|getAppUserByAuthId|beforeAgreeing)\b/)).toEqual([
      "app/(auth)/login/page.tsx", // sends them on with getPostAuthRedirect
      "app/(auth)/onboarding/page.tsx", // the step
      "app/(auth)/signup/page.tsx", // getPostAuthRedirect
      "app/api/export/route.ts", // works without agreeing
      "app/api/uploads/documents/[documentId]/file/route.ts", // so does opening their own PDF
      "app/page.tsx", // sends any student to /home, which asks
      "src/features/auth/actions/onboarding.ts", // agreeing
      "src/features/documents/server/pending-uploads.ts", // requireUser, after requireOnboardedAppUser
      "src/features/documents/server/uploads.ts", // the same
      "src/features/settings/actions/data-privacy.ts", // account deletion only
      "src/features/settings/actions/preferences.ts", // asks mayUseApp itself
      "src/features/settings/ui/settings-content.tsx", // after requireOnboardedAppUser
      "src/server/auth/access.ts",
      "src/server/auth/session.ts",
      "src/server/auth/users.ts",
      "src/server/guards/require-api-user.ts",
    ]);
  });
});

describe("the address the server is told", () => {
  it.each([
    ["a page load", "/quizzes?set=1&card=2", undefined],
    ["a click", "/research/thesis?panel=sources", { method: "GET", headers: { rsc: "1" } }],
    ["a server action", "/documents/sleep?view=original", { method: "POST", headers: { "next-action": "abc" } }],
  ])("is the one the browser is at: %s", async (_what, path, init) => {
    signedInAs(sam);
    await account(sam);
    await arriveAt(path, init);

    const { requireOnboardedAppUser } = await import("@/src/server/auth/session");
    await expect(redirectOf(requireOnboardedAppUser)).resolves.toBe(`${STEP}?next=${encodeURIComponent(path)}`);
  });

  it("never comes from the browser", async () => {
    signedInAs(sam);
    await arriveAt("/library");
    const names = [...mocks.headers].filter(([, value]) => value === "/library").map(([name]) => name);
    expect(names).toHaveLength(1);

    await arriveAt("/study", { method: "GET", headers: { [names[0]]: "/settings" } });
    expect(mocks.headers.get(names[0])).toBe("/study");
  });

  it("is dropped when it isn't a page of the app", async () => {
    signedInAs(sam);
    await account(sam);
    const { requireOnboardedAppUser } = await import("@/src/server/auth/session");

    for (const path of ["/", "/nowhere", "//elsewhere.test/library"]) {
      await arriveAt(path);
      await expect(redirectOf(requireOnboardedAppUser)).resolves.toBe(STEP);
    }
    mocks.headers = new Headers();
    await expect(redirectOf(requireOnboardedAppUser)).resolves.toBe(STEP);
  });
});

describe.each(notAgreed)("a student who %s", (_who, agreement) => {
  let before: string[];

  beforeEach(async () => {
    const { id } = await account(sam, agreement);
    await prisma.document.create({
      data: { id: "sleep", title: "Sleep", content: "Notes about sleep. ".repeat(40), userId: id, storageBucket: "documents", storagePath: `${SAM}/sleep.pdf` },
    });
    await prisma.researchProject.create({ data: { id: "thesis", title: "Thesis", userId: id } });
    await prisma.chatSession.create({ data: { id: "chat", title: "Chat", userId: id } });
    signedInAs(sam);
    before = await everyRow();
  });

  /** No row changed, and nobody was asked anything but who is signed in. */
  const nothingRan = async () => {
    expect(calls.filter((call) => call !== "GET /user")).toEqual([]);
    await expect(everyRow()).resolves.toEqual(before);
  };

  it.each(pages.filter((name) => !name.includes("[...missing]")))("is asked to agree first by %s", async (name) => {
    const path = `${address(name)}?set=mine&notice=saved`;
    await arriveAt(path);

    // The page alone: a click inside the app doesn't run the shell again.
    await expect(redirectOf(() => openPage(name, { set: "mine", notice: "saved" }))).resolves.toBe(`${STEP}?next=${encodeURIComponent(path)}`);
    await nothingRan();
  });

  it("is asked to agree by the shell around every page", async () => {
    await arriveAt("/research/thesis?panel=sources");
    const layout = (await importAt("app/(app)/layout.tsx")).default;

    await expect(redirectOf(() => layout({ children: null }))).resolves.toBe(`${STEP}?next=%2Fresearch%2Fthesis%3Fpanel%3Dsources`);
    await nothingRan();
  });

  // These answer a student who hasn't agreed; other tests cover them.
  const free = ["signInAction", "signUpAction", "signOutAction", "agreeAction", "deleteAccountAction"];

  it.each(actionFiles)("runs no action in %s", async (name) => {
    const actions = Object.entries(await importAt(name)).filter(([action]) => !free.includes(action));
    await arriveAt("/documents/sleep?view=original", { method: "POST" });

    for (const [action, run] of actions) {
      const form = new FormData();
      for (const field of ["documentId", "projectId", "sourceId", "sessionId", "setId", "id"]) form.set(field, "sleep");
      const work = () => (run as (...values: unknown[]) => unknown)(form, form, form);
      // The time zone is sent by the page itself, so it stops without a redirect.
      const answer = action === "syncTimeZoneAction" ? "stayed" : `${STEP}?next=%2Fdocuments%2Fsleep%3Fview%3Doriginal`;
      await expect(redirectOf(action === "syncTimeZoneAction" ? () => (run as (zone: string) => unknown)("Asia/Manila") : work), action).resolves.toBe(answer);
    }
    await nothingRan();
  });

  const openRoutes = ["auth/callback", "auth/google", "csp-report", "errors/client", "health/db", "export", "uploads/documents/[documentId]/file"].map((name) => `app/api/${name}/route.ts`);

  it.each(routes.filter((name) => !openRoutes.includes(name)))("gets nothing from %s", async (name) => {
    const handlers = Object.entries(await importAt(name)).filter(([method]) => /^(GET|POST|PUT|PATCH|DELETE)$/.test(method));
    expect(handlers).not.toEqual([]);

    for (const [method, handle] of handlers) {
      const body = method === "GET" ? {} : { body: JSON.stringify({ message: "Why?", documentId: "sleep", projectId: "thesis", uploadIds: ["a"] }) };
      const answer: Response = await (handle as (...values: unknown[]) => Promise<Response>)(
        request(address(name), { method, headers: { "content-type": "application/json" }, ...body }),
        { params: Promise.resolve(params) },
      );
      if (answer.status === 403) await expect(answer.json()).resolves.toEqual({ message: "Agree to the terms to keep using Thales. Reload this page." });
      else expect(answer.headers.get("location")).toMatch(/^http:\/\/localhost\/onboarding\?next=%2F(documents%2Fsleep|research%2Fthesis|settings)/);
    }
    await nothingRan();
  });

  it("can open their own PDFs, and no one else's", async () => {
    const other = await account(someone(LEE, "lee@example.com"));
    await prisma.document.create({ data: { id: "secret", title: "Secret", content: "", userId: other.id, storageBucket: "documents", storagePath: `${LEE}/secret.pdf` } });

    expect((await openPdf("sleep")).headers.get("location")).toBe("https://signin.supabase.test/storage/v1/object/sign/documents/sam.pdf?token=t");
    expect(calls.filter((call) => call !== "GET /user")).toEqual([`POST /storage/v1/object/sign/documents/${SAM}/sleep.pdf`]);

    calls = [];
    for (const id of ["secret", "missing"]) expect((await openPdf(id)).status).toBe(404);
    expect(calls.filter((call) => call !== "GET /user")).toEqual([]);
  });

  it("is told on the step when a PDF can't be opened, without a loop", async () => {
    storageDown = true;
    const answer = await openPdf("sleep");
    expect(answer.headers.get("location")).toBe("http://localhost/onboarding?notice=file-unavailable");

    const html = renderToStaticMarkup(alone(await onboardingPage({ notice: "file-unavailable" })));
    expect(html).toContain("That PDF can&#x27;t be opened right now. Try again in a moment.");
    // Read by scripts, as the PDF viewer does, it's a small message as before.
    await expect((await openPdf("sleep", "empty")).json()).resolves.toEqual({ message: "This PDF is temporarily unavailable." });
  });

  it("sees the titles of all their own PDFs on the step, and nothing else", async () => {
    const { id: userId } = await saved();
    const other = await account(someone(LEE, "lee@example.com"));
    const pdf = { content: "", storageBucket: "documents" };
    await prisma.document.createMany({ data: [
      { ...pdf, id: "paper", title: "A research paper", origin: "RESEARCH_SOURCE", userId, storagePath: `${SAM}/paper.pdf` },
      { id: "typed", title: "Typed notes", content: "Private words", userId },
      { ...pdf, id: "secret", title: "Secret", userId: other.id, storagePath: `${LEE}/secret.pdf` },
    ] });
    const read = vi.spyOn(prisma.document, "findMany");

    const html = renderToStaticMarkup(alone(await onboardingPage()));
    expect([...html.matchAll(/href="(\/api\/uploads[^"]*)"[^>]*><span[^>]*>([^<]*)</g)].map(([, href, title]) => [href, title])).toEqual([
      ["/api/uploads/documents/paper/file", "A research paper"],
      ["/api/uploads/documents/sleep/file", "Sleep"],
    ]);
    for (const hidden of ["Typed notes", "Private words", "Secret"]) expect(html).not.toContain(hidden);
    expect(read.mock.calls).toEqual([[expect.objectContaining({ select: { id: true, title: true } })]]);
  });

  it("can still download everything, and only their own", async () => {
    const other = await account(someone(LEE, "lee@example.com"));
    await prisma.document.create({ data: { title: "Secret", content: "Lee's notes", userId: other.id } });
    const { GET } = await import("@/app/api/export/route");

    const answer = await GET(request("/api/export"));
    expect(answer.status).toBe(200);
    const text = await answer.text();
    expect(JSON.parse(text)).toMatchObject({
      account: { email: "sam@example.com", agreedVersion: agreement.agreedVersion ?? null, agreedAt: agreement.agreedAt?.toISOString() ?? null },
      documents: [{ id: "sleep" }],
    });
    expect(text).not.toContain("Lee's notes");
  });

  it("can still delete the account, and only their own", async () => {
    await account(someone(LEE, "lee@example.com"));
    const { deleteAccountAction } = await import("@/src/features/settings/actions/data-privacy");

    await expect(deleteAccountAction("nope")).resolves.toHaveProperty("message");
    await expect(prisma.user.count()).resolves.toBe(2);
    await expect(deleteAccountAction("delete my account")).resolves.toMatchObject({ ok: true });
    await expect(prisma.user.findMany({ select: { email: true } })).resolves.toEqual([{ email: "lee@example.com" }]);
    expect(calls).toContain(`DELETE /admin/users/${SAM}`);
    expect(calls).not.toContain(`DELETE /admin/users/${LEE}`);
  });

  it("can always sign out", async () => {
    const { signOutAction } = await import("@/src/features/auth/actions/auth");
    await expect(redirectOf(() => signOutAction())).resolves.toBe("/home");
    expect(calls).toContain("POST /logout");
  });

  it("agrees once, and lands where they were going", async () => {
    await expect(redirectOf(() => agree(ticks("/research/thesis?panel=sources")))).resolves.toBe("/research/thesis?panel=sources");

    const user = await saved();
    expect(user).toMatchObject({ agreedVersion: VERSION, onboardingCompleted: true });
    expect(user.agreedAt!.getTime()).toBeGreaterThan(Date.now() - 60_000);
    expect(mayUseApp(user)).toBe(true);

    // Another press, or the same form still open in another tab.
    const after = await everyRow();
    await expect(redirectOf(() => agree(ticks("/library")))).resolves.toBe("/library");
    await expect(everyRow()).resolves.toEqual(after);
  });

  it("meets the step once on every way in, without a loop", async () => {
    const visit = async (path: string) => {
      const sentOn = await arriveAt(path);
      if (sentOn) return sentOn;
      const { pathname, searchParams } = new URL(path, "http://localhost");
      const query = Object.fromEntries(searchParams);
      if (pathname === "/login") return redirectOf(async () => (await import("@/app/(auth)/login/page")).default({ searchParams: Promise.resolve(query) }));
      if (pathname === "/signup") return redirectOf(async () => (await import("@/app/(auth)/signup/page")).default({ searchParams: Promise.resolve(query) }));
      if (pathname === STEP) return redirectOf(() => onboardingPage(query));
      if (pathname === "/") return redirectOf((await import("@/app/page")).default);
      return redirectOf((await import("@/src/server/auth/session")).resolveAppShellViewer);
    };
    const follow = async (start: string) => {
      const trail = [start];
      for (let next = await visit(start); next !== "stayed"; next = await visit(next)) {
        trail.push(next);
        expect(trail.length, trail.join(" -> ")).toBeLessThan(5);
      }
      return trail.at(-1);
    };

    for (const inviteOnly of ["true", "false"]) {
      mocks.inviteOnly = inviteOnly;
      await expect(follow("/library?view=grid")).resolves.toBe(`${STEP}?next=%2Flibrary%3Fview%3Dgrid`);
      await expect(follow("/login?next=/study")).resolves.toBe(`${STEP}?next=%2Fstudy`);
      await expect(follow("/signup?next=/study")).resolves.toBe(`${STEP}?next=%2Fstudy`);
      await expect(follow("/login")).resolves.toBe(STEP);
      await expect(follow(STEP)).resolves.toBe(STEP);
      await expect(follow("/")).resolves.toBe(`${STEP}?next=%2Fhome`);
    }

    await redirectOf(() => agree());
    for (const start of ["/", "/login", STEP, "/home"]) await expect(follow(start)).resolves.toBe("/home");
    await expect(follow(`${STEP}?next=%2Fstudy`)).resolves.toBe("/study");
    await expect(follow(`${STEP}?next=https%3A%2F%2Felsewhere.test`)).resolves.toBe("/home");
  });
});

describe("agreeing", () => {
  const MESSAGE = "Tick all three boxes to continue.";

  beforeEach(async () => {
    await account(sam, { onboardingCompletedAt: new Date("2026-01-01") });
    signedInAs(sam);
  });

  it.each<[string, [string, string][]]>([
    ["nothing", []],
    ["two boxes", [["adult", "yes"], ["ai", "yes"]]],
    ["a wrong value", [["adult", "yes"], ["terms", "no"], ["ai", "yes"]]],
    ["an empty value", [["adult", "yes"], ["terms", ""], ["ai", "yes"]]],
    ["a box sent twice", [["adult", "yes"], ["terms", "yes"], ["ai", "yes"], ["ai", "yes"]]],
    ["a box sent twice, once wrong", [["adult", "no"], ["adult", "yes"], ["terms", "yes"], ["ai", "yes"]]],
    ["a birthday", [["birthday", "2000-01-01"], ["terms", "yes"], ["ai", "yes"]]],
  ])("needs all three boxes: %s", async (_what, boxes) => {
    const before = await everyRow();

    await expect(agree(ticks("/library", boxes))).resolves.toMatchObject({ message: MESSAGE });
    await expect(everyRow()).resolves.toEqual(before);
  });

  it.each([
    ["an older version", ["2025-01-01"]],
    ["no version", []],
    ["two versions", [VERSION, VERSION]],
    ["an older one and this one", ["2025-01-01", VERSION]],
  ])("saves nothing for a form that showed %s, and shows the step again", async (_what, versions) => {
    const before = await everyRow();
    const again = await redirectOf(() => agree(ticks("/library?view=grid", undefined, versions)));

    expect(again).toBe(`${STEP}?next=%2Flibrary%3Fview%3Dgrid&notice=terms-changed`);
    await expect(everyRow()).resolves.toEqual(before);

    const html = renderToStaticMarkup(alone(await onboardingPage(Object.fromEntries(new URL(again, "http://localhost").searchParams))));
    expect(html).toContain("The terms changed after you opened this page. Please read them and tick the boxes again.");
    expect(html).toContain(`name="version" value="${VERSION}"`);
    expect(html).toContain('name="next" value="/library?view=grid"');
    expect(html).not.toContain("checked");
  });

  it("moves on from an old form when they agreed in another tab", async () => {
    await redirectOf(() => agree());
    const again = await redirectOf(() => agree(ticks("/library", undefined, ["2025-01-01"])));

    await expect(redirectOf(() => onboardingPage(Object.fromEntries(new URL(again, "http://localhost").searchParams)))).resolves.toBe("/library");
  });

  it("gives back only what was ticked", async () => {
    await expect(agree(ticks("/library", [["adult", "yes"], ["ai", "yes"]]))).resolves.toEqual({ message: MESSAGE, ticked: ["adult", "ai"] });
  });

  it("saves the date and the version, and nothing else", async () => {
    const before = await saved();
    await redirectOf(() => agree());
    const after = await saved();

    expect(after).toEqual({ ...before, agreedVersion: VERSION, agreedAt: expect.any(Date) });
  });

  it("goes to the start page when they weren't going anywhere", async () => {
    await prisma.userPreference.create({ data: { userId: (await saved()).id, startPage: "documents" } });

    await expect(redirectOf(() => agree())).resolves.toBe("/library");
    await expect(redirectOf(() => agree(ticks("https://elsewhere.test")))).resolves.toBe("/library");
    await expect(redirectOf(() => onboardingPage())).resolves.toBe("/library");
  });

  it("saves one date when two tabs agree at once", async () => {
    const update = vi.spyOn(prisma.user, "updateMany");
    await Promise.all([1, 2, 3].map(() => redirectOf(() => agree())));

    const changed = await Promise.all(update.mock.results.map(({ value }) => value as Promise<{ count: number }>));
    expect(changed.map(({ count }) => count).sort()).toEqual([0, 0, 1]);
  });

  it("is only for someone signed in and allowed in", async () => {
    await prisma.invitedEmail.deleteMany();
    const before = await everyRow();
    await expect(redirectOf(() => agree())).resolves.toBe("/login?notice=invite-only");
    mocks.jar.clear();
    await expect(redirectOf(() => agree())).resolves.toBe("/login");
    await expect(everyRow()).resolves.toEqual(before);
  });
});

describe("every way to sign in", () => {
  const credentials = () => {
    const form = new FormData();
    form.set("email", "sam@example.com");
    form.set("password", "valid-password");
    form.set("next", "/study");
    return form;
  };
  const google = async () => {
    mocks.jar.set(`${SESSION}-code-verifier`, "verifier");
    const { GET } = await import("@/app/api/auth/callback/route");
    return (await GET(request("/api/auth/callback?code=code&next=%2Fstudy"))).headers.get("location")!.replace("http://localhost", "");
  };
  const email = async (action: "signInAction" | "signUpAction") =>
    redirectOf(async () => (await import("@/src/features/auth/actions/auth"))[action]({}, credentials()));

  it.each<[string, () => Promise<string>]>([
    ["Google", google],
    ["email sign-in", () => email("signInAction")],
    ["email sign-up", () => email("signUpAction")],
  ])("leads to the step until they agree: %s", async (_way, signIn) => {
    mocks.inviteOnly = "false";
    // A new account, then the same one, then one that agreed.
    await expect(signIn()).resolves.toBe(`${STEP}?next=%2Fstudy`);
    await expect(signIn()).resolves.toBe(`${STEP}?next=%2Fstudy`);
    await prisma.user.updateMany({ data: { agreedVersion: VERSION, onboardingCompleted: true } });
    await expect(signIn()).resolves.toBe("/study");
    // The email it signs in with changed, or the account had no sign-in yet.
    await prisma.user.updateMany({ data: { email: "old@example.com" } });
    await expect(signIn()).resolves.toBe("/study");
    await prisma.user.updateMany({ data: { authUserId: null } });
    await expect(signIn()).resolves.toBe("/study");
  });
});

describe("a removed student", () => {
  it("can neither download, open a PDF nor delete, whether or not they agreed", async () => {
    await prisma.invitedEmail.deleteMany();
    const { id } = await account(sam);
    await prisma.document.create({ data: { id: "sleep", title: "Sleep", content: "", userId: id, storageBucket: "documents", storagePath: `${SAM}/sleep.pdf` } });
    signedInAs(sam);

    for (const agreedVersion of [null, VERSION]) {
      await prisma.user.update({ where: { id }, data: { agreedVersion } });
      const before = await everyRow();
      const { GET } = await import("@/app/api/export/route");
      const { deleteAccountAction } = await import("@/src/features/settings/actions/data-privacy");

      expect((await GET(request("/api/export"))).headers.get("location")).toBe("http://localhost/login?notice=invite-only");
      expect((await openPdf("sleep")).headers.get("location")).toBe("http://localhost/login?notice=invite-only");
      expect(calls).not.toContainEqual(expect.stringContaining("/storage/"));
      await expect(redirectOf(() => deleteAccountAction("delete my account"))).resolves.toBe("/login?notice=invite-only");
      await expect(redirectOf(() => onboardingPage())).resolves.toBe("/login?notice=invite-only");
      await expect(everyRow()).resolves.toEqual(before);
    }
  });
});

describe("a visitor who isn't signed in", () => {
  it("still browses, and can't download, open a PDF or delete", async () => {
    const { getOptionalOnboardedAppUser, resolveAppShellViewer } = await import("@/src/server/auth/session");
    await expect(getOptionalOnboardedAppUser()).resolves.toBeNull();
    await expect(resolveAppShellViewer()).resolves.toEqual({ status: "anonymous" });

    const { GET } = await import("@/app/api/export/route");
    expect((await GET(request("/api/export"))).headers.get("location")).toBe("http://localhost/login?next=%2Fsettings");
    expect((await openPdf("sleep")).headers.get("location")).toBe("http://localhost/login?next=%2Fdocuments%2Fsleep");
    const { deleteAccountAction } = await import("@/src/features/settings/actions/data-privacy");
    await expect(redirectOf(() => deleteAccountAction("delete my account"))).resolves.toBe("/login");
  });
});

describe("the agreed words", () => {
  it.each([
    ["privacy", "e7d833a520775a5a3f2335a51caf9a30be781232ff4694d43a3994380c2f9a4a"],
    ["terms", "e362383e6d1af2348b531b1aff4530a220814ca4765f5a341f372090858696b8"],
  ])("haven't changed since this version: %s", (name, print) => {
    const text = readFileSync(`docs/legal/${name}.md`, "utf8").replace(/\r\n/g, "\n");

    expect(
      createHash("sha256").update(text).digest("hex"),
      `docs/legal/${name}.md changed. Decide whether AGREEMENT_VERSION must change too, so that everyone agrees again. Then update this fingerprint.`,
    ).toBe(print);
  });
});
