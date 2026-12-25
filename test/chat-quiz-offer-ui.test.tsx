// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The offer's button, in the full chat page and in the small window. The
// server's answers are faked here; test/chat-quiz-offer.test.tsx has the real
// ones.

const mocks = vi.hoisted(() => ({
  promptSignIn: vi.fn(), applyUsage: vi.fn(), refresh: vi.fn(), signedIn: true, creditsLeft: 900 as number | undefined, session: "",
}));

vi.mock("next/navigation", () => ({
  usePathname: () => "/library",
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: mocks.refresh }),
  useSearchParams: () => new URLSearchParams(mocks.session ? { session: mocks.session } : {}),
  unstable_rethrow: vi.fn(),
}));
vi.mock("@/src/features/auth/ui/sign-in-prompt", () => ({
  useSignInPrompt: () => ({ requireAuth: () => mocks.signedIn, promptSignIn: mocks.promptSignIn }),
}));
vi.mock("@/src/features/usage/ui/usage-context", () => ({
  useUsage: () => ({ applyUsage: mocks.applyUsage, usage: mocks.creditsLeft === undefined ? null : { remainingCredits: mocks.creditsLeft } }),
}));
vi.mock("@/src/features/study-partner/actions/study-partner", () => ({ sendStudyPartnerMessageAction: vi.fn() }));
vi.mock("@/src/features/documents/actions/uploads", () => ({ uploadPdfForComposerAction: vi.fn() }));
vi.mock("@/src/features/documents/actions/pdf-upload", () => ({ startPdfUploadAction: vi.fn() }));

import { StudyPartnerWorkspace } from "@/src/features/study-partner/ui/study-partner-workspace";
import { ChatWidget } from "@/src/features/study-partner/ui/widget/chat-widget";

const SENTENCE = 'I can make 10 questions from "Sleep and Memory".';
const OUT_OF_DATE = "This offer is out of date. Ask for the quiz again.";
const CREATED = "Your quiz on Sleep and Memory is ready.";
const quiz = {
  quizSetId: "quiz", title: "Sleep and Memory quiz", questionCount: 10, sourceLabel: "Sleep and Memory", sourceKind: "document", href: "/quizzes?set=quiz",
};
const usage = { remainingCredits: 824 };

const stream = (...events: object[]) => new Response(events.map((event) => `${JSON.stringify(event)}\n`).join(""));
const madeEvents = [
  { type: "quiz_pending", documentTitle: "Sleep and Memory" },
  { type: "meta", provider: "GEMINI", model: "gemini-2.5-flash", degradedGrounding: false },
  { type: "chunk", text: CREATED },
  { type: "quiz_created", quiz },
  { type: "usage", usage },
];

// Each test has its own offer: what became of one outlives the screen.
let messageId = "";
let count = 0;
let accepted: () => Promise<Response> | Response;
let thread: object[];

const offer = () => ({ messageId, documentTitle: "Sleep and Memory", questions: 10, credits: 76 });
const savedThread = (quizOffer: object) => [
  { id: `${messageId}-ask`, role: "USER", content: "Quiz me", createdAt: new Date("2026-12-24") },
  { id: messageId, role: "ASSISTANT", content: SENTENCE, createdAt: new Date("2026-12-24"), provider: null, model: null, quiz: null, quizOffer },
];
const accepts = () => vi.mocked(fetch).mock.calls
  .filter(([url]) => String(url) === "/api/study-partner/messages")
  .map(([, init]) => JSON.parse(String(init!.body)))
  .filter((body) => "acceptQuizOffer" in body);

