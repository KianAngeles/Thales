// @vitest-environment jsdom

import type { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import type { PrismaClient } from "@prisma/client";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { Client } from "pg";
import { Component, type ReactElement, type ReactNode } from "react";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import nextConfig from "@/next.config";
import { MAX_INVITES, MAX_INVITE_TEXT_LENGTH, parseInviteEmails } from "@/src/features/settings/domain/invites";
import { createDatabase } from "./support/database";
import { AGREEMENT_VERSION } from "@/src/features/legal/domain/agreement";

// The owner's list of invited students: reading a pasted list, the two
// actions, and the section in Settings. The schema is the real one, in memory.
// Sign-in, storage and the network are doubles.

const mocks = vi.hoisted(() => ({
  databaseUrl: "",
  user: "owner",
  inviteOnly: "true",
  ownerEmail: "owner@example.com" as string | undefined,
  show: vi.fn(),
  // Each click test sets these. Everything else runs the real actions.
  invite: undefined as undefined | ((text: string) => Promise<unknown>),
  remove: undefined as undefined | ((email: string) => Promise<unknown>),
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
    auth: { getUser: async () => ({ data: { user: mocks.user ? { id: `${mocks.user}-auth`, email: `${mocks.user}@example.com`, identities: [] } : null }, error: null }) },
  }),
}));
vi.mock("@/src/lib/supabase/admin", () => ({ createSupabaseAdminClient: () => null, isSupabaseAdminConfigured: () => true }));
vi.mock("@/src/ui/toast-context", () => ({ useToast: () => ({ show: mocks.show }) }));
vi.mock("@/src/features/settings/actions/invites", async (original) => {
  const real = await original<typeof import("@/src/features/settings/actions/invites")>();
  return {
    inviteStudentsAction: (text: string) => (mocks.invite ?? real.inviteStudentsAction)(text),
    removeInviteAction: (email: string) => (mocks.remove ?? real.removeInviteAction)(email),
  };
});

const LIMIT = "You can invite up to 100 students.";
const CONFIRM = "They'll lose access straight away. Their work is kept, and inviting them again brings it back.";
const OFF = "Invite-only is off, so anyone can sign in.";

let db: PGlite;
let server: PGLiteSocketServer;
let prisma: PrismaClient;
let pool: { end(): Promise<void> } | undefined;
let logged: string[];
let actions: typeof import("@/src/features/settings/actions/invites");
let listInvites: typeof import("@/src/features/settings/server/invites").listInvites;
let SettingsContent: typeof import("@/src/features/settings/ui/settings-content").SettingsContent;
let InvitesSection: typeof import("@/src/features/settings/ui/sections/invites").InvitesSection;

beforeAll(async () => {
  db = await createDatabase();
  server = new PGLiteSocketServer({ db, port: 0, host: "127.0.0.1", maxConnections: 20 });
  await server.start();
  mocks.databaseUrl = `postgresql://postgres@${server.getServerConn()}/postgres?sslmode=disable`;
  ({ prisma } = await import("@/src/lib/db/client"));
  pool = (globalThis as { pgPool?: typeof pool }).pgPool;
  actions = await import("@/src/features/settings/actions/invites");
  ({ listInvites } = await import("@/src/features/settings/server/invites"));
  ({ SettingsContent } = await import("@/src/features/settings/ui/settings-content"));
  ({ InvitesSection } = await import("@/src/features/settings/ui/sections/invites"));
}, 60_000);

afterAll(async () => { await pool?.end(); await server?.stop(); await db?.close(); });

const scrollIntoView = vi.fn();

beforeEach(async () => {
  logged = [];
  for (const level of ["log", "info", "warn", "error"] as const) {
    vi.spyOn(console, level).mockImplementation((...parts) => { logged.push(parts.map(String).join(" ") + JSON.stringify(parts)); });
  }
  Object.assign(mocks, { user: "owner", inviteOnly: "true", ownerEmail: "owner@example.com", invite: undefined, remove: undefined });
  Element.prototype.scrollIntoView = scrollIntoView;
  window.history.replaceState(null, "", "/settings");
  await db.exec('TRUNCATE "InvitedEmail", "User" CASCADE');
  await prisma.user.createMany({ data: ["owner", "sam"].map((id) => ({ id, authUserId: `${id}-auth`, email: `${id}@example.com`, agreedVersion: AGREEMENT_VERSION, timeZone: "UTC" })) });
});

