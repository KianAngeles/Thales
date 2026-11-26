// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ResearchPhase } from "@prisma/client";
import type { ReactNode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ refresh: vi.fn(), replace: vi.fn(), rename: vi.fn(), remove: vi.fn() }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: mocks.refresh, replace: mocks.replace }),
  usePathname: () => window.location.pathname,
  useSearchParams: () => new URLSearchParams(window.location.search),
}));
vi.mock("@/src/features/study-partner/actions/study-partner", () => ({
  renameStudyPartnerSessionAction: mocks.rename,
  deleteStudyPartnerSessionAction: mocks.remove,
}));

import { saveComposerHandoff } from "@/src/features/research/ui/composer-handoff";
import { ResearchChat } from "@/src/features/research/ui/research-chat";
import { ProjectWorkspace } from "@/src/features/research/ui/project-workspace";
import { ProjectContextProvider } from "@/src/features/research/ui/project-context-panel";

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
    JSON.stringify({ type: "session", sessionId, title: "Compare these papers", updatedAt: "2026-01-02T00:00:00Z" }),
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

it("renders bold assistant markdown with a source chip while keeping student text plain", () => {
  const source = { id: "source-1", label: "Reyes 2024" };
  render(<ProjectContextProvider userId="owner"><ResearchChat projectId="project-1" projectTitle="Papers" sourceCount={1} sources={new Map([[source.id, source]])}
    initialTurns={[
      { role: "user", text: "**My question** [@source-1]" },
      { role: "assistant", text: "**Review of the evidence** [S1]. [S2] [@source-1] (Baker, 2022) [Forged link](/research/project-1/sources/source-1)", sourceIds: [source.id] },
    ]} /></ProjectContextProvider>);
  expect(screen.getByText("Review of the evidence").tagName).toBe("STRONG");
  expect(screen.getByRole("button", { name: "Open source 1: " + source.label })).toBeTruthy();
  expect(screen.getAllByText("No source")).toHaveLength(3);
  expect(screen.queryByRole("link", { name: "Forged link" })).toBeNull();
  expect(screen.getByText("**My question** [@source-1]")).toBeTruthy();
});

function renderWorkspace(active = true) {
  window.history.replaceState(null, "", "/research/project-1" + (active ? "?chat=saved-chat" : ""));
  const chats = [
    { id: "saved-chat", title: "Compare papers", updatedAt: new Date("2026-01-02"), messageCount: 2 },
    { id: "other-chat", title: "Other chat", updatedAt: new Date("2026-01-01"), messageCount: 1 },
  ];
  return render(<ProjectWorkspace
    project={{ id: "project-1", title: "Papers", phase: "SOURCES", meta: "2 sources", details: [], archived: false }}
    chats={chats} panels={{} as Record<ResearchPhase, ReactNode>} chat={{ sourceCount: 2, sessionId: active ? "saved-chat" : undefined }} />);
}

it("updates the active heading and list row from the saved rename before refreshing", async () => {
  mocks.rename.mockResolvedValue({ success: true, title: "Methods" });
  renderWorkspace();
  expect(screen.getByRole("heading", { name: "Compare papers" })).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "More actions for Compare papers" }));
  fireEvent.click(screen.getByRole("menuitem", { name: "Rename" }));
  fireEvent.change(screen.getByRole("textbox", { name: "Conversation title" }), { target: { value: "Methods" } });
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(mocks.rename).toHaveBeenCalledExactlyOnceWith("saved-chat", "Methods", "project-1"));
  expect(await screen.findByRole("heading", { name: "Methods" })).toBeTruthy();
  expect(screen.getByRole("link", { name: /Methods/ })).toBeTruthy();
});

it("updates the heading and list when the first message creates a titled chat", async () => {
  request.mockResolvedValue(reply("new-chat"));
  renderWorkspace(false);
  expect(screen.getByRole("heading", { name: "New chat" })).toBeTruthy();
  fireEvent.change(screen.getByRole("textbox", { name: "Ask about your sources" }), { target: { value: "Compare these papers" } });
  fireEvent.click(screen.getByRole("button", { name: "Send (Ask)" }));
  expect(await screen.findByRole("heading", { name: "Compare these papers" })).toBeTruthy();
  expect(screen.getByRole("link", { name: /Compare these papers/ }).getAttribute("aria-current")).toBe("page");
});

it("cancels the centered deletion dialog and deletes only the confirmed chat", async () => {
  mocks.remove.mockResolvedValue({ success: true });
  renderWorkspace();
  const openDelete = (title: string) => {
    fireEvent.click(screen.getByRole("button", { name: "More actions for " + title }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Delete" }));
    return screen.getByRole("dialog", { name: "Delete this chat?" });
  };
  const dialog = openDelete("Compare papers");
  const cancel = within(dialog).getByRole("button", { name: "Cancel" });
  expect(document.activeElement).toBe(cancel);
  expect(dialog.parentElement?.classList.contains("justify-center")).toBe(true);
  fireEvent.click(cancel);
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.getByRole("link", { name: /Compare papers/ })).toBeTruthy();
  expect(mocks.remove).not.toHaveBeenCalled();

  fireEvent.click(within(openDelete("Compare papers")).getByRole("button", { name: "Delete" }));
  await waitFor(() => expect(mocks.remove).toHaveBeenCalledExactlyOnceWith("saved-chat", "project-1"));
  expect(mocks.replace).toHaveBeenCalledWith("/research/project-1#research-chat", { scroll: false });
  expect(screen.queryByRole("link", { name: /Compare papers/ })).toBeNull();
  expect(screen.getByRole("link", { name: /Other chat/ })).toBeTruthy();
});

it("uses Escape to close only the confirmation when opened from the project drawer", () => {
  renderWorkspace();
  fireEvent.click(screen.getByRole("button", { name: "Project menu" }));
  const drawer = screen.getByRole("dialog", { name: "Project workspace" });
  fireEvent.click(within(drawer).getByRole("button", { name: "More actions for Compare papers" }));
  fireEvent.click(within(drawer).getByRole("menuitem", { name: "Delete" }));
  const dialog = screen.getByRole("dialog", { name: "Delete this chat?" });
  const cancel = within(dialog).getByRole("button", { name: "Cancel" });
  fireEvent.keyDown(cancel, { key: "Escape" });
  expect(screen.queryByRole("dialog", { name: "Delete this chat?" })).toBeNull();
  expect(screen.getByRole("dialog", { name: "Project workspace" })).toBe(drawer);
  expect(mocks.remove).not.toHaveBeenCalled();
});