beforeEach(() => {
  count += 1;
  messageId = `offer-${count}`;
  mocks.signedIn = true;
  mocks.creditsLeft = 900;
  mocks.session = "";
  thread = [];
  accepted = () => stream(...madeEvents);
  for (const mock of [mocks.promptSignIn, mocks.applyUsage, mocks.refresh]) mock.mockReset();
  Element.prototype.scrollIntoView = vi.fn();
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    if (!url.includes("/messages")) return Response.json({ sessionId: "chat", documentId: null, documentTitle: null, messages: thread });
    if (String(init?.body).includes("acceptQuizOffer")) return accepted();
    return stream(
      { type: "chunk", text: SENTENCE },
      { type: "quiz_offer", offer: offer() },
      { type: "done", sessionId: "chat", sessionTitle: "Quiz me", documentId: null, documentTitle: null },
    );
  }));
});

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const surfaces = {
  "the chat page": async () => {
    if (thread.length) mocks.session = "chat";
    const sessions = thread.length ? [{ id: "chat", title: "Chat", document: null, messages: thread }] : [];
    await act(async () => {
      render(<StudyPartnerWorkspace sessions={sessions as never} attachmentOptions={[]} askAboutSelection={false} preferredProvider="GEMINI" />);
    });
    return document.getElementById("study-partner-message-input") as HTMLTextAreaElement;
  },
  "the small window": async () => {
    await act(async () => { render(<ChatWidget preferredProvider="GEMINI" />); });
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Open the study helper" })); });
    return screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Message Thales" });
  },
};

const button = () => screen.getByRole<HTMLButtonElement>("button", { name: /^Make quiz/ });
const press = async () => { await act(async () => { fireEvent.click(button()); }); };