afterEach(cleanup);

const invite = (...emails: string[]) => prisma.invitedEmail.createMany({ data: emails.map((email) => ({ email })) });
const saved = async () => (await prisma.invitedEmail.findMany({ orderBy: { email: "asc" } })).map((row) => row.email);
const many = (count: number, name = "student") => Array.from({ length: count }, (_, index) => `${name}${index}@example.com`);

describe("parseInviteEmails", () => {
  it("splits on new lines, commas, semicolons and spaces", () => {
    expect(parseInviteEmails("a@x.edu\r\nb@x.edu, c@x.edu;d@x.edu  e@x.edu\n\n")).toEqual({
      emails: ["a@x.edu", "b@x.edu", "c@x.edu", "d@x.edu", "e@x.edu"], invalid: [],
    });
  });

  it.each([
    "Ana Cruz <ana@school.edu>",
    "Ana Cruz<ana@school.edu>",
    "\"Cruz, Ana\" <ana@school.edu>",
    "<ana@school.edu>",
    "  ANA@School.EDU ",
  ])("reads %j as one email", (text) => {
    expect(parseInviteEmails(text)).toEqual({ emails: ["ana@school.edu"], invalid: [] });
  });

  it("reads names on several lines, and between commas", () => {
    expect(parseInviteEmails("Ana Cruz <ana@x.edu>\nBen <ben@x.edu>, Cy Lim <cy@x.edu> dee@x.edu")).toEqual({
      emails: ["ana@x.edu", "ben@x.edu", "cy@x.edu", "dee@x.edu"], invalid: [],
    });
  });

  it("drops repeats, whatever their case", () => {
    expect(parseInviteEmails("a@x.edu A@X.edu\nAna <a@x.edu>\noops\noops")).toEqual({ emails: ["a@x.edu"], invalid: ["oops"] });
  });

  it("returns what it couldn't read, as it was written", () => {
    expect(parseInviteEmails("a@x.edu\nBen Tan ben@\nb@x.edu, Cy@nowhere, dee@x..edu")).toEqual({
      emails: ["a@x.edu", "b@x.edu"], invalid: ["Ben Tan ben@", "Cy@nowhere", "dee@x..edu"],
    });
  });

  it("never takes a bad email for the name of the next one", () => {
    expect(parseInviteEmails("ben@ Ana <ana@x.edu>")).toEqual({ emails: ["ana@x.edu"], invalid: ["ben@"] });
  });

  it("refuses lookalike letters, control characters and overlong emails", () => {
    const bad = ["\u212Aim@x.edu", "\u0430na@x.edu", "a\u0000@x.edu", `${"a".repeat(65)}@x.edu`, `a@${"b.".repeat(130)}edu`];
    expect(parseInviteEmails(bad.join("\n"))).toEqual({ emails: [], invalid: bad });
  });

  it("never takes a quoted email for the name of one on the next line", () => {
    for (const gap of ["\n", "\r\n", " \n\t"]) {
      expect(parseInviteEmails(`"ben@x.edu"${gap}<ana@a.edu>`)).toEqual({ emails: ["ana@a.edu"], invalid: ['"ben@x.edu"'] });
    }
  });

  it("gives nothing for an empty box", () => {
    expect(parseInviteEmails(" \n , ; ")).toEqual({ emails: [], invalid: [] });
  });

  it.each(["a@a.", "a", "<", ">", "\"", " ", "\"\" ", "@", "a@x.edu", "-.", "\n"])("stays fast on a million characters of %j", (piece) => {
    const text = piece.repeat(Math.ceil(1_000_000 / piece.length));
    const start = performance.now();
    parseInviteEmails(text);
    parseInviteEmails(`x@${text}`);
    expect(performance.now() - start).toBeLessThan(5_000);
  });
});

