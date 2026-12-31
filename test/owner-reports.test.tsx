// @vitest-environment jsdom

import type { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import type { PrismaClient } from "@prisma/client";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { revalidatePath } from "next/cache";
import type { ReactElement } from "react";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { AGREEMENT_VERSION } from "@/src/features/legal/domain/agreement";
import { createDatabase } from "./support/database";

// The owner's list of problem reports: reading, deleting, and its section in
// Settings. The schema is the real one, in memory. Sign-in is a double.

const mocks = vi.hoisted(() => ({
  databaseUrl: "",
  user: "owner",
  inviteOnly: "false",
  ownerEmail: "owner@example.test" as string | undefined,
  show: vi.fn(),
  // A click test can set this. Everything else runs the real action.
  remove: undefined as undefined | ((id: string) => Promise<{ message?: string }>),
}));

vi.mock("@/src/lib/config/env", () => ({
  isProduction: false,
  env: {
    get databaseUrl() { return mocks.databaseUrl; },
    get inviteOnly() { return mocks.inviteOnly; },
    get ownerEmail() { return mocks.ownerEmail; },
    supabaseStorageBucket: "documents",
  },
}));
vi.mock("@/src/lib/config/public-env", () => ({ publicEnv: {}, supabaseUrl: "http://supabase.test", supabaseAnonKey: "anon", siteUrl: "http://localhost" }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));
vi.mock("next/navigation", async (original) => ({
  unstable_rethrow: (await original<typeof import("next/navigation")>()).unstable_rethrow,
  redirect: (url: string) => { throw new Error(`redirect ${url}`); },
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => "/settings",
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }),
}));
vi.mock("next/headers", () => ({
  headers: async () => new Headers(),
  cookies: async () => ({ get: () => undefined, getAll: () => [], set: () => {}, delete: () => {} }),
}));
vi.mock("@/src/lib/supabase/server", () => ({
  createServerSupabaseClient: async () => ({
    auth: { getUser: async () => ({ data: { user: mocks.user ? { id: `${mocks.user}-auth`, email: `${mocks.user}@example.test`, identities: [] } : null }, error: null }) },
  }),
}));
vi.mock("@/src/lib/supabase/admin", () => ({ createSupabaseAdminClient: () => null, isSupabaseAdminConfigured: () => true }));
vi.mock("@/src/ui/toast-context", () => ({ useToast: () => ({ show: mocks.show }) }));
vi.mock("@/src/features/support/actions/owner-reports", async (original) => {
  const real = await original<typeof import("@/src/features/support/actions/owner-reports")>();
  return { deleteReportAction: (id: string) => (mocks.remove ?? real.deleteReportAction)(id) };
});

const DAY = 24 * 60 * 60_000;
const NOW = new Date("2026-12-31T07:40:00Z");
const WORDS = "The quiz froze on question three.";

let db: PGlite;
let server: PGLiteSocketServer;
let prisma: PrismaClient;
let logged: string[];
let deleteReportAction: typeof import("@/src/features/support/actions/owner-reports").deleteReportAction;
let listReports: typeof import("@/src/features/support/server/reports").listReports;
let SettingsContent: typeof import("@/src/features/settings/ui/settings-content").SettingsContent;

beforeAll(async () => {
  db = await createDatabase();
  server = new PGLiteSocketServer({ db, port: 0, host: "127.0.0.1", maxConnections: 20 });
  await server.start();
  mocks.databaseUrl = `postgresql://postgres@${server.getServerConn()}/postgres?sslmode=disable`;
  ({ prisma } = await import("@/src/lib/db/client"));
  ({ deleteReportAction } = await import("@/src/features/support/actions/owner-reports"));
  ({ listReports } = await import("@/src/features/support/server/reports"));
  ({ SettingsContent } = await import("@/src/features/settings/ui/settings-content"));
}, 60_000);

afterAll(async () => {
  await (globalThis as { pgPool?: { end(): Promise<void> } }).pgPool?.end();
  await server?.stop();
  await db?.close();
});

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: NOW });
  logged = [];
  for (const level of ["log", "info", "warn", "error"] as const) {
    vi.spyOn(console, level).mockImplementation((...parts) => { logged.push(parts.map(String).join(" ") + JSON.stringify(parts)); });
  }
  Object.assign(mocks, { user: "owner", inviteOnly: "false", ownerEmail: "owner@example.test", remove: undefined });
  Element.prototype.scrollIntoView = vi.fn();
  window.history.replaceState(null, "", "/settings");
  await db.exec('TRUNCATE "User", "InvitedEmail" CASCADE');
  await prisma.user.createMany({ data: ["owner", "sam"].map((id) => ({
    id, authUserId: `${id}-auth`, email: `${id}@example.test`, agreedVersion: AGREEMENT_VERSION, timeZone: id === "owner" ? "Asia/Manila" : "UTC",
  })) });
});

