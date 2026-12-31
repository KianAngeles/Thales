// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { Component, type ReactNode } from "react";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  updateMany: vi.fn(),
  deleteAccount: vi.fn(),
  signOut: vi.fn(),
  pdfs: [] as { id: string; title: string }[],
  redirect: vi.fn(),
  deletionReady: true,
  inviteOnly: "false",
  ownerEmail: "owner@example.com",
  appUser: { id: "sam", email: "sam@example.com", onboardingCompleted: true, onboardingCompletedAt: null, agreedVersion: null as string | null },
}));

vi.mock("@/src/lib/config/env", () => ({
  isProduction: false,
  env: { get inviteOnly() { return mocks.inviteOnly; }, get ownerEmail() { return mocks.ownerEmail; } },
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
// Leaves the page, as the real one does.
vi.mock("next/navigation", () => ({ redirect: (url: string) => { mocks.redirect(url); throw new Error("left the page"); } }));
vi.mock("@/src/lib/db/client", () => ({ prisma: { user: { updateMany: mocks.updateMany }, document: { findMany: async () => mocks.pdfs } } }));
vi.mock("@/src/lib/supabase/admin", () => ({ isSupabaseAdminConfigured: () => mocks.deletionReady }));
vi.mock("@/src/features/settings/server/read", () => ({ getStartPathForUser: async () => "/home" }));
vi.mock("@/src/features/auth/actions/auth", () => ({ signOutAction: mocks.signOut }));
vi.mock("@/src/features/settings/actions/data-privacy", () => ({
  clearChatHistoryAction: vi.fn(), deleteStudyDataAction: vi.fn(), deleteAccountAction: mocks.deleteAccount,
}));
vi.mock("@/src/server/auth/session", () => ({
  getCurrentUserState: async () => ({ authUser: {}, appUser: mocks.appUser, refused: false }),
  requireAppUser: async () => mocks.appUser,
}));

import OnboardingPage from "@/app/(auth)/onboarding/page";
import { getAuthNotice } from "@/src/features/auth/domain/notices";
import { DataPrivacyRows } from "@/src/features/settings/ui/data-privacy-rows";
import { ToastProvider } from "@/src/ui/toast-context";

class Leaving extends Component<{ children: ReactNode }> {
  state = { left: false };
  static getDerivedStateFromError() { return { left: true }; }
  render() { return this.state.left ? null : this.props.children; }
}

const MESSAGE = "Tick all three boxes to continue.";
const ADULT = "I'm 18 or older.";
const TERMS = "I agree to the Terms and have read the Privacy page.";
const AI = "I understand that Google and Groq process what I send to the AI, and that people at Google may read it. I won't add private details about myself or others.";

const step = async (next?: string, notice?: string) => (
  <Leaving><ToastProvider>{await OnboardingPage({ searchParams: Promise.resolve({ next, notice }) })}</ToastProvider></Leaving>
);
const box = (name: string) => screen.getByRole<HTMLInputElement>("checkbox", { name });
const press = () => fireEvent.click(screen.getByRole("button", { name: "Continue" }));
const words = (node: Element) => (node.textContent ?? "").replace(/\s+/g, " ").trim();

beforeEach(() => {
  mocks.deletionReady = true;
  mocks.pdfs = [];
  mocks.inviteOnly = "false";
  mocks.ownerEmail = "owner@example.com";
  mocks.updateMany.mockResolvedValue({ count: 1 });
});
afterEach(cleanup);

describe("the notice named in the address", () => {
  it.each(["terms-changed", "file-unavailable"])("shows %s", async (notice) => {
    render(await step(undefined, notice));
    expect(screen.getByRole("alert").textContent).toBe(getAuthNotice(notice)!.message);
  });

  it.each(["account-deleted", "check-email", "invite-only", "google-link-review", "nonsense"])("doesn't show %s, which is for signing in", async (notice) => {
    render(await step(undefined, notice));
    expect(screen.queryByRole("alert")).toBeNull();
  });
});

describe("deleting the account on the step", () => {
  it.each([
    ["true", "owner@example.com", true],
    ["false", "owner@example.com", false],
    ["true", "sam@example.com", false],
  ])("says who needs a new invite to come back: invite-only %s, owner %s", async (inviteOnly, ownerEmail, says) => {
    Object.assign(mocks, { inviteOnly, ownerEmail });
    render(await step());

    fireEvent.click(screen.getByRole("button", { name: "Delete my account" }));
    expect(screen.getByRole("dialog").textContent!.includes("This cannot be undone. You'll need a new invite to come back.")).toBe(says);
  });
});

describe("the step", () => {
  it("shows the approved words, with no box ticked", async () => {
    render(await step());

    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Welcome to Thales");
    expect(screen.getByText("sam@example.com").parentElement!.textContent).toBe("Signed in as sam@example.com.");
    expect(screen.getByRole("heading", { level: 2, name: "Before you start" })).toBeTruthy();
    expect(screen.getAllByRole("checkbox")).toEqual([box(ADULT), box(TERMS), box(AI)]);
    expect(screen.getAllByRole<HTMLInputElement>("checkbox").map(({ checked }) => checked)).toEqual([false, false, false]);
    expect(screen.getByText("Not 18 yet? You can't use Thales, because the AI services it uses are for adults only.")).toBeTruthy();
    expect(words(screen.getByRole("group", { name: "Other choices" }))).toBe("Sign out·Download my data·Delete my account");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("opens both pages in a new tab, and says so", async () => {
    render(await step());

    for (const [name, href] of [["Terms", "/terms"], ["Privacy", "/privacy"]]) {
      const link = screen.getByRole("link", { name });
      expect(link.getAttribute("href")).toBe(href);
      expect(link.getAttribute("target")).toBe("_blank");
      expect(document.getElementById(link.getAttribute("aria-describedby")!)?.textContent).toBe("Opens in a new tab");
    }
  });

  it("works before the page's scripts have loaded", async () => {
    const page = new DOMParser().parseFromString(renderToString(await step("/library?view=grid")), "text/html");

    expect([...page.querySelectorAll('input[type="checkbox"]')].map((input) => [input.getAttribute("name"), input.getAttribute("value"), input.hasAttribute("checked")]))
      .toEqual([["adult", "yes", false], ["terms", "yes", false], ["ai", "yes", false]]);
    expect(page.querySelector('input[name="version"]')?.getAttribute("value")).toBe("2026-12-31");
    expect(page.querySelector('input[name="next"]')?.getAttribute("value")).toBe("/library?view=grid");
    expect(page.querySelector('a[href="/api/export"]')?.textContent).toBe("Download my data");
  });

  it("keeps what was ticked, and says what's missing by the boxes", async () => {
    render(await step());
    fireEvent.click(box(ADULT));
    fireEvent.click(box(AI));
    press();

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toBe(MESSAGE);
    expect(alert.closest("fieldset")).toBe(box(TERMS).closest("fieldset"));
    expect([box(ADULT).checked, box(TERMS).checked, box(AI).checked]).toEqual([true, false, true]);
    // The keyboard and the screen reader land on the box that's missing.
    await waitFor(() => expect(document.activeElement).toBe(box(TERMS)));
    expect(box(TERMS).getAttribute("aria-invalid")).toBe("true");
    expect(box(TERMS).getAttribute("aria-describedby")).toBe(alert.id);
    expect(box(ADULT).getAttribute("aria-invalid")).toBeNull();
    expect(mocks.updateMany).not.toHaveBeenCalled();
    expect(mocks.redirect).not.toHaveBeenCalled();
  });

  it("goes on once all three are ticked, after a miss too", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    render(await step("/library?view=grid"));
    press();
    await screen.findByRole("alert");
    for (const name of [ADULT, TERMS, AI]) fireEvent.click(box(name));
    press();

    await waitFor(() => expect(mocks.redirect).toHaveBeenCalledExactlyOnceWith("/library?view=grid"));
    expect(mocks.updateMany).toHaveBeenCalledTimes(1);
  });
});

describe("the choices for someone who won't agree", () => {
  it("signs out and downloads", async () => {
    render(await step());

    expect(screen.getByRole("link", { name: "Download my data" }).getAttribute("href")).toBe("/api/export");
    fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
    await waitFor(() => expect(mocks.signOut).toHaveBeenCalled());
  });

  it("leaves no dot behind when they don't fit on one line", async () => {
    render(await step());
    const group = screen.getByRole("group", { name: "Other choices" });

    // On a phone each choice has its own line, and the dots aren't shown.
    expect(group.classList).toContain("flex-col");
    expect(group.classList).toContain("sm:flex-row");
    const dots = [...group.querySelectorAll("span")].filter((node) => node.textContent === "·");
    expect(dots).toHaveLength(2);
    for (const dot of dots) expect([...dot.classList]).toEqual(expect.arrayContaining(["hidden", "sm:inline"]));
  });

  it("lists their PDFs under the choices, each opening in a new tab", async () => {
    mocks.pdfs = Array.from({ length: 60 }, (_, index) => ({ id: `pdf-${index}`, title: index ? `Paper ${index}` : "a".repeat(300) }));
    render(await step());

    const list = screen.getByRole("list", { name: "Your PDFs" });
    expect(screen.getByRole("heading", { level: 2, name: "Your PDFs" })).toBeTruthy();
    expect(screen.getByRole("group", { name: "Other choices" }).compareDocumentPosition(list) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const links = within(list).getAllByRole("link");
    expect(links.map((link) => [link.getAttribute("href"), link.textContent])).toEqual(mocks.pdfs.map(({ id, title }) => [`/api/uploads/documents/${id}/file`, title]));
    for (const link of links) {
      expect(link.getAttribute("target")).toBe("_blank");
      expect(document.getElementById(link.getAttribute("aria-describedby")!)?.textContent).toBe("Opens in a new tab");
      expect(link.classList).toContain("min-h-11");
    }
    // Scrolls inside itself, and a long title breaks instead of pushing the page.
    expect([...list.classList]).toEqual(expect.arrayContaining(["max-h-60", "overflow-y-auto"]));
    expect(links[0].querySelector("span")!.classList).toContain("[overflow-wrap:anywhere]");
  });

  it("says nothing about PDFs when there are none", async () => {
    render(await step());
    expect(screen.queryByText("Your PDFs")).toBeNull();
  });

  it("opens the deletion dialog from Settings", async () => {
    const openDialog = (opener: string) => {
      fireEvent.click(screen.getByRole("button", { name: opener }));
      const dialog = screen.getByRole("dialog", { name: "Delete your account?" });
      const seen = [...dialog.querySelectorAll("h2,p,label,button")].map(words);
      return { dialog, seen };
    };

    render(<ToastProvider><DataPrivacyRows accountDeletionEnabled needsNewInvite={false} /></ToastProvider>);
    const settings = openDialog("Delete account").seen;
    cleanup();

    render(await step());
    const { dialog, seen } = openDialog("Delete my account");
    expect(seen).toEqual(settings);

    const confirm = within(dialog).getByRole<HTMLButtonElement>("button", { name: "Delete account" });
    expect(confirm.disabled).toBe(true);
    mocks.deleteAccount.mockResolvedValue({ message: "Could not delete your account." });
    fireEvent.change(within(dialog).getByRole("textbox"), { target: { value: "delete my account" } });
    fireEvent.click(confirm);
    await within(dialog).findByText("Could not delete your account.");
    expect(mocks.deleteAccount).toHaveBeenCalledExactlyOnceWith("delete my account");
  });

  it("says why, as Settings does, when accounts can't be deleted here", async () => {
    mocks.deletionReady = false;
    render(await step());
    const button = screen.getByRole<HTMLButtonElement>("button", { name: "Delete my account" });

    expect(button.disabled).toBe(true);
    const reason = screen.getByText(/^Unavailable in this environment: closing an account needs a Supabase service role key/);
    expect(button.getAttribute("aria-describedby")).toBe(reason.id);
  });
});