describe("only the owner", () => {
  const refusal = "Only the owner can change this list.";

  it("a student is refused by both actions and the list, and nothing changes", async () => {
    await invite("sam@example.com", "lee@example.com");
    mocks.user = "sam";

    expect(await actions.inviteStudentsAction("new@example.com")).toEqual({ added: 0, alreadyInvited: 0, invalid: [], message: refusal });
    expect(await actions.removeInviteAction("lee@example.com")).toEqual({ message: refusal });
    await expect(listInvites()).rejects.toThrow("owner");
    expect(await saved()).toEqual(["lee@example.com", "sam@example.com"]);
  });

  it("so is everyone when OWNER_EMAIL isn't set, and with the switch off", async () => {
    await invite("owner@example.com", "sam@example.com");
    mocks.ownerEmail = undefined;
    for (mocks.inviteOnly of ["true", "false"]) {
      expect(await actions.inviteStudentsAction("new@example.com")).toMatchObject({ message: refusal });
      expect(await actions.removeInviteAction("sam@example.com")).toEqual({ message: refusal });
      await expect(listInvites()).rejects.toThrow("owner");
    }
    expect(await saved()).toHaveLength(2);
  });

  it("someone signed out or not invited is sent to sign in", async () => {
    for (const [user, address] of [["", "redirect /login"], ["sam", "redirect /login?notice=invite-only"]]) {
      mocks.user = user;
      await expect(actions.inviteStudentsAction("new@example.com")).rejects.toThrow(address);
      await expect(actions.removeInviteAction("new@example.com")).rejects.toThrow(address);
      await expect(listInvites()).rejects.toThrow(address);
    }
    expect(await saved()).toEqual([]);
  });
});

describe("adding", () => {
  it("saves new ones in lower case, counts known ones and names bad ones", async () => {
    await invite("known@example.com");

    expect(await actions.inviteStudentsAction(" Ana Cruz <Ana@Example.com>\nKNOWN@example.com, ben@example.com ben@example.com\nnot an email")).toEqual({
      added: 2, alreadyInvited: 1, invalid: ["not an email"],
    });
    expect(await saved()).toEqual(["ana@example.com", "ben@example.com", "known@example.com"]);
    await expect((await import("@/src/server/auth/access")).mayUseThales("ANA@example.com")).resolves.toBe(true);
  });

  it("ignores the owner's own email", async () => {
    expect(await actions.inviteStudentsAction("Owner@Example.com")).toEqual({ added: 0, alreadyInvited: 0, invalid: [] });
    expect(await saved()).toEqual([]);
  });

  it("fills the list to 100 and adds nothing past it", async () => {
    await invite(...many(98));

    expect(await actions.inviteStudentsAction("a@example.com b@example.com c@example.com student1@example.com")).toMatchObject({ added: 0, message: LIMIT });
    expect(await saved()).toHaveLength(98);
    // Known ones and the owner take no room.
    expect(await actions.inviteStudentsAction("a@example.com b@example.com student1@example.com owner@example.com")).toEqual({ added: 2, alreadyInvited: 1, invalid: [] });
    expect(await saved()).toHaveLength(MAX_INVITES);
    expect(await actions.inviteStudentsAction("a@example.com")).toEqual({ added: 0, alreadyInvited: 1, invalid: [] });
    expect(await actions.inviteStudentsAction("late@example.com")).toMatchObject({ added: 0, message: LIMIT });
  });

  it("lets two adds at once never pass 100", async () => {
    await invite(...many(60));
    const results = await Promise.all(["left", "right"].map((name) => actions.inviteStudentsAction(many(30, name).join("\n"))));

    expect(results.map((result) => result.added).sort()).toEqual([0, 30]);
    expect(results.filter((result) => result.message === LIMIT)).toHaveLength(1);
    expect(await saved()).toHaveLength(90);
  });

  // The in-memory database runs one transaction at a time, so the test above
  // can't tell that the lock is there. This one reads the statements.
  it("locks the list before reading it, in one transaction", async () => {
    const query = vi.spyOn(Client.prototype, "query");
    await actions.inviteStudentsAction("a@example.com");
    const sent = query.mock.calls.map(([first]) => {
      const statement = first as unknown as string | { text: string };
      return typeof statement === "string" ? statement : statement.text;
    });
    const at = (part: string) => sent.findIndex((statement) => statement.includes(part));

    expect(at("BEGIN")).toBeGreaterThan(-1);
    expect(at("LOCK TABLE")).toBeGreaterThan(at("BEGIN"));
    expect(at('FROM "public"."InvitedEmail"')).toBeGreaterThan(at("LOCK TABLE"));
    expect(at('INSERT INTO "public"."InvitedEmail"')).toBeGreaterThan(at('FROM "public"."InvitedEmail"'));
    expect(at("COMMIT")).toBeGreaterThan(at("INSERT INTO"));
  });

  it("refuses input that isn't text, or is far too long", async () => {
    for (const input of [null, undefined, 5, {}, ["a@example.com"], { toString: () => "a@example.com" }]) {
      const result = await actions.inviteStudentsAction(input as never);
      expect(result).toMatchObject({ added: 0, invalid: [] });
      expect(result.message).toBeTruthy();
    }
    const long = await actions.inviteStudentsAction(`a@example.com\n${"x".repeat(MAX_INVITE_TEXT_LENGTH)}`);
    expect(long).toEqual({ added: 0, alreadyInvited: 0, invalid: [], message: "That's too much text at once. Paste fewer emails." });
    expect(await saved()).toEqual([]);
  });

  it("has room for 100 of the longest emails", () => {
    expect(MAX_INVITE_TEXT_LENGTH).toBeGreaterThanOrEqual(MAX_INVITES * 255);
  });
});

