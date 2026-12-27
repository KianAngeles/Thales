// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { inviteOnlyMessage } from "@/src/features/auth/domain/notices";

// A chat that is open when the server stops accepting the student: the reason
// shown must be the real one, and the question must stay in the box.

const mocks = vi.hoisted(() => ({ promptSignIn: vi.fn(), answer: { status: 200, message: "" }, load: null as { status: number; message: string } | null, thread: null as object | null }));

vi.mock("next/navigation", () => ({
  usePathname: () => "/library",
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
  unstable_rethrow: vi.fn(),
}));
vi.mock("@/src/features/auth/ui/sign-in-prompt", () => ({
  useSignInPrompt: () => ({ requireAuth: () => true, promptSignIn: mocks.promptSignIn }),
}));
vi.mock("@/src/features/usage/ui/usage-context", () => ({ useUsage: () => ({ applyUsage: vi.fn(), usage: null }) }));
vi.mock("@/src/features/study-partner/actions/study-partner", () => ({ sendStudyPartnerMessageAction: vi.fn() }));
vi.mock("@/src/features/documents/actions/uploads", () => ({ uploadPdfForComposerAction: vi.fn() }));
vi.mock("@/src/features/documents/actions/pdf-upload", () => ({ startPdfUploadAction: vi.fn() }));

import { StudyPartnerWorkspace } from "@/src/features/study-partner/ui/study-partner-workspace";
import { ChatWidget } from "@/src/features/study-partner/ui/widget/chat-widget";

const QUESTION = "What is osmosis?";
const AGREE_FIRST = "Agree to the terms to keep using Thales. Reload this page.";

beforeEach(() => {
  mocks.promptSignIn.mockReset();
  mocks.load = null;
  mocks.thread = null;
  Element.prototype.scrollIntoView = vi.fn();
  vi.stubGlobal("fetch", vi.fn(async (url: string) => (url.includes("/messages")
    ? Response.json({ message: mocks.answer.message }, { status: mocks.answer.status })
    : mocks.load
      ? Response.json({ message: mocks.load.message }, { status: mocks.load.status })
      : Response.json(mocks.thread ?? { sessionId: null, documentId: null, documentTitle: null, messages: [] }))));
});

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const surfaces = {
  "the chat page": async () => {
    await act(async () => {
      render(<StudyPartnerWorkspace sessions={[]} attachmentOptions={[]} askAboutSelection={false} preferredProvider="GEMINI" />);
    });
    return document.getElementById("study-partner-message-input") as HTMLTextAreaElement;
  },
  "the study helper": async () => {
    await act(async () => { render(<ChatWidget />); });
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Open the study helper" })); });
    return screen.getByRole("textbox", { name: "Message Thales" }) as HTMLTextAreaElement;
  },
};

describe.each(Object.entries(surfaces))("%s", (_name, open) => {
  async function ask(status: number, message: string) {
    mocks.answer = { status, message };
    const box = await open();
    fireEvent.input(box, { target: { value: QUESTION } });
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Send message" })); });
    expect(vi.mocked(fetch).mock.calls.some(([url]) => url === "/api/study-partner/messages")).toBe(true);
    return box;
  }

  it("tells a removed student the real reason and keeps the question", async () => {
    const box = await ask(403, inviteOnlyMessage);

    expect(screen.getByText(inviteOnlyMessage)).toBeTruthy();
    expect(mocks.promptSignIn).not.toHaveBeenCalled();
    expect(box.value).toBe(QUESTION);
  });

  it("tells a student the terms are waiting and keeps the question", async () => {
    const box = await ask(403, AGREE_FIRST);

    expect(screen.getByText(AGREE_FIRST)).toBeTruthy();
    expect(mocks.promptSignIn).not.toHaveBeenCalled();
    expect(box.value).toBe(QUESTION);
  });

  it.each([
    [401, "Not authenticated."],
    [401, inviteOnlyMessage],
    [403, "Account is not available."],
    [401, AGREE_FIRST],
  ])("still asks to sign in again on %i %s", async (status, message) => {
    const box = await ask(status, message);

    expect(mocks.promptSignIn).toHaveBeenCalledExactlyOnceWith("Your session ended. Sign in again to keep chatting.");
    expect(screen.queryByText(message)).toBeNull();
    expect(box.value).toBe(QUESTION);
  });
});

describe("opening the study helper", () => {
  it("says the terms are waiting, and keeps what is typed", async () => {
    mocks.load = { status: 403, message: AGREE_FIRST };
    const box = await surfaces["the study helper"]();
    fireEvent.input(box, { target: { value: QUESTION } });

    expect(screen.getByRole("alert").textContent).toBe(AGREE_FIRST);
    expect(mocks.promptSignIn).not.toHaveBeenCalled();
    expect(box.value).toBe(QUESTION);
  });

  it.each([
    [401, "Not authenticated."],
    [401, AGREE_FIRST],
    [403, inviteOnlyMessage],
    [500, "Something broke."],
  ])("stays quiet on %i %s", async (status, message) => {
    mocks.load = { status, message };
    await surfaces["the study helper"]();

    expect(screen.queryByRole("alert")).toBeNull();
    expect(mocks.promptSignIn).not.toHaveBeenCalled();
  });
});

describe("a study helper left open until its chat is deleted", () => {
  const GONE = "This chat was deleted. Send your message again to start a new one.";
  const sentSessions = () => vi.mocked(fetch).mock.calls
    .filter(([url]) => url === "/api/study-partner/messages")
    .map(([, init]) => (JSON.parse(String(init?.body)) as { sessionId: string }).sessionId);

  async function sendInOldChat(status: number, message: string) {
    mocks.thread = { sessionId: "old", documentId: null, documentTitle: null, messages: [
      { id: "m1", role: "USER", content: "An old question", createdAt: new Date().toISOString() },
    ] };
    mocks.answer = { status, message };
    const box = await surfaces["the study helper"]();
    fireEvent.input(box, { target: { value: QUESTION } });
    const press = () => act(async () => { fireEvent.click(screen.getByRole("button", { name: "Send message" })); });
    await press();
    return { box, press };
  }

  it("says so, clears the deleted messages, and starts a new chat on the next send", async () => {
    const { box, press } = await sendInOldChat(404, "Conversation not found.");

    expect(screen.getByRole("alert").textContent).toBe(GONE);
    expect(screen.queryByText("An old question")).toBeNull();
    expect(box.value).toBe(QUESTION);

    await press();
    expect(sentSessions()).toEqual(["old", ""]);
  });

  it("keeps the chat when something else is missing", async () => {
    const { press } = await sendInOldChat(404, "Attached document not found.");

    expect(screen.getByRole("alert").textContent).toBe("Attached document not found.");
    expect(screen.getByText("An old question")).toBeTruthy();
    await press();
    expect(sentSessions()).toEqual(["old", "old"]);
  });

  it("says when chats are deleted, as the privacy page does", async () => {
    await surfaces["the study helper"]();

    expect(screen.getByText("Chats are hidden after 24 hours, and deleted the next time anyone opens this window.")).toBeTruthy();
  });
});