afterEach(() => { cleanup(); vi.useRealTimers(); });

const add = (id: string, more: object = {}, age = 0) =>
  prisma.problemReport.create({ data: { id, userId: "sam", text: WORDS, path: "/study", createdAt: new Date(NOW.getTime() - age), ...more } });
const ids = async () => (await prisma.problemReport.findMany({ orderBy: { id: "asc" } })).map(({ id }) => id);

describe("reading the list", () => {
  it("gives the newest 50, with who sent them, and nothing older than 180 days", async () => {
    await prisma.problemReport.createMany({ data: Array.from({ length: 51 }, (_, n) => ({
      id: `r${n}`, userId: "sam", text: WORDS, path: "/study", createdAt: new Date(NOW.getTime() - n * 60_000),
    })) });
    expect((await listReports()).map(({ id }) => id)).toEqual(Array.from({ length: 50 }, (_, n) => `r${n}`));

    await prisma.problemReport.deleteMany();
    await add("kept", { reference: "7f3a", messageId: "cm1" }, 179.9 * DAY);
    await add("old", {}, 180.1 * DAY);
    expect(await listReports()).toEqual([{
      id: "kept", text: WORDS, path: "/study", reference: "7f3a", messageId: "cm1",
      createdAt: new Date(NOW.getTime() - 179.9 * DAY), email: "sam@example.test",
    }]);
  });
});

describe("only the owner", () => {
  it("a student can't read or delete, even their own", async () => {
    await add("r1");
    mocks.user = "sam";

    await expect(listReports()).rejects.toThrow("owner");
    expect(await deleteReportAction("r1")).toEqual({ message: "Only the owner can delete a report." });
    expect(await ids()).toEqual(["r1"]);
  });

  it("nobody is the owner while OWNER_EMAIL isn't set", async () => {
    await add("r1");
    mocks.ownerEmail = undefined;

    await expect(listReports()).rejects.toThrow("owner");
    expect((await deleteReportAction("r1")).message).toBeTruthy();
    expect(await ids()).toEqual(["r1"]);
  });

  it("someone signed out, or not invited, is sent to sign in", async () => {
    await add("r1");
    for (const [user, address] of [["", "redirect /login"], ["sam", "redirect /login?notice=invite-only"]]) {
      Object.assign(mocks, { user, inviteOnly: "true" });
      await expect(listReports()).rejects.toThrow(address);
      await expect(deleteReportAction("r1")).rejects.toThrow(address);
    }
    expect(await ids()).toEqual(["r1"]);
  });
});

describe("deleting", () => {
  it("deletes that one, and one already gone is no problem", async () => {
    await add("r1");
    await add("r2");

    expect(await deleteReportAction("r1")).toEqual({});
    expect(await deleteReportAction("r1")).toEqual({});
    expect(await ids()).toEqual(["r2"]);
    expect(revalidatePath).toHaveBeenCalledWith("/settings");
  });

  it("refuses an id that is forged", async () => {
    await add("r1");
    for (const id of [undefined, null, 5, "", {}, { not: "" }, { contains: "" }, ["r1"], { toString: () => "r1" }, "r1\0", "%", "r1' OR 1=1", "x".repeat(100_000)]) {
      expect((await deleteReportAction(id as never)).message, String(JSON.stringify(id))?.slice(0, 40)).toBeTruthy();
    }
    expect(await ids()).toEqual(["r1"]);
  });

  it("says so when the database fails, without a student's words in the log", async () => {
    await add("r1");
    vi.spyOn(prisma.problemReport, "deleteMany").mockRejectedValue(new Error(`lost ${WORDS} sam@example.test`) as never);

    expect(await deleteReportAction("r1")).toEqual({ message: "Could not delete that report. Try again in a moment." });
    expect(logged).toHaveLength(1);
    expect(logged.join()).not.toMatch(/froze|example\.test/);
  });
});

