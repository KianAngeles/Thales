// @vitest-environment jsdom

import { readFileSync } from "node:fs";
import type { ComponentProps, ReactElement } from "react";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Every place that has the report link. Signed in, it opens the form, and here
// is what the form then sends. Elsewhere it gives the address, and here is what
// its email says. The form is in test/report-form.test.tsx, the address in
// test/report-problem-link.test.tsx, and the saved id that the server sends in
// test/chat-quiz-offer.test.tsx.

const mocks = vi.hoisted(() => ({ session: "", send: vi.fn() }));

vi.mock("@/src/features/support/actions/report", () => ({ sendReportAction: mocks.send }));

vi.mock("next/link", () => ({
  default: ({ prefetch, ...props }: ComponentProps<"a"> & { prefetch?: boolean }) => <a data-prefetch={String(prefetch)} {...props} />,
}));
vi.mock("next/navigation", () => ({
  usePathname: () => "/library",
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  useSearchParams: () => new URLSearchParams(mocks.session ? { session: mocks.session } : {}),
  unstable_rethrow: vi.fn(),
}));
vi.mock("@/src/features/auth/ui/sign-in-prompt", () => ({
  useSignInPrompt: () => ({ requireAuth: () => true, promptSignIn: vi.fn() }),
}));
vi.mock("@/src/features/usage/ui/usage-context", () => ({
  useUsage: () => ({ applyUsage: vi.fn(), usage: null }),
}));
vi.mock("@/src/features/usage/ui/usage-summary", () => ({ UsageSummary: () => null }));
vi.mock("@/src/features/auth/actions/auth", () => ({ signOutAction: vi.fn() }));
vi.mock("@/src/features/study-partner/actions/study-partner", () => ({ sendStudyPartnerMessageAction: vi.fn() }));
vi.mock("@/src/features/documents/actions/uploads", () => ({ uploadPdfForComposerAction: vi.fn() }));
vi.mock("@/src/features/documents/actions/pdf-upload", () => ({ startPdfUploadAction: vi.fn() }));
vi.mock("@/src/features/research/actions/reply-flags", () => ({ flagReplyAction: vi.fn(), unflagReplyAction: vi.fn() }));

import GlobalError from "@/app/global-error";
import LegalLayout from "@/app/(legal)/layout";
import { LandingFooter } from "@/src/features/landing/ui/landing-footer";
import { ResearchChat } from "@/src/features/research/ui/research-chat";
import { DataPrivacySection } from "@/src/features/settings/ui/sections/data-privacy";
import { ReportFormProvider } from "@/src/features/support/ui/report-form-provider";
import { StudyPartnerMessageThread } from "@/src/features/study-partner/ui/study-partner-message-thread";
import { StudyPartnerWorkspace } from "@/src/features/study-partner/ui/study-partner-workspace";
import { ChatWidget } from "@/src/features/study-partner/ui/widget/chat-widget";
import { buildContentSecurityPolicy } from "@/src/server/security/csp";
import { ErrorRecovery } from "@/src/ui/errors/error-recovery";
import { UserProfileCard } from "@/src/ui/layout/user-profile-card";
import { ToastProvider } from "@/src/ui/toast-context";

const NAME = "Report a problem";
const ADDRESS = "thales@kianangeles.dev";
/** Inside the app, signed in. */
const inApp = (ui: ReactElement) => render(<ReportFormProvider signedIn>{ui}</ReportFormProvider>);
const words = (node: Element | null) => (node?.textContent ?? "").replace(/\s+/g, " ").trim();

// Last to hear a click. Stops jsdom from trying to follow the address.
let followed: string | null;
let takenOver: boolean;
const hear = (event: Event) => {
  const link = (event.target as Element).closest("a");
  if (!link) return;
  takenOver = event.defaultPrevented;
  followed = link.getAttribute("href");
  event.preventDefault();
};

/** Opens the form, sends it, closes it, and returns what was sent. */
async function report(opener: HTMLElement) {
  fireEvent.click(opener);
  const form = within(screen.getByRole("dialog", { name: NAME }));
  fireEvent.change(form.getByRole("textbox"), { target: { value: "It broke here." } });
  await act(async () => { fireEvent.click(form.getByRole("button", { name: "Send" })); });
  fireEvent.click(form.getByRole("button", { name: "Close" }));
  // Left out of the form means left out here.
  return JSON.parse(JSON.stringify(mocks.send.mock.lastCall![0]));
}
const sent = (more: object = {}) => ({ text: "It broke here.", path: "/here", ...more });

