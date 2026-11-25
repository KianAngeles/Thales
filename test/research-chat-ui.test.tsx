// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ refresh: vi.fn(), replace: vi.fn(), rename: vi.fn(), remove: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: mocks.refresh, replace: mocks.replace }) }));
vi.mock("@/src/features/study-partner/actions/study-partner", () => ({
  renameStudyPartnerSessionAction: mocks.rename,
  deleteStudyPartnerSessionAction: mocks.remove,
}));

import { saveComposerHandoff } from "@/src/features/research/ui/composer-handoff";
import { ResearchChat } from "@/src/features/research/ui/research-chat";
import { ResearchChatList } from "@/src/features/research/ui/research-chat-list";

const request = vi.fn<typeof fetch>();

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal("fetch", request);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  window.sessionStorage.clear();
  window.history.replaceState(null, "", "/");
});

function reply(sessionId: string) {
  return new Response([
    JSON.stringify({ type: "session", sessionId }),
    JSON.stringify({ type: "chunk", text: "An answer from your sources." }),
    "",
  ].join("\n"));
}

it("opens a landing Ask as a fresh thread and puts its saved ID in the URL", async () => {
  const token = saveComposerHandoff("/research/project-1", "Compare these papers");
  window.history.replaceState(null, "", "/research/project-1?ask=" + token + "#research-chat");
  request.mockResolvedValue(reply("saved-chat"));

  render(<ResearchChat projectId="project-1" projectTitle="Papers" sourceCount={2} launchToken={token} />);

  expect(await screen.findByText("An answer from your sources.")).toBeTruthy();
  expect(JSON.parse(String(request.mock.calls[0][1]?.body))).toMatchObject({
    sessionId: null, projectId: "project-1", message: "Compare these papers",
  });
  expect(window.location.search).toBe("?chat=saved-chat");
  expect(mocks.refresh).toHaveBeenCalledOnce();
});

it("renders existing turns and sends the next question with the same session ID", async () => {
  window.history.replaceState(null, "", "/research/project-1?chat=saved-chat#research-chat");
  request.mockResolvedValue(reply("saved-chat"));
  render(<ResearchChat projectId="project-1" projectTitle="Papers" sourceCount={2} sessionId="saved-chat" title="Compare papers"
    initialTurns={[{ role: "user", text: "First question" }]} />);
  expect(screen.getByText("First question")).toBeTruthy();
  fireEvent.change(screen.getByRole("textbox", { name: "Ask about your sources" }),
    { target: { value: "Second question" } });
  fireEvent.click(screen.getByRole("button", { name: "Send (Ask)" }));

  expect(await screen.findByText("An answer from your sources.")).toBeTruthy();
  expect(JSON.parse(String(request.mock.calls[0][1]?.body))).toMatchObject({
    sessionId: "saved-chat", projectId: "project-1", message: "Second question",
  });
});

it("keeps Shift+Enter and IME composition in the textarea and sends on Enter", async () => {
  request.mockResolvedValue(reply("saved-chat"));
  render(<ResearchChat projectId="project-1" projectTitle="Papers" sourceCount={2} />);
  const input = screen.getByRole("textbox", { name: "Ask about your sources" });
  expect(input.getAttribute("placeholder")).toBe("Ask about this project’s sources…");
  expect(screen.getByText("Grounded on 2 sources")).toBeTruthy();
  fireEvent.change(input, { target: { value: "Compare\nthese sources" } });
  expect(fireEvent.keyDown(input, { key: "Enter", shiftKey: true })).toBe(true);
  expect(fireEvent.keyDown(input, { key: "Enter", isComposing: true })).toBe(true);
  expect(request).not.toHaveBeenCalled();
  expect(fireEvent.keyDown(input, { key: "Enter" })).toBe(false);
  expect(await screen.findByText("An answer from your sources.")).toBeTruthy();
  expect(JSON.parse(String(request.mock.calls[0][1]?.body)).message).toBe("Compare\nthese sources");
});

it("shows the project limit and blocks all submissions above it", () => {
  render(<ResearchChat projectId="project-1" projectTitle="Papers" sourceCount={2} />);
  const input = screen.getByRole("textbox", { name: "Ask about your sources" });
  const button = screen.getByRole<HTMLButtonElement>("button", { name: "Send (Ask)" });
  fireEvent.change(input, { target: { value: "x".repeat(4000) } });
  expect(button.disabled).toBe(false);
  fireEvent.change(input, { target: { value: "x".repeat(4001) } });
  expect(screen.getByText("4,001 / 4,000")).toBeTruthy();
  expect(button.disabled).toBe(true);
  fireEvent.click(button);
  fireEvent.keyDown(input, { key: "Enter" });
  expect(request).not.toHaveBeenCalled();
});

it("links to New chat, renames within the project, and asks before deleting", async () => {
  const confirm = vi.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValueOnce(true);
  mocks.rename.mockResolvedValue({ success: true });
  mocks.remove.mockResolvedValue({ success: true });
  render(<ResearchChatList projectId="project-1" activeSessionId="saved-chat" chats={[{
    id: "saved-chat", title: "Compare papers", updatedAt: new Date("2026-01-02"),
    messageCount: 2,
  }]} />);
  expect(screen.getByRole("link", { name: "New chat" }).getAttribute("href"))
    .toBe("/research/project-1#research-chat");
  const actions = () => fireEvent.click(screen.getByRole("button", { name: "More actions for Compare papers" }));
  const remove = () => fireEvent.click(screen.getByRole("menuitem", { name: "Delete" }));

  actions();
  fireEvent.click(screen.getByRole("menuitem", { name: "Rename" }));
  fireEvent.change(screen.getByRole("textbox", { name: "Conversation title" }), { target: { value: "Methods" } });
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(mocks.rename).toHaveBeenCalledExactlyOnceWith("saved-chat", "Methods", "project-1"));
  await waitFor(() => screen.getByRole("button", { name: "More actions for Compare papers" }));

  actions();
  remove();
  expect(confirm).toHaveBeenCalledOnce();
  expect(mocks.remove).not.toHaveBeenCalled();
  actions();
  remove();
  await waitFor(() => expect(mocks.remove).toHaveBeenCalledExactlyOnceWith("saved-chat", "project-1"));
  expect(mocks.replace).toHaveBeenCalledWith("/research/project-1#research-chat", { scroll: false });
});