describe("the Settings page", () => {
  /** Everything the server hands the browser: the drawn page and every prop. */
  async function open() {
    const page = (await SettingsContent({})) as ReactElement;
    const seen = new WeakSet<object>();
    const data = JSON.stringify(page, (key, value) => {
      if (key === "_owner" || key === "_store") return undefined;
      if (typeof value === "function") return value.name;
      if (value && typeof value === "object") {
        if (seen.has(value)) return undefined;
        seen.add(value);
      }
      return value;
    });
    const view = render(page);
    return { sent: data + document.body.innerHTML, again: async () => view.rerender((await SettingsContent({})) as ReactElement) };
  }
  const section = () => screen.getByRole("region", { name: "Problem reports" });
  const navLinks = () => within(screen.getByRole("navigation", { name: "Settings sections" })).getAllByRole("link").map((link) => [link.textContent, link.getAttribute("href")]);
  const askFor = (name: RegExp) => { const button = within(section()).getByRole("button", { name }); button.focus(); fireEvent.click(button); return button; };
  const confirm = () => act(async () => { fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Delete" })); });

  it("shows the owner each report after the invited students, with the owner's own time", async () => {
    await add("r1", { path: "/documents/abc", reference: "7f3a", messageId: "cm1" });
    await add("r2", {}, 60_000);
    await open();

    expect(navLinks().slice(-2)).toEqual([["Invited students", "#invites"], ["Problem reports", "#reports"]]);
    expect([...document.querySelectorAll("section[id]")].slice(-2).map(({ id }) => id)).toEqual(["invites", "reports"]);
    const [first, second] = within(section()).getAllByRole("listitem");
    for (const part of [WORDS, "sam@example.test", "31 Dec 2026, 3:40 PM (Asia/Manila)", "Page: /documents/abc", "Reference: 7f3a", "Reply: cm1"]) {
      expect(first!.textContent).toContain(part);
    }
    expect(second!.textContent).not.toMatch(/Reference|Reply/);
    expect(within(section()).getByText("2 reports")).toBeTruthy();
  });

  it("gives a student no trace of it", async () => {
    await add("r1");
    mocks.user = "sam";
    const { sent } = await open();

    expect(navLinks()).toHaveLength(11);
    expect(document.getElementById("reports")).toBeNull();
    expect(sent).not.toMatch(/Problem reports|ReportsSection|froze/);
  });

  it("says when there are none", async () => {
    await open();
    expect(within(section()).getByText("No reports yet.")).toBeTruthy();
    expect(within(section()).queryByRole("list")).toBeNull();
  });

  it("shows what a student typed as text, never as a page or a link", async () => {
    const text = '<img src=x onerror="alert(1)"><script>alert(2)</script>\nhttps://evil.test [here](javascript:alert(3))';
    const odd = `<b>${"x".repeat(90)}</b>`;
    await add("r1", { text, path: "/<script>alert(4)</script>", reference: odd, messageId: odd });
    await open();
    const row = within(section()).getByRole("listitem");

    const words = within(row).getByText((_, node) => node?.textContent === text && node.children.length === 0);
    // Line breaks stay, and a long word wraps.
    expect(words.className).toContain("whitespace-pre-wrap");
    expect(row.className).toContain("wrap-anywhere");
    expect(row.querySelectorAll("a, img, script, b")).toHaveLength(0);
    expect(row.textContent).toContain("Page: /<script>alert(4)</script>");
    expect(row.textContent).toContain(`Reply: ${odd}`);
  });

  it("asks before deleting, then moves the focus to the count", async () => {
    await add("r1");
    await add("r2", {}, 60_000);
    const { again } = await open();
    const button = askFor(/3:40 PM/);
    expect(button.textContent).toBe("Delete");
    expect(screen.getByRole("dialog", { name: "Delete this report?" }).textContent).toContain("sam@example.test");
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(await ids()).toEqual(["r1", "r2"]);
    expect(document.activeElement).toBe(button);

    askFor(/3:40 PM/);
    await confirm();
    await vi.waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(await ids()).toEqual(["r2"]);
    expect(mocks.show).toHaveBeenCalledExactlyOnceWith({ tone: "success", message: "Report deleted." });
    await again();
    expect(document.activeElement).toBe(within(section()).getByText("1 report"));
  });

  it.each<[string, () => Promise<{ message?: string }>, string]>([
    ["fails", async () => ({ message: "Could not delete that report. Try again in a moment." }), "Could not delete that report. Try again in a moment."],
    ["loses the connection", async () => { throw new TypeError("Failed to fetch"); }, "The connection was lost, so we can't tell if the report was deleted. Please try again."],
  ])("stays open and says so when deleting %s", async (_what, remove, message) => {
    await add("r1");
    mocks.remove = remove;
    await open();
    askFor(/^Delete/);
    await confirm();

    expect(mocks.show).toHaveBeenCalledExactlyOnceWith({ tone: "error", message });
    expect(screen.getByRole("dialog")).toBeTruthy();
  });

  it("deletes once, and can't be closed while it does", async () => {
    let finish = (result: { message?: string }) => { void result; };
    const remove = vi.fn(() => new Promise<{ message?: string }>((resolve) => { finish = resolve; }));
    await add("r1");
    mocks.remove = remove;
    await open();
    askFor(/^Delete/);
    await confirm();
    for (const button of within(screen.getByRole("dialog")).getAllByRole("button")) {
      expect(button.getAttribute("aria-disabled")).toBe("true");
      fireEvent.click(button);
    }
    fireEvent.keyDown(document, { key: "Escape" });

    expect(remove).toHaveBeenCalledExactlyOnceWith("r1");
    expect(screen.getByRole("dialog")).toBeTruthy();
    await act(async () => { finish({}); });
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});