/** Clicks a link and returns what its email says under the "---". */
function email(link: HTMLElement) {
  followed = null;
  takenOver = false;
  fireEvent.click(link);

  expect(takenOver).toBe(false);
  expect(followed).toMatch(/^mailto:thales@kianangeles\.dev\?subject=Problem%20in%20Thales&body=/);
  return decodeURIComponent(followed!.split("&body=")[1]!).split("---\r\n")[1]!.split("\r\n");
}
const page = "Page: /here";
const time = expect.stringMatching(/^Time: /);

const usesKeyboard = (control: HTMLElement) => {
  expect(control.getAttribute("tabindex")).toBeNull();
  if (control.tagName === "BUTTON") {
    // Not the submit button of a form around it.
    expect(control.getAttribute("type")).toBe("button");
  } else {
    expect(control.tagName).toBe("A");
    expect(control.getAttribute("href")).toMatch(/^mailto:/);
  }
};
const hasRing = (link: HTMLElement) => expect(link.className).toContain("focus-visible:ring-2");

beforeEach(() => {
  mocks.session = "";
  mocks.send.mockResolvedValue({ ok: true });
  Element.prototype.scrollIntoView = vi.fn();
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({})));
  window.history.replaceState(null, "", "/here?token=secret#private");
  window.addEventListener("click", hear);
});
afterEach(() => {
  window.removeEventListener("click", hear);
  cleanup();
  vi.unstubAllGlobals();
  window.history.replaceState(null, "", "/");
});

describe("the account menu", () => {
  const open = () => {
    inApp(<UserProfileCard email="sam@example.test" displayName="Sam" />);
    fireEvent.click(screen.getByRole("button", { name: "Account menu for Sam" }));
    return screen.getAllByRole("menuitem");
  };

  it("has it directly under Settings, looking the same", () => {
    const items = open();

    expect(items.map(words)).toEqual(["Settings", NAME, "Sign out"]);
    expect(items[1]!.className).toBe(items[0]!.className);
    expect(screen.queryByText(ADDRESS)).toBeNull();
  });

  it("is reached with the arrow keys", () => {
    const [settings, item, signOut] = open();
    expect(document.activeElement).toBe(settings);

    fireEvent.keyDown(document, { key: "ArrowDown" });
    expect(document.activeElement).toBe(item);
    fireEvent.keyDown(document, { key: "ArrowDown" });
    expect(document.activeElement).toBe(signOut);
  });

  it("opens the form, though the menu closes on the click", async () => {
    const item = open()[1]!;

    usesKeyboard(item);
    expect(await report(item)).toEqual(sent());
    expect(item.isConnected).toBe(false);
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Account menu for Sam" }));
  });
});

describe("Settings", () => {
  it("has it in Data & privacy", async () => {
    inApp(<ToastProvider><DataPrivacySection accountDeletionEnabled needsNewInvite={false} storageUsedBytes={0} /></ToastProvider>);
    const section = screen.getByRole("region", { name: "Data & privacy" });
    const link = within(section).getByRole("button", { name: NAME });

    expect(section.textContent).not.toMatch(/email app|kianangeles/);
    usesKeyboard(link);
    hasRing(link);
    expect(await report(link)).toEqual(sent());
  });
});

describe("the error pages", () => {
  const error = Object.assign(new Error("secret words"), { digest: "7f3a" });

  const beside = (control: HTMLElement) => {
    expect(screen.getByRole("button", { name: "Try again" }).parentElement!.contains(control)).toBe(true);
    usesKeyboard(control);
    hasRing(control);
  };

  it("inside the app has it beside Try again, and its form knows the reference", async () => {
    inApp(<ErrorRecovery error={error} retry={() => {}} boundary="workspace" title="Broken" description="Try again." />);
    const link = screen.getByRole("button", { name: NAME });

    beside(link);
    expect(screen.queryByText(ADDRESS)).toBeNull();
    expect(await report(link)).toEqual(sent({ reference: "7f3a" }));
  });

  it("outside it has the email link there, with the reference, and the address under the row", () => {
    render(<ErrorRecovery error={error} retry={() => {}} boundary="app" title="Broken" description="Try again." />);
    const link = screen.getByRole("link", { name: NAME });

    beside(link);
    beside(screen.getByRole("button", { name: "Copy address" }));
    expect(screen.getByText(ADDRESS).parentElement!.className).toContain("basis-full");
    expect(email(link)).toEqual([page, time, "Reference: 7f3a"]);
  });

  // Clicked in test/global-error.test.tsx: React hears nothing on a whole
  // document once another test in the file has drawn into a part of one.
  it("have it on the global one too, styled by that page's own file", () => {
    const drawn = new DOMParser().parseFromString(renderToStaticMarkup(<GlobalError error={error} retry={() => {}} />), "text/html");
    const row = drawn.querySelector("button")!.parentElement!;
    const [home, link] = row.querySelectorAll("a");

    expect(words(link!)).toBe(NAME);
    expect(link!.className).toBe(home!.className);
    expect(words(link!.nextElementSibling)).toBe(`${ADDRESS} Copy address`);
    usesKeyboard(link!);
  });

  it("read as separate words on the global one when its styles fail to load", () => {
    const html = renderToStaticMarkup(<GlobalError error={error} retry={() => {}} />);

    expect(html).toMatch(/Go to Home<\/a> <div[^>]*><a [^>]*>Report a problem<\/a> <div[^>]*><span>thales@kianangeles\.dev<\/span> <button [^>]*>Copy address<\/button>/);
  });
});

