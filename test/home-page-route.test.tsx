import { readdirSync } from "node:fs";
import type { IncomingMessage } from "node:http";
import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  unstable_doesMiddlewareMatch as proxyRuns,
  unstable_getResponseFromNextConfig as responseFor,
} from "next/experimental/testing/server";
import { redirect } from "next/navigation";
import { getPathMatch } from "next/dist/shared/lib/router/utils/path-match";
import { matchHas } from "next/dist/shared/lib/router/utils/prepare-destination";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// What `/` serves, and the headers and links around it. Sign-in, the database
// and the network are doubles.

const mocks = vi.hoisted(() => ({
  siteUrl: undefined as string | undefined,
  authUser: null as { id: string; email: string } | null,
  // Thrown in place of reading the sign-in.
  failure: null as unknown,
  // Waited for before the answer, or before the failure.
  delay: null as Promise<void> | null,
  appUser: null as { id: string; email: string; onboardingCompleted: boolean; agreedVersion: string | null } | null,
  invited: false,
  realSupabase: false,
}));

vi.mock("@/src/lib/config/public-env", () => ({
  publicEnv: { get siteUrl() { return mocks.siteUrl; } },
  supabaseUrl: "https://db.test",
  supabaseAnonKey: "anon",
}));
vi.mock("@/src/lib/config/env", () => ({
  isProduction: false,
  env: { inviteOnly: "true", ownerEmail: "owner@example.com" },
}));
vi.mock("@/src/lib/db/client", () => ({
  prisma: { invitedEmail: { findUnique: async () => (mocks.invited ? { email: "x" } : null) } },
}));
vi.mock("@/src/server/auth/users", () => ({ getAppUserByAuthId: async () => mocks.appUser }));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined, getAll: () => [], set: () => {} }) }));
vi.mock("next/font/google", () => ({ Geist: () => ({ variable: "" }), Geist_Mono: () => ({ variable: "" }) }));
vi.mock("@/src/lib/supabase/server", async (original) => {
  const real = await original<typeof import("@/src/lib/supabase/server")>();
  return {
    createServerSupabaseClient: async (fetcher?: typeof fetch) => {
      if (mocks.delay) await mocks.delay;
      if (mocks.failure) throw mocks.failure;
      if (mocks.realSupabase) return real.createServerSupabaseClient(fetcher);
      return { auth: { getUser: async () => ({ data: { user: mocks.authUser }, error: null }) } };
    },
  };
});
vi.mock("@/src/features/auth/actions/auth", () => ({ signInAction: async () => ({}) }));
vi.mock("@/src/features/settings/server/read", () => ({ getStartPathForUser: async () => "/home" }));

import RootPage, { metadata } from "@/app/page";
import LoginPage from "@/app/(auth)/login/page";
import nextConfig from "@/next.config";
import { config, proxy } from "@/proxy";
import { buildContentSecurityPolicy } from "@/src/server/security/csp";
import { AGREEMENT_VERSION } from "@/src/features/legal/domain/agreement";

const headline = "Watch a PDF become a study session.";
const sentence = "Thales turns your own reading into flashcards, quizzes, answers and a cited draft.";
const title = "Thales: watch a PDF become a study session";
const student = { id: "user-1", email: "student@example.com", onboardingCompleted: true, agreedVersion: AGREEMENT_VERSION };
const signedIn = { id: "auth-1", email: "student@example.com" };

/** Where a page sends the visitor, as `url status`, or null when it renders. */
async function redirectOf(render: () => unknown) {
  try {
    await render();
    return null;
  } catch (error) {
    const [kind, , url, status] = String((error as { digest?: string }).digest).split(";");
    if (kind !== "NEXT_REDIRECT") throw error;
    return `${url} ${status}`;
  }
}
const pageHtml = async () => renderToStaticMarkup((await RootPage()) as ReactElement);
const login = () => LoginPage({ searchParams: Promise.resolve({}) });

let logged: unknown[][];