describe.each(Object.entries(surfaces))("an offer in %s", (_name, open) => {
  const openSaved = async (quizOffer: object = offer()) => { thread = savedThread(quizOffer); await open(); };

  it("has a priced button, and becomes the quiz when it is pressed", async () => {
    const box = await open();
    fireEvent.input(box, { target: { value: "Quiz me" } });
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Send message" })); });

    expect(screen.getByText(SENTENCE)).toBeTruthy();
    expect(button().textContent).toBe("Make quiz · up to 76 credits");
    expect(accepts()).toEqual([]);

    await press();
    expect(accepts()).toEqual([{ acceptQuizOffer: messageId, quotedCredits: 76 }]);
    expect(screen.getByText(CREATED)).toBeTruthy();
    expect(screen.queryByText(SENTENCE)).toBeNull();
    expect(screen.getByRole("link", { name: /Start quiz/ }).getAttribute("href")).toBe("/quizzes?set=quiz");
    expect(screen.queryByRole("button", { name: /^Make quiz/ })).toBeNull();
    expect(screen.getByText("Gemini 2.5 Flash")).toBeTruthy();
    expect(mocks.applyUsage).toHaveBeenCalledExactlyOnceWith(usage);
  });

  it("is still there after a reload, and sends nothing twice while the quiz is made", async () => {
    let finish: (response: Response) => void = () => {};
    accepted = () => new Promise<Response>((resolve) => { finish = resolve; });
    await openSaved();
    const pressed = button();
    await act(async () => { fireEvent.click(pressed); fireEvent.click(pressed); });

    const pending = screen.getByRole<HTMLButtonElement>("button", { name: "Making your quiz…" });
    expect(pending.disabled).toBe(true);
    expect(accepts()).toHaveLength(1);

    // Leaving and coming back doesn't make it pressable either.
    cleanup();
    await open();
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Making your quiz…" }).disabled).toBe(true);
    await act(async () => { finish(stream(...madeEvents)); });
    expect(screen.getByRole("link", { name: /Start quiz/ })).toBeTruthy();
    expect(accepts()).toHaveLength(1);
  });

  it("shows the new price when it went up, and sends that one next", async () => {
    accepted = () => Response.json({ message: "The price changed. Check it and try again.", quote: 1_204 }, { status: 409 });
    mocks.creditsLeft = 5_000;
    await openSaved();
    await press();

    expect(screen.getByRole("alert").textContent).toBe("The price changed. Check it and try again.");
    expect(button().textContent).toBe("Make quiz · up to 1,204 credits");
    accepted = () => stream(...madeEvents);
    await press();
    expect(accepts().at(-1)).toEqual({ acceptQuizOffer: messageId, quotedCredits: 1_204 });
    expect(screen.getByRole("link", { name: /Start quiz/ })).toBeTruthy();
  });

  const old = (attempts: number, version: string) => ({ questions: 20, attempts, version });
  const describedBy = () => (button().getAttribute("aria-describedby") ?? "").split(" ").filter(Boolean)
    .map((id) => document.getElementById(id)!.textContent);

  it("warns beside the button about the quiz it would replace, and says which one was meant", async () => {
    await openSaved({ ...offer(), replaces: old(3, "v1") });

    expect(describedBy()).toEqual(["This replaces your 20 questions and deletes 3 past scores."]);
    expect(button().textContent).toBe("Make quiz · up to 76 credits");
    expect(accepts()).toEqual([]);
    await press();
    expect(accepts()).toEqual([{ acceptQuizOffer: messageId, quotedCredits: 76, replacedQuiz: "v1" }]);
  });

  it("has no warning when there is nothing to lose", async () => {
    await openSaved();
    expect(describedBy()).toEqual([]);
    expect(screen.queryByText(/^This (replaces|deletes)/)).toBeNull();
  });

  it.each([
    ["at once", (body: object) => Response.json(body, { status: 409 })],
    ["after writing", (body: object) => stream(madeEvents[0]!, { type: "usage", usage }, { type: "error", ...body })],
  ])("shows the offer again with the warning when it is refused %s, and sends that one next", async (_, refuse) => {
    accepted = () => refuse({ message: "Check the warning and try again.", replaces: old(1, "v2") });
    await openSaved();
    await press();

    expect(screen.getByRole("alert").textContent).toBe("Check the warning and try again.");
    expect(screen.getByText(SENTENCE)).toBeTruthy();
    expect(describedBy()).toEqual(["This replaces your 20 questions and deletes 1 past score."]);
    accepted = () => stream(...madeEvents);
    await press();
    expect(accepts().at(-1)).toEqual({ acceptQuizOffer: messageId, quotedCredits: 76, replacedQuiz: "v2" });
    expect(screen.getByRole("link", { name: /Start quiz/ })).toBeTruthy();
  });

  it("trusts a newer page over an older refusal", async () => {
    accepted = () => Response.json({ message: "Check it.", replaces: old(1, "v2") }, { status: 409 });
    await openSaved();
    await press();
    cleanup();
    await openSaved({ ...offer(), replaces: old(5, "v3") });
    expect(describedBy()).toEqual(["This replaces your 20 questions and deletes 5 past scores."]);
  });

  it("can't be pressed for more credits than are left, and says why", async () => {
    mocks.creditsLeft = 75;
    await openSaved();

    expect(button().disabled).toBe(true);
    expect(document.getElementById(button().getAttribute("aria-describedby")!)!.textContent)
      .toBe("This needs up to 76 credits and you have 75 left today.");
  });

  it("announces a failure, and keeps the offer", async () => {
    accepted = () => stream(madeEvents[0]!, { type: "usage", usage }, { type: "error", message: "Thales is busy right now." });
    await openSaved();
    await press();

    expect(screen.getByRole("alert").textContent).toBe("Thales is busy right now.");
    expect(screen.getByText(SENTENCE)).toBeTruthy();
    expect(button().textContent).toBe("Make quiz · up to 76 credits");
    expect(mocks.applyUsage).toHaveBeenCalledExactlyOnceWith(usage);
  });

  it("says to look again when the connection drops", async () => {
    accepted = () => stream(madeEvents[0]!);
    await openSaved();
    await press();
    expect(screen.getByRole("alert").textContent).toMatch(/^The connection was lost\./);
    expect(button().disabled).toBe(false);
  });

  it("shows why it can't be used any more instead of the button, after a reload and in a stale tab", async () => {
    await openSaved({ messageId, closed: OUT_OF_DATE });
    expect(screen.getByText(OUT_OF_DATE)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Make quiz/ })).toBeNull();

    cleanup();
    accepted = () => Response.json({ message: OUT_OF_DATE, closed: true }, { status: 409 });
    await openSaved();
    await press();
    expect(screen.getByRole("alert").textContent).toBe(OUT_OF_DATE);
    expect(screen.queryByRole("button", { name: /^Make quiz/ })).toBeNull();
  });

  it("can be pressed again when the server sends a new offer after it was closed", async () => {
    accepted = () => Response.json({ message: OUT_OF_DATE, closed: true }, { status: 409 });
    await openSaved();
    await press();
    expect(screen.getByRole("alert").textContent).toBe(OUT_OF_DATE);

    // The same price and number: only the server's word is new.
    cleanup();
    await openSaved();
    expect(screen.queryByText(OUT_OF_DATE)).toBeNull();
    accepted = () => stream(...madeEvents);
    await press();
    expect(screen.getByRole("link", { name: /Start quiz/ })).toBeTruthy();
  });

  it.each([
    ["open", () => ({ ...offer(), documentTitle: "Notes *draft*" })],
    ["closed", () => ({ messageId, closed: OUT_OF_DATE })],
  ])("shows a title as it was typed while the offer is %s", async (_, quizOffer) => {
    const text = 'I can make 10 questions from "Notes *draft* [1](https://x.test)  _a_".';
    thread = savedThread(quizOffer()).map((message) => ("quizOffer" in message ? { ...message, content: text } : message));
    await open();

    expect(screen.getByText((_content, element) => element?.tagName === "P" && element.textContent === text)).toBeTruthy();
    expect(screen.queryByRole("link", { name: "1" })).toBeNull();
  });

  it("hands the button's focus to the finished quiz", async () => {
    await openSaved();
    button().focus();
    await press();
    expect(document.activeElement).toBe(screen.getByRole("link", { name: /Start quiz/ }));
  });

  it("leaves focus where it is when the button didn't have it, or the student moved on", async () => {
    await openSaved();
    (document.activeElement as HTMLElement | null)?.blur();
    await press();
    expect(document.activeElement).toBe(document.body);

    cleanup();
    messageId += "-again";
    let finish: (response: Response) => void = () => {};
    accepted = () => new Promise<Response>((resolve) => { finish = resolve; });
    await openSaved();
    button().focus();
    await press();
    const box = screen.getByRole("textbox");
    box.focus();
    await act(async () => { finish(stream(...madeEvents)); });
    expect(screen.getByRole("link", { name: /Start quiz/ })).toBeTruthy();
    expect(document.activeElement).toBe(box);
  });

  it("announces the finished quiz politely, once", async () => {
    await openSaved();
    const live = () => [...document.querySelectorAll('[role="log"], [role="status"], [role="alert"], [aria-live]')];
    const before = live();
    expect(before.filter((region) => /ready/i.test(region.textContent!))).toEqual([]);
    await press();
    const speaking = live().filter((region) => /ready/i.test(region.textContent!));

    expect(speaking).toHaveLength(1);
    // A region added with its words already in it is often not read out.
    expect(before).toContain(speaking[0]);
    expect(speaking[0]!.getAttribute("role")).not.toBe("alert");
    expect(speaking[0]!.getAttribute("aria-live") ?? "polite").toBe("polite");
  });

  it("shows the limit's reason and moves the credits bar", async () => {
    accepted = () => Response.json({ message: "You have used your daily AI allowance.", usage }, { status: 429 });
    await openSaved();
    await press();
    expect(screen.getByRole("alert").textContent).toBe("You have used your daily AI allowance.");
    expect(mocks.applyUsage).toHaveBeenCalledExactlyOnceWith(usage);
  });

  it("says the terms are waiting, and keeps the button and the typed text", async () => {
    const message = "Agree to the terms to keep using Thales. Reload this page.";
    accepted = () => Response.json({ message }, { status: 403 });
    thread = savedThread(offer());
    const box = await open();
    fireEvent.input(box, { target: { value: "Why do we sleep?" } });
    await press();
    expect(screen.getByRole("alert").textContent).toBe(message);
    expect(mocks.promptSignIn).not.toHaveBeenCalled();
    expect(button().disabled).toBe(false);
    expect(box.value).toBe("Why do we sleep?");
  });

  it("asks to sign in again when the session ended", async () => {
    accepted = () => Response.json({ message: "Not authenticated." }, { status: 401 });
    await openSaved();
    await press();
    expect(mocks.promptSignIn).toHaveBeenCalledOnce();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(button().disabled).toBe(false);
  });
});