describe("signed out", () => {
  const nav = (ui: ReactElement) => {
    render(ui);
    return within(screen.getByRole("navigation", { name: "Footer" }));
  };

  it("the home page has it under its groups of links, as the design file does", () => {
    const footer = nav(<LandingFooter />);
    const link = footer.getByRole("link", { name: NAME });
    const groups = screen.getByRole("navigation", { name: "Footer" });
    const design = new DOMParser().parseFromString(readFileSync("docs/brand/home-page/prototype.html", "utf8"), "text/html");
    const drawn = [...design.querySelectorAll("p")].find((p) => words(p) === "The fine print")!.parentElement!.parentElement!;
    const parts = (root: Element) => [...root.children].map((part) => [...part.children].map(words));

    expect(parts(groups).slice(2)).toEqual([["The fine print", "Privacy", "Terms"], [NAME, `${ADDRESS} Copy address`]]);
    expect(parts(drawn)).toEqual(parts(groups));
    expect(link.className).toBe(footer.getByRole("link", { name: "Terms" }).className);
    usesKeyboard(link);
    usesKeyboard(footer.getByRole("button", { name: "Copy address" }));
    expect(email(link)).toEqual([page, time]);
  });

  it("the Privacy and Terms pages have it in their footer", () => {
    const footer = nav(<LegalLayout><p>Text</p></LegalLayout>);
    const link = footer.getByRole("link", { name: NAME });

    expect(footer.getAllByRole("link").map(words)).toEqual(["Privacy", "Terms", NAME]);
    expect(link.className).toBe(footer.getByRole("link", { name: "Terms" }).className);
    expect(footer.getByText(ADDRESS)).toBeTruthy();
    usesKeyboard(link);
    usesKeyboard(footer.getByRole("button", { name: "Copy address" }));
    expect(email(link)).toEqual([page, time]);
  });
});

it("nothing in the CSP stops a link to an email address", () => {
  const policy = buildContentSecurityPolicy({ nonce: "n", supabaseOrigin: "https://db.test", development: false });

  // The only two that could: links are not covered by default-src.
  expect(policy).not.toMatch(/navigate-to|sandbox/);
});

describe("a project chat reply", () => {
  const chat = (reply: object) => inApp(
    <ResearchChat projectId="p1" projectTitle="P" sourceCount={2} sessionId="s1"
      initialTurns={[
        { role: "user", text: "What does Smith say?" },
        { role: "assistant", text: "Smith says X.", provider: "openai", model: "m", messageId: "m1", canAskAgain: true, ...reply },
      ]} />,
  );
  const link = () => screen.getByRole("button", { name: "Report" });

  it("has it beside Flag, with the same look", async () => {
    chat({});
    const flag = screen.getByRole("button", { name: "Flag" });

    expect(link().parentElement).toBe(flag.parentElement);
    for (const name of flag.className.split(" ")) expect(link().classList.contains(name), name).toBe(true);
    usesKeyboard(link());
    expect(await report(link())).toEqual(sent({ messageId: "m1" }));
  });

  it("keeps it while the flag form is open, and pressing it neither sends nor closes that form", async () => {
    chat({});
    fireEvent.click(screen.getByRole("button", { name: "Flag" }));

    expect(await report(link())).toEqual(sent({ messageId: "m1" }));
    expect(screen.getByRole("group", { name: "What's wrong?" })).toBeTruthy();
  });

  it("keeps it once flagged", async () => {
    chat({ flag: { reason: "WRONG_PAPER", note: "my private note" } });

    expect(screen.getByRole("button", { name: "Undo" })).toBeTruthy();
    expect(await report(link())).toEqual(sent({ messageId: "m1" }));
  });

  it("has none where there is no Flag", () => {
    chat({ provider: undefined });
    expect(screen.queryByRole("button", { name: "Report" })).toBeNull();
  });
});

