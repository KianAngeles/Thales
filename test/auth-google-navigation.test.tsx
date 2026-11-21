// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
vi.mock("@/src/ui/app/notice-toast", () => ({ NoticeToast: () => null }));
import { AuthFormShell } from "@/src/features/auth/ui/auth-form-shell";

afterEach(cleanup);

function form(enabled = true) {
  return render(<AuthFormShell title="Sign in" description="Your workspace" submitLabel="Sign in"
    alternateHref="/signup" alternateLabel="Create account" alternateText="New here?"
    action={vi.fn(async () => ({}))} next="/research" googleAuth={{
      enabled, redirectHref: "/api/auth/google?next=%2Fresearch", disabledReason: "Google is unavailable.",
    }} />);
}

describe("Google sign-in without opener dependencies", () => {
  it("uses native same-tab navigation and preserves the requested destination", () => {
    form();
    const link = screen.getByRole("link", { name: /Continue with Google/ });
    expect(link.getAttribute("href")).toBe("/api/auth/google?next=%2Fresearch");
    expect(link.getAttribute("target")).toBeNull();
    expect(link.getAttribute("href")).not.toContain("popup");
    expect(screen.queryByText(/Waiting for Google/)).toBeNull();
  });

  it("does not open or monitor a popup when the form mounts", () => {
    const open = vi.spyOn(window, "open");
    const interval = vi.spyOn(window, "setInterval");
    form();
    expect(open).not.toHaveBeenCalled();
    expect(interval).not.toHaveBeenCalled();
    open.mockRestore(); interval.mockRestore();
  });

  it("offers no navigable Google link when the provider is disabled", () => {
    form(false);
    const link = screen.getByRole("link", { name: /Continue with Google/ });
    expect(link.getAttribute("href")).toBeNull();
    expect(link.getAttribute("aria-disabled")).toBe("true");
    expect(link.getAttribute("tabindex")).toBe("-1");
    expect(screen.getByText("Google is unavailable.")).toBeTruthy();
  });

  it("keeps credential fields and their destination available", () => {
    form();
    expect(screen.getByLabelText("Email")).toBeTruthy();
    expect(screen.getByLabelText("Password")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Sign in" })).toBeTruthy();
    expect(document.querySelector<HTMLInputElement>('input[name="next"]')?.value).toBe("/research");
  });
});