describe("removing", () => {
  it("removes only the invite, and inviting again brings access back", async () => {
    await invite("sam@example.com", "lee@example.com");
    await prisma.document.create({ data: { id: "d1", title: "Notes", content: "Text", userId: "sam" } });
    const { mayUseThales } = await import("@/src/server/auth/access");

    expect(await actions.removeInviteAction(" Sam@Example.com ")).toEqual({});
    expect(await saved()).toEqual(["lee@example.com"]);
    expect(await mayUseThales("sam@example.com")).toBe(false);
    expect(await prisma.user.count({ where: { id: "sam" } })).toBe(1);
    expect(await prisma.document.count({ where: { userId: "sam" } })).toBe(1);

    await actions.inviteStudentsAction("sam@example.com");
    expect(await mayUseThales("sam@example.com")).toBe(true);
  });

  it("does nothing for one that's already gone", async () => {
    await invite("lee@example.com");
    expect(await actions.removeInviteAction("gone@example.com")).toEqual({});
    expect(await saved()).toEqual(["lee@example.com"]);
  });

  it("refuses input that isn't an email", async () => {
    await invite("lee@example.com");
    for (const input of [null, undefined, {}, { contains: "" }, ["lee@example.com"], "", "%", "a\u0000@example.com", "x".repeat(100_000)]) {
      expect((await actions.removeInviteAction(input as never)).message).toBeTruthy();
    }
    expect(await saved()).toEqual(["lee@example.com"]);
  });
});

describe("the list", () => {
  it("is newest first, steady inside a batch, and says who has an account", async () => {
    const at = (minute: number) => new Date(Date.UTC(2026, 0, 1, 0, minute));
    await prisma.invitedEmail.createMany({ data: [
      { email: "old@example.com", createdAt: at(1) },
      { email: "zoe@example.com", createdAt: at(2) }, { email: "sam@example.com", createdAt: at(2) }, { email: "ana@example.com", createdAt: at(2) },
      { email: "new@example.com", createdAt: at(3) },
    ] });

    expect(await listInvites()).toEqual([
      { email: "new@example.com", joined: false },
      { email: "ana@example.com", joined: false },
      { email: "sam@example.com", joined: true },
      { email: "zoe@example.com", joined: false },
      { email: "old@example.com", joined: false },
    ]);
  });
});

