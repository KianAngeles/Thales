import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest, type NextResponse } from "next/server";
const mocks = vi.hoisted(() => ({ start: vi.fn(), exchange: vi.fn(), sync: vi.fn() }));
vi.mock("@/src/server/auth/google-config", () => ({ getGoogleAuthState: () => ({ enabled: true }) }));
vi.mock("@/src/server/auth/users", () => ({ syncAppUserFromAuth: mocks.sync }));
vi.mock("@/src/features/settings/server/read", () => ({ getStartPathForUser: async () => "/dashboard" }));
vi.mock("@/src/features/settings/server/seed", () => ({ appearanceCookieForUser: async () => ({ name: "appearance", value: "dark", options: { path: "/" } }) }));
vi.mock("@/src/lib/supabase/route-handler", async () => {
  const actual = await vi.importActual<typeof import("@/src/lib/supabase/route-handler")>("@/src/lib/supabase/route-handler");
  return { ...actual, createRouteHandlerSupabaseClient: (_request: NextRequest, response: NextResponse) => {
    response.cookies.set("sb-test", "session-or-verifier", { path: "/", httpOnly: true });
    return { auth: { signInWithOAuth: mocks.start, exchangeCodeForSession: mocks.exchange } };
  } };
});
vi.mock("@/src/lib/config/public-env", () => ({ supabaseAnonKey: "test", supabaseUrl: "https://example.supabase.co" }));
import { GET as start } from "@/app/api/auth/google/route";
import { GET as callback } from "@/app/api/auth/callback/route";

beforeEach(() => {
  mocks.start.mockResolvedValue({ data: { url: "https://example.supabase.co/auth/v1/authorize" }, error: null });
  mocks.exchange.mockResolvedValue({ data: { user: { id: "auth1", email: "student@example.test" } }, error: null });
  mocks.sync.mockResolvedValue({ status: "synced", user: { id: "u1", onboardingCompleted: true } });
});

describe("same-tab Google OAuth", () => {
  it("carries the destination and PKCE cookie into the provider redirect without popup mode", async () => {
    const response = await start(new NextRequest("http://localhost:3000/api/auth/google?next=%2Fresearch"));
    const input = mocks.start.mock.calls[0][0];
    const redirect = new URL(input.options.redirectTo);
    expect(redirect.pathname).toBe("/api/auth/callback");
    expect(redirect.searchParams.get("next")).toBe("/research");
    expect(redirect.searchParams.has("popup")).toBe(false);
    expect(response.headers.get("location")).toBe("https://example.supabase.co/auth/v1/authorize");
    expect(response.headers.get("set-cookie")).toContain("sb-test=");
  });

  it("sends the completed session and appearance cookies to the original tab's destination", async () => {
    const response = await callback(new NextRequest("http://localhost:3000/api/auth/callback?code=test-code&next=%2Fresearch"));
    expect(mocks.exchange).toHaveBeenCalledWith("test-code");
    expect(response.headers.get("location")).toBe("http://localhost:3000/research");
    expect(response.headers.get("set-cookie")).toContain("sb-test=");
    expect(response.headers.get("set-cookie")).toContain("appearance=dark");
  });

  it("returns failed exchanges to login with a notice instead of an empty waiting page", async () => {
    mocks.exchange.mockResolvedValueOnce({ data: { user: null }, error: new Error("failed") });
    const response = await callback(new NextRequest("http://localhost:3000/api/auth/callback?code=bad&next=%2Fresearch"));
    const destination = new URL(response.headers.get("location")!);
    expect(destination.pathname).toBe("/login");
    expect(destination.searchParams.get("notice")).toBe("google-failed");
    expect(destination.searchParams.get("next")).toBe("/research");
    expect(response.headers.get("set-cookie")).toContain("sb-test=");
  });
});
