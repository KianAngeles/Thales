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
  window.history.replaceState(null, "", "/research/project-1?tab=synthesis&ask=" + token + "#research-chat");
  request.mockResolvedValue(reply("saved-chat"));

  render(<ResearchChat projectId="project-1" sourceCount={2} launchToken={token} />);

  expect(await screen.findByText("An answer from your sources.")).toBeTruthy();
  expect(JSON.parse(String(request.mock.calls[0][1]?.body))).toMatchObject({
    sessionId: null, projectId: "project-1", message: "Compare these papers",
  });
  expect(window.location.search).toBe("?tab=synthesis&chat=saved-chat");
  expect(mocks.refresh).toHaveBeenCalledOnce();
});

it("renders existing turns and sends the next question with the same session ID", async () => {
  window.history.replaceState(null, "", "/research/project-1?tab=synthesis&chat=saved-chat#research-chat");
  request.mockResolvedValue(reply("saved-chat"));
  render(<ResearchChat projectId="project-1" sourceCount={2} sessionId="saved-chat" title="Compare papers"
    initialTurns={[{ role: "user", text: "First question" }]} />);
  expect(screen.getByText("First question")).toBeTruthy();
  fireEvent.change(screen.getByRole("textbox", { name: "Ask about your sources" }),
    { target: { value: "Second question" } });
  fireEvent.click(screen.getByRole("button", { name: "Ask" }));

  expect(await screen.findByText("An answer from your sources.")).toBeTruthy();
  expect(JSON.parse(String(request.mock.calls[0][1]?.body))).toMatchObject({
    sessionId: "saved-chat", projectId: "project-1", message: "Second question",
  });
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
    .toBe("/research/project-1?tab=synthesis#research-chat");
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
  expect(mocks.replace).toHaveBeenCalledWith("/research/project-1?tab=synthesis#research-chat", { scroll: false });
});