describe("logs", () => {
  it("never hold an email, even when the database fails", async () => {
    await invite("sam@example.com");
    await db.exec('ALTER TABLE "InvitedEmail" RENAME TO "Hidden"');
    try {
      mocks.inviteOnly = "false";
      expect(await actions.inviteStudentsAction("secret@example.com")).toEqual({
        added: 0, alreadyInvited: 0, invalid: [], message: "Could not save the invites. Try again in a moment.",
      });
      expect(await actions.removeInviteAction("sam@example.com")).toEqual({ message: "Could not remove that invite. Try again in a moment." });
    } finally {
      await db.exec('ALTER TABLE "Hidden" RENAME TO "InvitedEmail"');
    }
    expect(logged.length).toBeGreaterThan(0);
    expect(logged.join("\n")).not.toContain("example.com");
  });

  it("don't get them from the dev server, which prints what an action is sent", () => {
    expect(nextConfig.logging).toMatchObject({ serverFunctions: false });
  });
});

describe("the Settings page", () => {
  /** Everything the server hands the browser: the drawn page and every prop. */
  async function open(section?: string) {
    const page = (await SettingsContent({ initialSection: section })) as ReactElement;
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
    render(page);
    return data + document.body.innerHTML;
  }

  const navLinks = () => within(screen.getByRole("navigation", { name: "Settings sections" })).getAllByRole("link");

  it("shows the owner the section and its nav item, and a link to it works", async () => {
    await invite("sam@example.com", "lee@example.com");
    await open("invites");

    const section = screen.getByRole("region", { name: "Invited students" });
    expect(section.id).toBe("invites");
    expect(within(section).getByText("2 invited · 1 joined")).toBeTruthy();
    expect(section.textContent).toContain("Thales doesn't send them an email");
    const link = navLinks().find((item) => item.textContent === "Invited students");
    expect(link?.getAttribute("href")).toBe("#invites");
    expect(link?.getAttribute("aria-current")).toBe("location");
    expect(window.location.hash).toBe("#invites");
    expect(scrollIntoView.mock.contexts[0]).toBe(section);
    expect(screen.queryByText(OFF)).toBeNull();
  });

  it.each([undefined, "invites"])("gives a student none of it, with ?section=%s", async (section) => {
    await invite("sam@example.com", "lee@example.com");
    mocks.user = "sam";
    const page = await open(section);

    expect(navLinks()).toHaveLength(11);
    expect(navLinks()[0].getAttribute("aria-current")).toBe("location");
    expect(document.getElementById("invites")).toBeNull();
    expect(page).not.toMatch(/invited|InvitesSection|lee@example\.com|owner@example\.com/i);
    expect(scrollIntoView).not.toHaveBeenCalled();
    expect(window.location.hash).toBe("");
  });

  it("says when the switch is off, and still works", async () => {
    mocks.inviteOnly = "false";
    await open();
    expect(screen.getByText(OFF)).toBeTruthy();

    fireEvent.change(screen.getByLabelText("Emails, one per line"), { target: { value: "new@example.com" } });
    fireEvent.click(screen.getByRole("button", { name: "Invite" }));
    await waitFor(async () => expect(await saved()).toEqual(["new@example.com"]));
    await screen.findByText("1 invited.");
  });
});

describe("deleting the account in Settings", () => {
  it.each([
    ["sam", "true", true],
    ["sam", "false", false],
    ["owner", "true", false],
  ])("says who needs a new invite to come back: %s, invite-only %s", async (user, inviteOnly, says) => {
    await invite("sam@example.com");
    Object.assign(mocks, { user, inviteOnly });
    render(await SettingsContent({}) as ReactElement);

    fireEvent.click(screen.getByRole("button", { name: "Delete account" }));
    expect(screen.getByRole("dialog").textContent!.includes("This cannot be undone. You'll need a new invite to come back.")).toBe(says);
    expect(document.body.textContent!.includes("new invite")).toBe(says);
  });
});

