import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest, type NextResponse } from "next/server";
const mocks = vi.hoisted(() => ({ start: vi.fn(), exchange: vi.fn(), sync: vi.fn(), signOut: vi.fn(), inviteOnly: vi.fn(), mayUse: vi.fn() }));
vi.mock("@/src/server/auth/google-config", () => ({ getGoogleAuthState: () => ({ enabled: true }) }));
vi.mock("@/src/server/auth/users", () => ({ syncAppUserFromAuth: mocks.sync }));
vi.mock("@/src/server/auth/access", () => ({ isInviteOnly: mocks.inviteOnly, mayUseThales: mocks.mayUse }));
vi.mock("@/src/features/settings/server/read", () => ({ getStartPathForUser: async () => "/dashboard" }));
vi.mock("@/src/features/settings/server/seed", () => ({ appearanceCookieForUser: async () => ({ name: "appearance", value: "dark", options: { path: "/" } }) }));
vi.mock("@/src/lib/supabase/route-handler", async () => {
  const actual = await vi.importActual<typeof import("@/src/lib/supabase/route-handler")>("@/src/lib/supabase/route-handler");
  return { ...actual, createRouteHandlerSupabaseClient: (_request: NextRequest, response: NextResponse) => {
    response.cookies.set("sb-test", "session-or-verifier", { path: "/", httpOnly: true });
    return { auth: { signInWithOAuth: mocks.start, exchangeCodeForSession: mocks.exchange, signOut: mocks.signOut } };
  } };
});
vi.mock("@/src/lib/db/client", () => ({ prisma: {} }));
vi.mock("@/src/lib/supabase/admin", () => ({ createSupabaseAdminClient: () => null }));
vi.mock("@/src/lib/config/public-env", () => ({ supabaseAnonKey: "test", supabaseUrl: "https://example.supabase.co" }));
import { GET as start } from "@/app/api/auth/google/route";
import { GET as callback } from "@/app/api/auth/callback/route";
import { AGREEMENT_VERSION } from "@/src/features/legal/domain/agreement";

beforeEach(() => {
  mocks.start.mockResolvedValue({ data: { url: "https://example.supabase.co/auth/v1/authorize" }, error: null });
  mocks.exchange.mockResolvedValue({ data: { user: { id: "auth1", email: "student@example.test" } }, error: null });
  mocks.sync.mockResolvedValue({ status: "synced", user: { id: "u1", onboardingCompleted: true, agreedVersion: AGREEMENT_VERSION } });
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

  it("writes no account and keeps no session before the invite is checked", async () => {
    const user = { id: "auth1", email: "student@example.test", identities: [{ provider: "google", identity_data: { email: "student@example.test" } }] };
    mocks.exchange.mockResolvedValue({ data: { user }, error: null });
    mocks.inviteOnly.mockReturnValue(true);
    mocks.mayUse.mockRejectedValueOnce(new Error("no database"));

    const failed = await callback(new NextRequest("http://localhost:3000/api/auth/callback?code=test-code&next=%2Fresearch"));
    expect(failed.headers.get("location")).toBe("http://localhost:3000/login?notice=google-failed&next=%2Fresearch");
    expect(failed.headers.get("set-cookie")).not.toContain("session-or-verifier");
    expect(mocks.signOut).toHaveBeenCalledOnce();
    expect(mocks.sync).not.toHaveBeenCalled();

    mocks.mayUse.mockResolvedValueOnce(true);
    const invited = await callback(new NextRequest("http://localhost:3000/api/auth/callback?code=test-code&next=%2Fresearch"));
    expect(invited.headers.get("location")).toBe("http://localhost:3000/research");
    expect(mocks.mayUse).toHaveBeenCalledWith("student@example.test");
    expect(mocks.sync).toHaveBeenCalledOnce();
  });
});
