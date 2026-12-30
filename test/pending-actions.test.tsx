// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi, type MockInstance } from "vitest";

// Server actions outside the document page's own forms that can run while it is
// open: the list of chats, signing out and the time zone. Next has one queue for
// all of them, so a tab opened meanwhile must not drop their answers either.

const mocks = vi.hoisted(() => ({ refresh: vi.fn(), signOut: vi.fn(), rename: vi.fn(), pin: vi.fn(), remove: vi.fn(), zone: vi.fn() }));
vi.mock("next/navigation", () => ({
  usePathname: () => "/documents/doc",
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ refresh: mocks.refresh, replace: vi.fn() }),
}));
vi.mock("@/src/features/auth/actions/auth", () => ({ signOutAction: mocks.signOut }));
vi.mock("@/src/features/settings/actions/preferences", () => ({ syncTimeZoneAction: mocks.zone }));
vi.mock("@/src/features/usage/ui/usage-summary", () => ({ UsageSummary: () => null }));
vi.mock("@/src/features/auth/ui/sign-in-prompt", () => ({ useSignInPrompt: () => ({ requireAuth: (go: () => void) => go() }) }));
vi.mock("@/src/features/study-partner/actions/study-partner", () => ({
  deleteStudyPartnerSessionAction: mocks.remove, renameStudyPartnerSessionAction: mocks.rename, toggleStudyPartnerSessionPinAction: mocks.pin,
}));
vi.mock("@/src/ui/toast-context", () => ({ useToast: () => ({ show: vi.fn() }) }));

import { NoticeToast } from "@/src/ui/app/notice-toast";
import { forgetAddress, isActionPending, replaceAddress, trackAction } from "@/src/ui/app/pending-actions";
import { TimeZoneSync } from "@/src/ui/app/time-zone-sync";
import { AppSidebar } from "@/src/ui/layout/app-sidebar";
import { UserProfileCard } from "@/src/ui/layout/user-profile-card";

const settled = () => act(async () => { await new Promise((resolve) => { setTimeout(resolve, 5); }); });
let replace: MockInstance<typeof window.history.replaceState>;
const routerTold = () => replace.mock.calls.filter(([state]) => state === null).map(([, , url]) => (url as URL).search);
const openQuiz = () => replaceAddress("view", (url) => url.searchParams.set("view", "quiz"));

beforeEach(() => {
  for (const mock of Object.values(mocks)) mock.mockReset();
  window.history.replaceState({ __NA: true }, "", "/documents/doc");
  replace = vi.spyOn(window.history, "replaceState");
});
afterEach(async () => {
  cleanup();
  await settled();
  replace.mockRestore();
  vi.unstubAllGlobals();
});

async function choose(item: string) {
  const row = screen.getByRole("link", { name: "General question" }).parentElement!;
  fireEvent.click(row.querySelector('button[aria-haspopup]')!);
  await act(async () => { fireEvent.click(screen.getByRole("menuitem", { name: item })); });
}
const chats = [{ id: "chat", title: "General question", mode: "GENERAL", pinned: false } as never];
const sidebar = () => render(<AppSidebar chats={chats} userEmail={null} userDisplayName={null} />);

it.each<[string, "pin" | "remove" | "rename" | "zone", () => Promise<unknown>]>([
  ["pinning a chat", "pin", async () => { sidebar(); await choose("Pin"); }],
  ["renaming a chat", "rename", async () => {
    sidebar();
    await choose("Rename");
    const input = screen.getByDisplayValue("General question");
    fireEvent.change(input, { target: { value: "Cells" } });
    await act(async () => { fireEvent.keyDown(input, { key: "Enter" }); });
  }],
  ["deleting a chat", "remove", async () => { vi.stubGlobal("confirm", () => true); sidebar(); await choose("Delete"); }],
  ["saving the time zone", "zone", async () => render(<TimeZoneSync storedTimeZone="Nowhere/Else" />)],
])("waits with the address while %s", async (_, name, begin) => {
  let finish: (value: unknown) => void = () => {};
  mocks[name].mockImplementation(() => new Promise((resolve) => { finish = resolve; }));
  await begin();
  expect(mocks[name]).toHaveBeenCalledOnce();
  expect(isActionPending()).toBe(true);
  openQuiz();
  expect(routerTold()).toEqual([]);

  await act(async () => finish({ success: true }));
  await settled();
  expect(isActionPending()).toBe(false);
  expect(routerTold()).toEqual(["?view=quiz"]);
});

it("counts signing out, and sends the page it was on", async () => {
  let finish: () => void = () => {};
  mocks.signOut.mockImplementation(() => new Promise<void>((resolve) => { finish = resolve; }));
  render(<UserProfileCard email="student@example.com" />);
  fireEvent.click(screen.getByRole("button", { name: /^Account menu/ }));
  await act(async () => { fireEvent.click(screen.getByRole("menuitem", { name: "Sign out" })); });
  expect((mocks.signOut.mock.calls[0]![0] as FormData).get("pathname")).toBe("/documents/doc");
  expect(isActionPending()).toBe(true);
  await act(async () => finish());
  expect(isActionPending()).toBe(false);
});

it("never touches the address after an action that goes to another one", async () => {
  let fail: (reason: unknown) => void = () => {};
  const out = trackAction(new Promise((_, reject) => { fail = reject; })).catch(() => {});
  openQuiz();
  fail(Object.assign(new Error("NEXT_REDIRECT"), { digest: "NEXT_REDIRECT;push;/login;307;" }));
  await out;
  await settled();
  expect(isActionPending()).toBe(false);
  expect(routerTold()).toEqual([]);
});

it("still tells the router after an action that failed", async () => {
  const lost = trackAction(Promise.reject(new TypeError("Failed to fetch"))).catch(() => {});
  openQuiz();
  await lost;
  await settled();
  expect(routerTold()).toEqual(["?view=quiz"]);
});

it("forgets the address of a page that is gone, or was left", async () => {
  const run = async (leave: () => void) => {
    let finish: () => void = () => {};
    const action = trackAction(new Promise<void>((resolve) => { finish = resolve; }));
    openQuiz();
    leave();
    finish();
    await action;
    await settled();
  };
  await run(() => forgetAddress("view"));
  await run(() => window.history.replaceState({ __NA: true }, "", "/library"));
  expect(routerTold()).toEqual([]);
});

it("takes the notice out of the address without dropping an action that runs", async () => {
  window.history.replaceState({ __NA: true }, "", "/documents/doc?view=quiz&notice=updated&asked=20");
  let finish: () => void = () => {};
  const action = trackAction(new Promise<void>((resolve) => { finish = resolve; }));
  render(<NoticeToast notice={{ tone: "success", message: "Saved." }} />);
  expect(window.location.search).toBe("?view=quiz");
  expect(routerTold()).toEqual([]);
  finish();
  await action;
  await settled();
  expect(routerTold()).toEqual(["?view=quiz"]);
});

it("keeps no older change for the same place once the router has the newest", async () => {
  let finish: () => void = () => {};
  const action = trackAction(new Promise<void>((resolve) => { finish = resolve; }));
  openQuiz();
  finish();
  await action;
  // Nothing runs any more, but the router hasn't been told yet.
  expect(isActionPending()).toBe(false);
  replaceAddress("view", (url) => url.searchParams.delete("view"));
  expect(window.location.search).toBe("");
  await settled();
  expect(window.location.search).toBe("");
  expect(routerTold()).toEqual([""]);
});