describe.each(["default", "immersive"] as const)("the %s thread", (variant) => {
  const thread = (reply: object) => inApp(
    <StudyPartnerMessageThread variant={variant} messages={[
      { id: "ask", role: "USER", content: "Hello", createdAt: new Date("2026-12-24") },
      { id: "cm1", role: "ASSISTANT", content: "Hi there.", createdAt: new Date("2026-12-24"), provider: "GEMINI", model: "m", ...reply },
    ]} />,
  );

  it("has it beside Copy, under the reply and not under the question", async () => {
    thread({});
    const link = screen.getByRole("button", { name: "Report" });

    expect(link.parentElement).toBe(screen.getByRole("button", { name: "Copy reply" }).parentElement);
    usesKeyboard(link);
    hasRing(link);
    expect(await report(link)).toEqual(sent({ messageId: "cm1" }));
  });

  it("has none while the reply has only its temporary id, then the saved one", async () => {
    thread({ id: "local-assistant-1" });
    expect(screen.queryByRole("button", { name: "Report" })).toBeNull();
    cleanup();

    thread({ id: "local-assistant-1", savedId: "saved-2" });
    expect(await report(screen.getByRole("button", { name: "Report" }))).toEqual(sent({ messageId: "saved-2" }));
  });
});

/** The server's answer, sent one event at a time. */
function heldStream() {
  let controller!: ReadableStreamDefaultController<Uint8Array>;
  const response = new Response(new ReadableStream<Uint8Array>({ start(own) { controller = own; } }));
  const step = (run: () => void) => act(async () => { run(); await new Promise((resolve) => setTimeout(resolve, 0)); });

  return {
    response,
    send: (event: object) => step(() => controller.enqueue(new TextEncoder().encode(`${JSON.stringify(event)}\n`))),
    end: () => step(() => controller.close()),
    drop: () => step(() => controller.error(new TypeError("network"))),
  };
}
const chunk = { type: "chunk", text: "Sleep helps recall." };
const meta = { type: "meta", provider: "GEMINI", model: "gemini-2.5-flash", degradedGrounding: false };
const done = { type: "done", sessionId: "chat", sessionTitle: "Chat", documentId: null, documentTitle: null };

const surfaces = {
  "the full page": async (messages: object[]) => {
    if (messages.length) mocks.session = "chat";
    const sessions = messages.length ? [{ id: "chat", title: "Chat", document: null, messages }] : [];
    await act(async () => {
      inApp(<StudyPartnerWorkspace sessions={sessions as never} attachmentOptions={[]} askAboutSelection={false} preferredProvider="GEMINI" />);
    });
    return document.getElementById("study-partner-message-input")!;
  },
  "the small window": async () => {
    await act(async () => { inApp(<ChatWidget preferredProvider="GEMINI" />); });
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Open the study helper" })); });
    return screen.getByRole("textbox", { name: "Message Thales" });
  },
};

