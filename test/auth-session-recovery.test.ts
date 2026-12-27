import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getAllCookies: vi.fn(),
  setCookie: vi.fn(),
  getAppUserByAuthId: vi.fn(),
}));

vi.mock("next/headers", () => ({
  cookies: async () => ({ getAll: mocks.getAllCookies, set: mocks.setCookie }),
}));
vi.mock("@/src/lib/config/public-env", () => ({
  supabaseUrl: "https://session-test.supabase.co",
  supabaseAnonKey: "test-anon-key",
}));
vi.mock("@/src/server/auth/users", () => ({
  getAppUserByAuthId: mocks.getAppUserByAuthId,
}));

import { createServerSupabaseClient } from "@/src/lib/supabase/server";
import { getOptionalUser, resolveAppShellViewer } from "@/src/server/auth/session";
import { AGREEMENT_VERSION } from "@/src/features/legal/domain/agreement";

describe("workspace session verification", () => {
  const authUser = { id: "account-b", email: "account-b@example.test" };
  const appUser = { id: "workspace-b", onboardingCompleted: true, agreedVersion: AGREEMENT_VERSION };
  const fetchAuth = vi.fn<typeof fetch>();

  beforeEach(() => {
    vi.resetAllMocks();
    vi.stubGlobal("fetch", fetchAuth);
    mocks.getAllCookies.mockReturnValue([
      {
        name: "sb-session-test-auth-token",
        value: JSON.stringify({
          access_token: "account-b-access-token",
          refresh_token: "account-b-refresh-token",
          expires_at: Math.floor(Date.now() / 1000) + 3_600,
          user: authUser,
        }),
      },
    ]);
    mocks.getAppUserByAuthId.mockResolvedValue(appUser);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("returns the verified user on the first try", async () => {
    fetchAuth.mockResolvedValueOnce(Response.json(authUser));

    await expect(getOptionalUser()).resolves.toEqual(authUser);
    expect(fetchAuth).toHaveBeenCalledTimes(1);
  });

  it("loads the newly signed-in account when a network retry succeeds", async () => {
    const timeout = vi.spyOn(AbortSignal, "timeout");
    fetchAuth
      .mockRejectedValueOnce(new TypeError("fetch failed"))
      .mockResolvedValueOnce(Response.json(authUser));

    await expect(resolveAppShellViewer()).resolves.toEqual({
      status: "signedIn",
      appUser,
    });
    expect(mocks.getAppUserByAuthId).toHaveBeenCalledExactlyOnceWith(authUser.id);
    expect(fetchAuth.mock.calls.map(([url]) => url)).toEqual([
      "https://session-test.supabase.co/auth/v1/user",
      "https://session-test.supabase.co/auth/v1/user",
    ]);

    const [[firstUrl, first], [secondUrl, second]] = fetchAuth.mock.calls;
    expect(firstUrl).toBe("https://session-test.supabase.co/auth/v1/user");
    expect(secondUrl).toBe(firstUrl);
    expect(first).toMatchObject({ cache: "no-store", signal: expect.any(AbortSignal) });
    expect(new Headers(second?.headers).get("authorization")).toBe("Bearer account-b-access-token");
    expect(second).toMatchObject({ cache: "no-store", signal: expect.any(AbortSignal) });
    expect(timeout.mock.calls).toEqual([[5_000], [5_000]]);
    expect(first?.signal).toBe(timeout.mock.results[0]?.value);
    expect(second?.signal).toBe(timeout.mock.results[1]?.value);
    expect(second?.signal).not.toBe(first?.signal);
  });

  it("surfaces a persistent outage and leaves the session cookie alone", async () => {
    fetchAuth.mockImplementation(async () => Response.json({}, { status: 503 }));

    await expect(resolveAppShellViewer()).rejects.toHaveProperty(
      "message",
      "Unable to verify your sign-in. Try again in a moment.",
    );
    expect(fetchAuth).toHaveBeenCalledTimes(2);
    expect(mocks.getAppUserByAuthId).not.toHaveBeenCalled();
    expect(mocks.setCookie).not.toHaveBeenCalled();
  });

  it("keeps a genuinely signed-out browser anonymous without retrying", async () => {
    mocks.getAllCookies.mockReturnValue([]);

    await expect(resolveAppShellViewer()).resolves.toEqual({ status: "anonymous" });
    expect(fetchAuth).not.toHaveBeenCalled();
  });

  it("does not retry a rejected session or load account data", async () => {
    fetchAuth.mockResolvedValueOnce(Response.json({ message: "Invalid session" }, { status: 401 }));

    await expect(resolveAppShellViewer()).resolves.toEqual({ status: "anonymous" });
    expect(fetchAuth).toHaveBeenCalledTimes(1);
    expect(mocks.getAppUserByAuthId).not.toHaveBeenCalled();
  });

  it("returns null if the retry reports a non-retryable auth error", async () => {
    fetchAuth
      .mockResolvedValueOnce(Response.json({}, { status: 503 }))
      .mockResolvedValueOnce(Response.json({ message: "Invalid session" }, { status: 401 }));

    await expect(getOptionalUser()).resolves.toBeNull();
    expect(fetchAuth).toHaveBeenCalledTimes(2);
  });

  it("uses the default fetch options for callers without a custom fetch", async () => {
    fetchAuth.mockResolvedValueOnce(Response.json(authUser));

    const supabase = await createServerSupabaseClient();
    await expect(supabase.auth.getUser()).resolves.toEqual({ data: { user: authUser }, error: null });
    expect(fetchAuth).toHaveBeenCalledTimes(1);
    const [, init] = fetchAuth.mock.calls[0] ?? [];
    expect(init?.cache).toBeUndefined();
    expect(init?.signal).toBeUndefined();
  });
});