describe("the section", () => {
  const LONG = `${"a".repeat(64)}@${"long-school-name.".repeat(8)}example.com`;
  const draw = (emails: string[]) => <InvitesSection inviteOnly invites={emails.map((email) => ({ email, joined: email.startsWith("sam") }))} />;
  const box = () => screen.getByLabelText("Emails, one per line") as HTMLTextAreaElement;

  async function send(text: string) {
    fireEvent.change(box(), { target: { value: text } });
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Invite" })); });
  }

  it("lists each email with its state and a Remove button of its own", () => {
    render(draw(["sam@example.com", "lee@example.com"]));
    const [sam, lee] = screen.getAllByRole("listitem");

    expect(within(sam).getByText("Joined")).toBeTruthy();
    expect(within(lee).getByText("Not yet")).toBeTruthy();
    expect(within(lee).getByRole("button", { name: "Remove lee@example.com" }).textContent).toBe("Remove");
  });

  it("works with nobody invited", () => {
    render(draw([]));
    expect(screen.getByText("0 invited · 0 joined")).toBeTruthy();
    expect(screen.queryByRole("list")).toBeNull();
  });

  it("keeps bad ones in the box and names them in a live message", async () => {
    mocks.invite = async () => ({ added: 2, alreadyInvited: 1, invalid: ["ben@", "not an email"] });
    render(draw([]));
    await send("ana@example.com cy@example.com sam@example.com\nben@\nnot an email");

    expect(box().value).toBe("ben@\nnot an email");
    expect(screen.getByRole("status").textContent).toBe("2 invited. 1 already on the list. Not an email: ben@, not an email. Fix what's left in the box and try again.");
    expect(box().getAttribute("aria-invalid")).toBe("true");
    expect(document.getElementById(box().getAttribute("aria-describedby") ?? "")).toBe(screen.getByRole("status"));
  });

  it("empties the box when everything was read", async () => {
    mocks.invite = async () => ({ added: 0, alreadyInvited: 0, invalid: [] });
    render(draw([]));
    await send("owner@example.com");

    expect(box().value).toBe("");
    expect(screen.getByRole("status").textContent).toBe("No new emails to invite.");
  });

  it("keeps the whole text when nothing was added", async () => {
    mocks.invite = async () => ({ added: 0, alreadyInvited: 0, invalid: ["ben@"], message: LIMIT });
    render(draw([]));
    await send("ana@example.com\nben@");

    expect(box().value).toBe("ana@example.com\nben@");
    expect(screen.getByRole("status").textContent).toBe(LIMIT);
  });

  it("asks before removing, then moves focus to the count", async () => {
    const removed: string[] = [];
    mocks.remove = async (email) => { removed.push(email); return {}; };
    const view = render(draw(["sam@example.com", "lee@example.com"]));
    const opener = screen.getByRole("button", { name: "Remove sam@example.com" });
    opener.focus();
    fireEvent.click(opener);

    const dialog = screen.getByRole("dialog", { name: "Remove sam@example.com?" });
    expect(within(dialog).getByText(CONFIRM)).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(opener);
    expect(removed).toEqual([]);

    fireEvent.click(opener);
    await act(async () => { fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Remove" })); });
    expect(removed).toEqual(["sam@example.com"]);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(mocks.show).toHaveBeenCalledWith({ tone: "success", message: "Invite removed." });

    view.rerender(draw(["lee@example.com"]));
    expect(document.activeElement).toBe(screen.getByText("1 invited · 0 joined"));
  });

  it("stays open and says so when removing fails", async () => {
    mocks.remove = async () => ({ message: "Could not remove that invite. Try again in a moment." });
    render(draw(["sam@example.com"]));
    fireEvent.click(screen.getByRole("button", { name: "Remove sam@example.com" }));
    await act(async () => { fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Remove" })); });

    expect(mocks.show).toHaveBeenCalledWith({ tone: "error", message: "Could not remove that invite. Try again in a moment." });
    expect(screen.getByRole("dialog")).toBeTruthy();
  });

  it("keeps the text and says so when the connection is lost while inviting", async () => {
    mocks.invite = async () => { throw new TypeError("Failed to fetch"); };
    render(draw([]));
    await send("ana@example.com\nben@example.com");

    expect(box().value).toBe("ana@example.com\nben@example.com");
    expect(screen.getByRole("status").textContent).toBe("The connection was lost, so we can't tell if they were invited. Please try again.");
    expect(box().getAttribute("aria-invalid")).toBeNull();

    mocks.invite = async () => ({ added: 0, alreadyInvited: 2, invalid: [] });
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Invite" })); });
    expect(screen.getByRole("status").textContent).toBe("2 already on the list.");
  });

  it("keeps the dialog and claims nothing when the connection is lost while removing", async () => {
    mocks.remove = async () => { throw new TypeError("Failed to fetch"); };
    render(draw(["sam@example.com"]));
    fireEvent.click(screen.getByRole("button", { name: "Remove sam@example.com" }));
    await act(async () => { fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Remove" })); });

    expect(mocks.show).toHaveBeenCalledExactlyOnceWith({
      tone: "error", message: "The connection was lost, so we can't tell if the invite was removed. Please try again.",
    });
    expect(screen.getByRole("dialog", { name: "Remove sam@example.com?" })).toBeTruthy();
  });

  it("lets Next's own redirect through, from both", async () => {
    const redirect = Object.assign(new Error("NEXT_REDIRECT"), { digest: "NEXT_REDIRECT;push;/login;307;" });
    class Boundary extends Component<{ children: ReactNode }> {
      state = { digest: "" };
      static getDerivedStateFromError(error: { digest?: string }) { return { digest: error.digest ?? "none" }; }
      render() { return this.state.digest ? <p>caught {this.state.digest}</p> : this.props.children; }
    }
    mocks.invite = mocks.remove = async () => { throw redirect; };

    render(<Boundary>{draw([])}</Boundary>);
    await send("ana@example.com");
    expect(screen.getByText(`caught ${redirect.digest}`)).toBeTruthy();
    cleanup();

    render(<Boundary>{draw(["sam@example.com"])}</Boundary>);
    fireEvent.click(screen.getByRole("button", { name: "Remove sam@example.com" }));
    await act(async () => { fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Remove" })); });
    expect(screen.getByText(`caught ${redirect.digest}`)).toBeTruthy();
    expect(mocks.show).not.toHaveBeenCalled();
  });

  it("keeps the keyboard focus in the dialog while removing, and removes once", async () => {
    let finish = (result: { message?: string }) => { void result; };
    const remove = vi.fn(() => new Promise((resolve) => { finish = resolve; }));
    mocks.remove = remove;
    render(draw(["sam@example.com"]));
    fireEvent.click(screen.getByRole("button", { name: "Remove sam@example.com" }));
    const [confirm, cancel] = within(screen.getByRole("dialog")).getAllByRole("button") as HTMLButtonElement[];
    confirm.focus();
    await act(async () => { fireEvent.click(confirm); });

    for (const button of [confirm, cancel]) {
      expect(button.disabled).toBe(false);
      expect(button.getAttribute("aria-disabled")).toBe("true");
      expect(button.className).toContain("aria-disabled:opacity-50");
    }
    expect(screen.getByRole("button", { name: "Invite", hidden: true }).className).toContain("aria-disabled:opacity-50");
    expect(document.activeElement).toBe(confirm);
    fireEvent.click(confirm);
    fireEvent.click(cancel);
    fireEvent.keyDown(document, { key: "Escape" });
    expect(remove).toHaveBeenCalledOnce();
    expect(screen.getByRole("dialog")).toBeTruthy();

    await act(async () => { finish({}); });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  // No layout here, so this checks the classes that do the work at 390 px.
  it("wraps a long email in the row, the dialog and the message", async () => {
    mocks.invite = async () => ({ added: 0, alreadyInvited: 0, invalid: [LONG] });
    render(draw([LONG]));

    const row = within(screen.getByRole("listitem"));
    expect(row.getByText(LONG).className).toContain("break-words");
    fireEvent.click(row.getByRole("button", { name: `Remove ${LONG}` }));
    expect(screen.getByRole("heading", { name: `Remove ${LONG}?` }).className).toContain("break-words");
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await send(LONG);
    expect(screen.getByRole("status").className).toContain("break-words");
  });
});