describe.each(Object.entries(surfaces))("a Study Partner reply in %s", (name, open) => {
  let saved: object[];
  let answer: ReturnType<typeof heldStream>;
  let accepted: Response;
  const link = () => screen.queryByRole("button", { name: "Report" });

  beforeEach(() => {
    saved = [];
    answer = heldStream();
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      if (!url.includes("/messages")) return Response.json({ sessionId: "chat", documentId: null, documentTitle: null, messages: saved });
      return String(init?.body).includes("acceptQuizOffer") ? accepted : answer.response;
    }));
  });

  async function ask() {
    const box = await open(saved);
    fireEvent.input(box, { target: { value: "What does sleep do?" } });
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Send message" })); });
  }

  it("shows it once the saved id arrives, never while the reply streams", async () => {
    await ask();
    expect(link()).toBeNull();
    await answer.send(meta);
    await answer.send(chunk);
    const text = screen.getByText(chunk.text);
    expect(link()).toBeNull();

    await answer.send({ ...done, messageId: "turn-2" });
    await answer.end();

    // The same reply, not a new one drawn in its place.
    expect(screen.getByText(chunk.text)).toBe(text);
    hasRing(link()!);
    expect(await report(link()!)).toEqual(sent({ messageId: "turn-2" }));
  });

  it("shows none when the server sends no id", async () => {
    await ask();
    await answer.send(chunk);
    await answer.send(done);
    await answer.end();

    expect(screen.getByText(chunk.text)).toBeTruthy();
    expect(link()).toBeNull();
  });

  it.each(["an error", "a lost connection"])("shows none on a reply that broke off with %s", async (how) => {
    await ask();
    await answer.send(chunk);
    await (how === "an error" ? answer.send({ type: "error", message: "It broke." }) : answer.drop());

    // The small window takes a broken-off reply away.
    if (name === "the full page") expect(screen.getByText(chunk.text)).toBeTruthy();
    expect(link()).toBeNull();
  });

  it("has it on replies from the saved chat, each with its own id", async () => {
    saved = [
      { id: "q1", role: "USER", content: "One?", createdAt: new Date("2026-12-24") },
      { id: "a1", role: "ASSISTANT", content: "One.", createdAt: new Date("2026-12-24") },
      { id: "q2", role: "USER", content: "Two?", createdAt: new Date("2026-12-24") },
      { id: "a2", role: "ASSISTANT", content: "Two.", createdAt: new Date("2026-12-24") },
    ];
    await open(saved);

    const [first, second] = screen.getAllByRole("button", { name: "Report" });
    expect(await report(first!)).toEqual(sent({ messageId: "a1" }));
    expect(await report(second!)).toEqual(sent({ messageId: "a2" }));
  });

  it("keeps the same id when a quiz offer becomes its quiz", async () => {
    const messageId = `offer-${name}`;
    await ask();
    await answer.send({ type: "chunk", text: "I can make 10 questions." });
    await answer.send({ type: "quiz_offer", offer: { messageId, documentTitle: "Sleep", questions: 10, credits: 76 } });
    expect(link()).toBeNull();
    await answer.send({ ...done, messageId });
    await answer.end();
    expect(await report(link()!)).toEqual(sent({ messageId }));

    accepted = new Response([
      meta, { type: "chunk", text: "Your quiz is ready." },
      { type: "quiz_created", quiz: { quizSetId: "quiz", title: "Sleep", questionCount: 10, sourceLabel: "Sleep", sourceKind: "document", href: "/quizzes?set=quiz" } },
    ].map((event) => `${JSON.stringify(event)}\n`).join(""));
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: /^Make quiz/ })); });

    expect(screen.getByRole("link", { name: /Start quiz/ })).toBeTruthy();
    expect(await report(link()!)).toEqual(sent({ messageId }));
  });
});

it("leaves focus where it is when the saved id arrives", async () => {
  const answer = heldStream();
  vi.stubGlobal("fetch", vi.fn(async () => answer.response));
  const box = await surfaces["the full page"]([]);
  fireEvent.input(box, { target: { value: "What does sleep do?" } });
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Send message" })); });
  await answer.send(chunk);
  const copy = screen.getByRole("button", { name: "Copy reply" });
  copy.focus();

  await answer.send({ ...done, messageId: "turn-2" });
  await answer.end();

  expect(screen.getByRole("button", { name: "Report" })).toBeTruthy();
  expect(document.activeElement).toBe(copy);
});

it("leaves the small window open when Escape closes the form over it", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({ sessionId: "chat", documentId: null, documentTitle: null, messages: [
    { id: "a1", role: "ASSISTANT", content: "One.", createdAt: new Date("2026-12-24") },
  ] })));
  await surfaces["the small window"]();
  const opener = screen.getByRole("button", { name: "Report" });
  const helper = () => screen.queryByRole("dialog", { name: "Study helper" });
  const escape = () => fireEvent.keyDown(document.activeElement!, { key: "Escape" });
  let answer!: (result: object) => void;
  mocks.send.mockImplementation(() => new Promise((resolve) => { answer = resolve; }));

  fireEvent.click(opener);
  const form = () => screen.queryByRole("dialog", { name: NAME });
  fireEvent.change(within(form()!).getByRole("textbox"), { target: { value: "It broke here." } });
  await act(async () => { fireEvent.click(within(form()!).getByRole("button", { name: "Send" })); });
  // While it sends, Escape closes neither.
  escape();
  expect([form(), helper()]).not.toContain(null);

  await act(async () => { answer({ ok: false, message: "No." }); });
  escape();
  expect(form()).toBeNull();
  expect(helper()).not.toBeNull();
  expect(document.activeElement).toBe(opener);

  escape();
  expect(helper()).toBeNull();
});
