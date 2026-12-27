import { beforeEach, describe, expect, it, vi } from "vitest";
import { MAX_PASSWORD_BYTES } from "@/src/features/auth/domain/schemas";

const mocks = vi.hoisted(() => ({
  redirect: vi.fn(),
  checkAuthRateLimits: vi.fn(),
  sweepExpiredRateLimits: vi.fn(),
  createServerSupabaseClient: vi.fn(),
  signInWithPassword: vi.fn(),
  signUp: vi.fn(),
  signOut: vi.fn(),
  syncAppUserFromAuth: vi.fn(),
  seedAppearanceCookieForUser: vi.fn(),
  getStartPathForUser: vi.fn(),
  isInviteOnly: vi.fn(),
}));

vi.mock("@/src/server/auth/access", () => ({ isInviteOnly: mocks.isInviteOnly }));
vi.mock("next/navigation", () => ({ redirect: mocks.redirect }));
vi.mock("@/src/server/auth/redirects", () => ({
  resolveAppNextPath: (_next: string, fallback: string) => fallback,
  resolveSignedOutPath: () => "/dashboard",
  getPostAuthRedirect: () => "/dashboard",
}));
vi.mock("@/src/features/settings/server/read", () => ({
  getStartPathForUser: mocks.getStartPathForUser,
}));
vi.mock("@/src/features/settings/server/seed", () => ({
  seedAppearanceCookieForUser: mocks.seedAppearanceCookieForUser,
}));
vi.mock("@/src/server/auth/users", () => ({
  syncAppUserFromAuth: mocks.syncAppUserFromAuth,
}));
vi.mock("@/src/lib/supabase/server", () => ({
  createServerSupabaseClient: mocks.createServerSupabaseClient,
}));
vi.mock("@/src/server/guards/rate-limit", () => ({
  sweepExpiredRateLimits: mocks.sweepExpiredRateLimits,
}));
vi.mock("@/src/features/auth/server/rate-limits", () => ({
  checkAuthRateLimits: mocks.checkAuthRateLimits,
}));

import {
  signInAction,
  signUpAction,
} from "@/src/features/auth/actions/auth";
import { AGREEMENT_VERSION } from "@/src/features/legal/domain/agreement";

function credentials(email: string, password = "valid-password") {
  const formData = new FormData();
  formData.set("email", email);
  formData.set("password", password);
  return formData;
}

describe("authentication actions", () => {
  beforeEach(() => {
    for (const mock of Object.values(mocks)) {
      mock.mockReset();
    }

    mocks.redirect.mockImplementation((path: string) => {
      throw new Error(`REDIRECT:${path}`);
    });
    mocks.checkAuthRateLimits.mockResolvedValue(true);
    mocks.createServerSupabaseClient.mockResolvedValue({
      auth: {
        signInWithPassword: mocks.signInWithPassword,
        signUp: mocks.signUp,
        signOut: mocks.signOut,
      },
    });
    mocks.syncAppUserFromAuth.mockResolvedValue({
      status: "synced",
      user: { id: "user-1", onboardingCompleted: true, agreedVersion: AGREEMENT_VERSION },
    });
    mocks.getStartPathForUser.mockResolvedValue("/dashboard");
  });

  it("rejects oversized multibyte input before limiting or calling Supabase", async () => {
    const result = await signInAction(
      {},
      credentials(
        "student@example.com",
        "界".repeat(Math.floor(MAX_PASSWORD_BYTES / 3) + 1),
      ),
    );

    expect(result.fieldErrors?.password).toBe("Password is too long.");
    expect(mocks.checkAuthRateLimits).not.toHaveBeenCalled();
    expect(mocks.createServerSupabaseClient).not.toHaveBeenCalled();
  });

  it("preserves a normal sign-in and sends normalized credentials", async () => {
    mocks.signInWithPassword.mockResolvedValue({
      data: { user: { id: "auth-1", email: "student@example.com" } },
      error: null,
    });

    await expect(
      signInAction({}, credentials("  Student@Example.COM  ")),
    ).rejects.toThrow("REDIRECT:/dashboard");

    expect(mocks.checkAuthRateLimits).toHaveBeenCalledWith({
      mode: "login",
      email: "student@example.com",
    });
    expect(mocks.signInWithPassword).toHaveBeenCalledWith({
      email: "student@example.com",
      password: "valid-password",
    });
  });

  it("preserves a normal sign-up that requires email confirmation", async () => {
    mocks.signUp.mockResolvedValue({
      data: {
        user: { id: "auth-1", email: "student@example.com" },
        session: null,
      },
      error: null,
    });

    await expect(
      signUpAction({}, credentials("student@example.com")),
    ).rejects.toThrow("REDIRECT:/login?notice=check-email");
    expect(mocks.checkAuthRateLimits).toHaveBeenCalledWith({
      mode: "signup",
      email: "student@example.com",
    });
    expect(mocks.signUp).toHaveBeenCalled();
  });

  it("does not expose provider detail that can enumerate accounts", async () => {
    mocks.signInWithPassword.mockResolvedValue({
      data: { user: null },
      error: { message: "Account exists but password is wrong" },
    });
    mocks.signUp.mockResolvedValue({
      data: { user: null, session: null },
      error: { message: "User already registered" },
    });

    await expect(
      signInAction({}, credentials("student@example.com")),
    ).resolves.toEqual({
      message: "Unable to sign in with those credentials.",
    });
    await expect(
      signUpAction({}, credentials("student@example.com")),
    ).resolves.toEqual({
      message: "Unable to create your account right now.",
    });
  });

  it("refuses both while Thales is invite-only, before anything else runs", async () => {
    mocks.isInviteOnly.mockReturnValue(true);
    const message =
      "Thales is invite-only for now. Ask the person who shared it with you for an invite.";

    for (const action of [signInAction, signUpAction]) {
      await expect(
        action({}, credentials("student@example.com")),
      ).resolves.toEqual({ message });
    }

    expect(mocks.checkAuthRateLimits).not.toHaveBeenCalled();
    expect(mocks.createServerSupabaseClient).not.toHaveBeenCalled();
  });
});