beforeEach(() => {
  Object.assign(mocks, { siteUrl: undefined, authUser: null, failure: null, delay: null, appUser: null, invited: false, realSupabase: false });
  logged = [];
  vi.spyOn(console, "error").mockImplementation((...args) => { logged.push(args); });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("/", () => {
  it("sends a signed-in student to Home", async () => {
    Object.assign(mocks, { authUser: signedIn, appUser: student, invited: true });

    expect(await redirectOf(RootPage)).toBe("/home 307");
  });

  it.each([
    ["a visitor", { authUser: null }],
    ["a refused student", { authUser: signedIn, appUser: student, invited: false }],
    ["a signed-in person without an account", { authUser: signedIn, appUser: null, invited: true }],
  ])("shows the page to %s", async (_, state) => {
    Object.assign(mocks, state);

    const html = await pageHtml();

    expect(html).toContain("<main ");
    expect(html).toContain(`>${headline}</h1>`);
    expect(html).toContain(sentence);
    expect(html).toMatch(/<a [^>]*href="\/home"[^>]*>Open Thales<\/a>/);
    expect(logged).toEqual([]);
  });

  it("shows the page when reading the sign-in fails, and logs one line with nothing personal", async () => {
    mocks.failure = new Error("no answer for student@example.com auth-1");

    expect(await pageHtml()).toContain(headline);
    expect(logged).toEqual([["[home] Could not check who is signed in, so the public page is showing."]]);
  });

  it.each([
    ["a redirect", () => redirect("/login")],
    ["the dynamic-rendering error", () => { throw Object.assign(new Error("dynamic"), { digest: "DYNAMIC_SERVER_USAGE" }); }],
  ])("lets %s from Next through", async (_, raise) => {
    try {
      raise();
    } catch (error) {
      mocks.failure = error;
    }

    await expect(RootPage()).rejects.toBe(mocks.failure);
    expect(logged).toEqual([]);
  });
});

describe("a slow sign-in check", () => {
  const line = ["[home] Could not check who is signed in, so the public page is showing."];
  /** A check that answers when told to. */
  function hold() {
    let answer = () => {};
    mocks.delay = new Promise((resolve) => { answer = resolve; });
    return () => answer();
  }

  beforeEach(() => {
    vi.useFakeTimers();
    Object.assign(mocks, { authUser: signedIn, appUser: student, invited: true });
  });

  it("shows the page after 3 seconds, and logs the same line", async () => {
    hold();
    const shown = vi.fn();
    const page = pageHtml().then(shown);

    await vi.advanceTimersByTimeAsync(2_999);
    expect(shown).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(shown).toHaveBeenCalledWith(expect.stringContaining(headline));
    expect(logged).toEqual([line]);
    await page;
  });

  it("does no harm when it fails after that", async () => {
    const unhandled = vi.fn();
    process.on("unhandledRejection", unhandled);
    const answer = hold();
    const page = pageHtml();
    await vi.advanceTimersByTimeAsync(3_000);
    expect(await page).toContain(headline);

    mocks.failure = new Error("late, for student@example.com");
    answer();
    vi.useRealTimers();
    await new Promise((resolve) => setTimeout(resolve, 20));
    process.off("unhandledRejection", unhandled);

    expect(unhandled).not.toHaveBeenCalled();
    expect(logged).toEqual([line]);
  });

  it("still sends a student to Home when it answers in time, and leaves no timer behind", async () => {
    const answer = hold();
    const sent = redirectOf(RootPage);
    await vi.advanceTimersByTimeAsync(2_900);
    expect(vi.getTimerCount()).toBe(1);
    answer();

    expect(await sent).toBe("/home 307");
    expect(vi.getTimerCount()).toBe(0);
    expect(logged).toEqual([]);
  });

  it("leaves no timer behind when it fails", async () => {
    mocks.failure = new Error("no answer");
    await pageHtml();

    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("/ and the sign-in page never send each other back and forth", () => {
  it("leaves a refused student on either one", async () => {
    Object.assign(mocks, { authUser: signedIn, appUser: student, invited: false });

    expect(await redirectOf(RootPage)).toBeNull();
    expect(await redirectOf(login)).toBeNull();
  });

  it("sends a signed-in student from both into the app", async () => {
    Object.assign(mocks, { authUser: signedIn, appUser: student, invited: true });

    expect(await redirectOf(RootPage)).toBe("/home 307");
    expect(await redirectOf(login)).toBe("/home 307");
  });
});

describe("a visitor without cookies", () => {
  it.each([
    ["the proxy", async () => { expect((await proxy(new NextRequest("http://localhost:3000/"))).status).toBe(200); }],
    ["the page", async () => { mocks.realSupabase = true; expect(await pageHtml()).toContain(headline); }],
  ])("costs %s no call to Supabase", async (_, visit) => {
    const network = vi.fn(async () => { throw new Error("no network"); });
    vi.stubGlobal("fetch", network);

    await visit();

    expect(network).not.toHaveBeenCalled();
    expect(logged).toEqual([]);
  });
});

describe("how the page is described", () => {
  it("has its own title, past the root template, and matching sharing text", () => {
    expect(metadata.title).toEqual({ absolute: title });
    expect(metadata.description).toBe(sentence);
    expect(metadata.openGraph).toMatchObject({ title, description: sentence, type: "website" });
    expect(metadata.twitter).toMatchObject({ card: "summary_large_image", title, description: sentence });
  });

  it.each([
    [undefined, "http://localhost:3000/"],
    ["https://thales.example", "https://thales.example/"],
  ])("builds links on the site URL %s", async (siteUrl, expected) => {
    mocks.siteUrl = siteUrl;
    vi.resetModules();

    const layout = await import("@/app/layout");

    expect(String(layout.metadata.metadataBase)).toBe(expected);
  });
});

describe("the old /about address", () => {
  it("redirects permanently to /", async () => {
    const redirects = await nextConfig.redirects!();

    expect(redirects.find((rule) => rule.source === "/about")).toMatchObject({ destination: "/", permanent: true });
  });

  it("keeps the query string", async () => {
    const response = await responseFor({ url: "https://thales.test/about?ref=mail", nextConfig });

    expect(response.status).toBe(308);
    expect(response.headers.get("location")).toBe("https://thales.test/?ref=mail");
  });
});

it("the CSP allows our own media, and nothing else in it changed", () => {
  const csp = buildContentSecurityPolicy({ nonce: "n", supabaseOrigin: "https://db.test", development: false });

  expect(csp.split("; ")).toEqual([
    "default-src 'self'",
    "script-src 'self' 'nonce-n' 'strict-dynamic'",
    "style-src 'self' 'nonce-n'",
    "style-src-attr 'unsafe-inline'",
    "img-src 'self' blob: data:",
    "font-src 'self'",
    "connect-src 'self' https://db.test",
    "worker-src 'self' blob:",
    "frame-src 'none'",
    "media-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    "manifest-src 'self'",
    "report-uri /api/csp-report",
    "upgrade-insecure-requests",
  ]);
});

describe("the film's files", () => {
  // Every file there, so a new film fails here until the two rules name it.
  const films = readdirSync("public/film").map((name) => `/film/${name}`);
  // Matched as the server does it, ignoring case. Next's testing helper doesn't.
  const cacheOf = async (url: string, dest?: string) => {
    const request = { headers: dest ? { "sec-fetch-dest": dest } : {} } as unknown as IncomingMessage;
    const rule = (await nextConfig.headers!()).find(
      ({ source, has, missing }) =>
        source !== "/:path*" &&
        getPathMatch(source, { strict: true, removeUnnamedParams: true, sensitive: false })(url) &&
        matchHas(request, {}, has, missing),
    );
    return rule?.headers.find(({ key }) => key === "Cache-Control")?.value ?? null;
  };

  it("skip the sign-in check", () => {
    for (const url of films) expect(proxyRuns({ config, nextConfig, url }), url).toBe(false);
    expect(proxyRuns({ config, nextConfig, url: "/" })).toBe(true);
  });

  it.each(["/settings/a.mp4", "/documents/n.mp4", "/film/x/a.mp4", "/film/thales-film-v1.mp4/x"])(
    "leave the sign-in check on %s",
    (url) => {
      expect(proxyRuns({ config, nextConfig, url })).toBe(true);
    },
  );

  it("are cached for a year, because a new film gets a new name", async () => {
    expect(films.length).toBeGreaterThan(0);
    for (const url of films) {
      for (const dest of [undefined, "video", "image"]) {
        expect(await cacheOf(url, dest), `${url} ${dest}`).toBe("public, max-age=31536000, immutable");
      }
    }
  });

  // Another spelling matches the rule, but has no file and draws the not-found page.
  it.each([
    "/film/thales-film-v1.mp4",
    "/film/thales-film-v1.jpg",
    "/FILM/THALES-FILM-V1.MP4",
    "/Film/thales-film-v1.Jpg",
  ])("give %s no such cache when it's opened as a page", async (url) => {
    expect(await cacheOf(url, "document")).toBeNull();
  });

  // These draw the not-found page, sidebar and all, which must never be shared.
  it.each(["/film", "/film/x", "/film/thales-film-v2.mp4", "/film/thales-film-v1.mp4/x"])(
    "give %s no such cache",
    async (url) => {
      expect(await cacheOf(url)).toBeNull();
    },
  );
});
