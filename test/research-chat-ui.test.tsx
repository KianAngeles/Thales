// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { DraftAssistMode } from "@prisma/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  refresh: vi.fn(), replace: vi.fn(), push: vi.fn(), rename: vi.fn(), remove: vi.fn(), addSection: vi.fn(),
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: mocks.refresh, replace: mocks.replace, push: mocks.push }),
  usePathname: () => window.location.pathname,
  useSearchParams: () => new URLSearchParams(window.location.search),
}));
vi.mock("@/src/features/study-partner/actions/study-partner", () => ({
  renameStudyPartnerSessionAction: mocks.rename,
  deleteStudyPartnerSessionAction: mocks.remove,
}));
vi.mock("@/src/features/research/actions/outline", () => ({ addSectionAction: mocks.addSection }));

import { saveComposerHandoff } from "@/src/features/research/ui/composer-handoff";
import { ResearchChat } from "@/src/features/research/ui/research-chat";
import { ProjectWorkspace } from "@/src/features/research/ui/project-workspace";
import { ProjectContextProvider } from "@/src/features/research/ui/project-context-panel";
import { continueResearchReply, researchReplyFailure } from "@/src/features/research/domain/chat-reply";
import { offeredModes } from "@/src/features/research/domain/assist-mode";
import { WRITE_HANDOFF_INTENT, WRITE_HANDOFF_REPLY } from "@/src/features/research/domain/write-handoff";
import type { ResearchChatTurn } from "@/src/features/research/domain/chats";
import type { WriteHandoffSection } from "@/src/features/research/ui/write-handoff-card";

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
    JSON.stringify({ type: "saved" }),
    "",
  ].join("\n"));
}

it("replaces the interrupted text and sends Continue once as a new turn in the same chat", async () => {
  const question = "How do I structure a literature review?";
  const complete = "- Group related findings by theme.";
  request.mockResolvedValueOnce(new Response([
    { type: "session", sessionId: "saved-chat" },
    { type: "chunk", text: complete + "\n- Compare what the" },
    { type: "interrupted", text: complete },
  ].map((event) => JSON.stringify(event) + "\n").join("")));
  request.mockResolvedValueOnce(reply("saved-chat"));
  render(<ResearchChat projectId="project-1" projectTitle="Papers" sourceCount={2} />);

  const input = screen.getByRole("textbox", { name: "Ask about your sources" });
  fireEvent.change(input, { target: { value: question } });
  fireEvent.click(screen.getByRole("button", { name: "Send (Ask)" }));
  const button = await screen.findByRole("button", { name: "Continue" });
  expect(screen.getByText("This reply stopped early.")).toBeTruthy();
  expect(screen.queryByText("Compare what the")).toBeNull();
  expect(screen.queryByText(researchReplyFailure)).toBeNull();

  fireEvent.change(input, { target: { value: "Unsent draft" } });
  fireEvent.click(button);
  expect(await screen.findByText("An answer from your sources.")).toBeTruthy();
  expect(request.mock.calls.map(([, options]) => JSON.parse(String(options?.body)))).toEqual([
    { projectId: "project-1", message: question, sessionId: null },
    { projectId: "project-1", message: continueResearchReply, sessionId: "saved-chat" },
  ]);
  expect(screen.getAllByText(question)).toHaveLength(1);
  expect((input as HTMLTextAreaElement).value).toBe("Unsent draft");
});

const writeSections: WriteHandoffSection[] = ["Introduction", "Methods"].map((title) => ({
  id: title.toLowerCase(), title,
  assist: {
    preference: "up_to_draft", hasResearchQuestion: true,
    offered: offeredModes({ preference: "up_to_draft", hasAssignedSources: true }),
    holds: { COACH: 69, STRUCTURE: 109, DRAFT: 202 },
  },
}));

const missingIntroductionSections: WriteHandoffSection[] = ["Methods", "Discussion", "Appendix", "Appendix"].map((title, index) => ({
  ...writeSections[0], id: `sec-${index + 1}`, title,
}));

const introductionTurns: ResearchChatTurn[] = [
  { role: "user", text: "write my introduction for me" },
  { role: "assistant", text: "Start by framing your research question." },
];

it("adds a missing standard section using structural fields only and opens it in Coach", async () => {
  mocks.addSection.mockResolvedValue({ saved: true, createdSectionId: "new-intro" });
  render(<ResearchChat projectId="project-1" projectTitle="Papers" sourceCount={2}
    initialTurns={introductionTurns} writeSections={missingIntroductionSections} />);
  const card = within(screen.getByRole("group", { name: "This project has no Introduction section yet" }));
  const buttons = card.getAllByRole("button");
  expect(buttons.map(({ textContent }) => textContent)).toEqual([
    "Add Introduction section", "Methods", "Discussion", "Appendix 1", "Appendix 2",
  ]);

  fireEvent.click(buttons[0]);
  await waitFor(() => expect(mocks.push).toHaveBeenCalledExactlyOnceWith(
    "/research/project-1?panel=draft&section=new-intro&mode=COACH#research-draft-section", { scroll: false },
  ));
  expect(mocks.addSection).toHaveBeenCalledOnce();
  expect(Object.fromEntries(mocks.addSection.mock.calls[0][1])).toEqual({
    projectId: "project-1", title: "Introduction",
  });
  expect(request).not.toHaveBeenCalled();
});

it("keeps the section mode choices when the requested Introduction already exists", () => {
  render(<ResearchChat projectId="project-1" projectTitle="Papers" sourceCount={2}
    initialTurns={introductionTurns} writeSections={writeSections} />);
  const card = within(screen.getByRole("group", { name: "Introduction" }));
  expect(card.getByRole("button", { name: "Coach Default" })).toBeTruthy();
  expect(card.getByRole("button", { name: "Structure" })).toBeTruthy();
  expect(card.getByRole("button", { name: "Draft" })).toBeTruthy();
  expect(card.queryByRole("button", { name: /Add Introduction/ })).toBeNull();
  expect(mocks.addSection).not.toHaveBeenCalled();
});

it("gives duplicate section buttons distinct accessible labels and routes by id", () => {
  render(<ResearchChat projectId="project-1" projectTitle="Papers" sourceCount={2}
    initialTurns={[{ role: "user", text: "draft my whole paper" }, introductionTurns[1]]}
    writeSections={missingIntroductionSections} />);
  const card = within(screen.getByRole("group", { name: "Thales drafts one section at a time" }));
  fireEvent.click(card.getByRole("button", { name: "Appendix 1" }));
  fireEvent.click(card.getByRole("button", { name: "Appendix 2" }));
  expect(mocks.push.mock.calls).toEqual([
    ["/research/project-1?panel=draft&section=sec-3&mode=COACH#research-draft-section", { scroll: false }],
    ["/research/project-1?panel=draft&section=sec-4&mode=COACH#research-draft-section", { scroll: false }],
  ]);
});

it("shows the real section choices under the reply and restores the card from saved turns", () => {
  const initialTurns: ResearchChatTurn[] = [
    { role: "user", text: "Finish my essay" },
    { role: "assistant", text: "I can't do that." },
  ];
  const chat = <ResearchChat projectId="project-1" projectTitle="Papers" sessionId="saved-chat"
    sourceCount={2} initialTurns={initialTurns} writeSections={writeSections} />;
  const name = "Thales drafts one section at a time";
  const firstView = render(chat);
  const reply = screen.getByText("I can't do that.").closest("li");
  const card = screen.getByRole("group", { name });
  expect(reply?.contains(card)).toBe(true);
  expect(within(card).getAllByRole("button").map((button) => button.textContent)).toEqual(["Introduction", "Methods"]);
  firstView.unmount();

  render(chat);
  const savedCard = screen.getByRole("group", { name });
  fireEvent.click(within(savedCard).getByRole("button", { name: "Introduction" }));
  expect(mocks.push).toHaveBeenCalledExactlyOnceWith("/research/project-1?panel=draft&section=introduction&mode=COACH&chat=saved-chat#research-draft-section", { scroll: false });
  expect(request).not.toHaveBeenCalled();
});

it("keeps the ordinary chat request and offers section modes once the assistant replies", async () => {
  request.mockResolvedValue(reply("saved-chat"));
  render(<ResearchChat projectId="project-1" projectTitle="Papers" sourceCount={2} writeSections={writeSections} />);
  fireEvent.change(screen.getByRole("textbox", { name: "Ask about your sources" }), { target: { value: "write my introduction" } });
  fireEvent.click(screen.getByRole("button", { name: "Send (Ask)" }));

  const card = await screen.findByRole("group", { name: "Introduction" });
  expect(screen.getByText("An answer from your sources.")).toBeTruthy();
  expect(JSON.parse(String(request.mock.calls[0][1]?.body))).toEqual({
    projectId: "project-1", message: "write my introduction", sessionId: null,
  });
  const coach = within(card).getByRole("button", { name: "Coach Default" });
  expect(within(coach).getByText("up to 69 credits")).toBeTruthy();
  expect(within(coach).getByText("Questions about your own writing, and what to weigh. Writes nothing into your part.")).toBeTruthy();
  const draft = within(card).getByRole("button", { name: "Draft" });
  expect(within(draft).getByText("up to 202 credits")).toBeTruthy();
  fireEvent.click(draft);
  expect(mocks.push).toHaveBeenCalledExactlyOnceWith(
    `/research/project-1?panel=draft&section=introduction&mode=${DraftAssistMode.DRAFT}&chat=saved-chat#research-draft-section`, { scroll: false },
  );
  expect(request).toHaveBeenCalledOnce();
});

it("does not show a handoff for a question about how to write", () => {
  render(<ResearchChat projectId="project-1" projectTitle="Papers" sourceCount={2} writeSections={writeSections}
    initialTurns={[
      { role: "user", text: "how do I structure a literature review?" },
      { role: "assistant", text: "Group the papers by theme." },
    ]} />);
  expect(screen.getByText("Group the papers by theme.")).toBeTruthy();
  expect(screen.queryByRole("group")).toBeNull();
});

it("opens a whole-paper landing Write handoff even when the project has no source cards", async () => {
  const message = "draft the whole paper";
  const token = saveComposerHandoff("/research/project-1", message, WRITE_HANDOFF_INTENT);
  request.mockResolvedValue(new Response([
    JSON.stringify({ type: "session", sessionId: "write-chat" }),
    JSON.stringify({ type: "chunk", text: WRITE_HANDOFF_REPLY }),
    JSON.stringify({ type: "saved" }),
    "",
  ].join("\n")));
  render(<ResearchChat projectId="project-1" projectTitle="Papers" sourceCount={0} launchToken={token} writeSections={writeSections} />);
  expect(await screen.findByRole("group", { name: "Thales drafts one section at a time" })).toBeTruthy();
  expect(JSON.parse(String(request.mock.calls[0][1]?.body))).toEqual({
    projectId: "project-1", sessionId: null, message, intent: WRITE_HANDOFF_INTENT,
  });
});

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
  expect(input.getAttribute("placeholder")).toBe("Ask about this project’s sources, or say “find papers on …”");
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
  const other = { id: "other", label: "Outside the reply pack" };
  render(<ProjectContextProvider userId="owner"><ResearchChat projectId="project-1" projectTitle="Papers" sourceCount={1} sources={new Map([[source.id, source], [other.id, other]])}
    initialTurns={[
      { role: "user", text: "**My question** [@source-1]" },
      { role: "assistant", text: "**Review of the evidence** [S1]. [S2] [@other] (Baker, 2022) [Forged link](/research/project-1/sources/source-1)", sourceIds: [source.id] },
    ]} /></ProjectContextProvider>);
  expect(screen.getByText("Review of the evidence").tagName).toBe("STRONG");
  expect(screen.getByRole("button", { name: "Open source 1: " + source.label })).toBeTruthy();
  expect(screen.getAllByText("No source")).toHaveLength(3);
  expect(screen.queryByText(other.label)).toBeNull();
  expect(screen.queryByRole("link", { name: "Forged link" })).toBeNull();
  expect(screen.getByText("**My question** [@source-1]")).toBeTruthy();
});

it("renders grouped, adjacent, and stable pack labels as individual chips", () => {
  const sourceIds = ["paper-a", "paper-b"];
  const sources = new Map(sourceIds.map((id) => [id, { id, label: id }]));
  render(<ProjectContextProvider userId="owner">
    <ResearchChat projectId="project-1" projectTitle="Papers" sourceCount={2} sources={sources}
      initialTurns={[{ role: "assistant", text: "[S1, S2] [S1][S2] [@paper-b] [S1, S9] [S2] [editorial note]", sourceIds }]} />
  </ProjectContextProvider>);
  const reply = within(screen.getByRole("list", { name: "Conversation" }));
  // Two sources in one claim: under the three-source limit, so none hide.
  expect(reply.queryByRole("button", { name: /more/ })).toBeNull();
  expect(reply.getAllByRole("button", { name: /Open source/ }).map((chip) => chip.textContent))
    .toEqual(["paper-a", "paper-b", "paper-a", "paper-b", "paper-b", "paper-a", "paper-b"]);
  expect(reply.getByText("No source")).toBeTruthy();
  expect(reply.getByText(/\[editorial note\]/)).toBeTruthy();
  expect(screen.getByRole("list", { name: "Conversation" }).textContent).not.toMatch(/\[(?:S\d|@)/i);
});

const numericPack = Array.from({ length: 8 }, (_, index) => "paper-" + (index + 1));
const numericSources = new Map(numericPack.map((id, index) => [id, { id, label: "Paper " + (index + 1) }]));

function renderNumericCitations(text: string, sourceIds = numericPack) {
  render(<ProjectContextProvider userId="owner">
    <ResearchChat projectId="project-1" projectTitle="Papers" sourceCount={numericSources.size} sources={numericSources}
      initialTurns={[{ role: "assistant", text, sourceIds }]} />
  </ProjectContextProvider>);
  return screen.getByRole("list", { name: "Conversation" });
}

it.each([
  ["[8]", [8]],
  ["[1, 2]", [1, 2]],
  ["[1-3]", [1, 2, 3]],
  ["[1,3,5]", [1, 3, 5]],
  ["[2–3, 8]", [2, 3, 8]],
] as const)("renders bare marker %s as pack positions %j", (marker, positions) => {
  const conversation = renderNumericCitations("The evidence links screen use and attention " + marker + ".");
  expect(within(conversation).getAllByRole("button", { name: /^Open source/ }).map((button) => button.textContent))
    .toEqual(positions.map((position) => "Paper " + position));
  expect(conversation.textContent).not.toContain(marker);
});

it("uses an amber warning for every missing number in the reply pack", () => {
  const conversation = renderNumericCitations("Two claims [8]. One claim [3-5].", numericPack.slice(0, 3));
  const reply = within(conversation);
  expect(reply.getByRole("button", { name: "Open source 3: Paper 3" })).toBeTruthy();
  expect(reply.getAllByText("No source")).toHaveLength(3);
  expect(reply.getAllByText("No source").every((warning) => warning.classList.contains("text-warning"))).toBe(true);
  expect(conversation.textContent).not.toMatch(/\[\d/);
});

it("preserves ordinary brackets, Markdown link labels and numeric arrays in code", () => {
  const conversation = renderNumericCitations([
    "Use [sic], see [[8]](https://example.com), and run `[0, 1]` or `[S1]`.",
    "",
    "```js", "const indices = [1, 2];", "```",
    "",
    "The evidence shows this [8].",
  ].join("\n"));
  const reply = within(conversation);
  expect(conversation.textContent).toContain("[sic]");
  expect(conversation.textContent).toContain("see [8]");
  expect(reply.getByText("[0, 1]").tagName).toBe("CODE");
  expect(reply.getByText("[S1]").tagName).toBe("CODE");
  expect(reply.getByText("const indices = [1, 2];").closest("pre")).toBeTruthy();
  expect(reply.getAllByRole("button", { name: /^Open source/ })).toHaveLength(1);
  expect(reply.getByRole("button", { name: "Open source 8: Paper 8" })).toBeTruthy();
  expect(reply.queryByText("No source")).toBeNull();
});

it("keeps every in-pack source in an oversized numeric range with bounded overflow", () => {
  const conversation = renderNumericCitations("The evidence [1-99999999999999999999999].");
  const reply = within(conversation);
  fireEvent.click(reply.getByRole("button", { name: "+5 more" }));
  expect(reply.getAllByRole("button", { name: /^Open source/ })).toHaveLength(numericPack.length);
  expect(reply.getAllByText("No source")).toHaveLength(1);
  expect(conversation.textContent).not.toContain("[1-");
});

it("caps each sentence's twelve-source group independently and expands every chip", () => {
  const sourceIds = Array.from({ length: 12 }, (_, index) => "paper-" + (index + 1));
  const sources = new Map(sourceIds.map((id) => [id, { id, label: id }]));
  const group = "[" + sourceIds.map((_, index) => "S" + (index + 1)).join(", ") + "]";
  render(<ProjectContextProvider userId="owner">
    <ResearchChat projectId="project-1" projectTitle="Papers" sourceCount={12} sources={sources}
      initialTurns={[{ role: "assistant", text: "First finding " + group + ". Second finding " + group + ".", sourceIds }]} />
  </ProjectContextProvider>);
  const conversation = screen.getByRole("list", { name: "Conversation" });
  const reply = within(conversation);
  expect(reply.getAllByRole("button", { name: /Open source/ })).toHaveLength(6);
  for (const toggle of reply.getAllByRole("button", { name: "+9 more" })) fireEvent.click(toggle);
  expect(reply.getAllByRole("button", { name: /Open source/ })).toHaveLength(24);
  expect(conversation.textContent).not.toContain(group);
});

it("shows the first three chips across inline markup and never hides or counts No source", () => {
  const sourceIds = ["paper-a", "paper-b", "paper-c", "paper-d", "paper-e"];
  const sources = new Map(sourceIds.map((id) => [id, { id, label: id }]));
  render(<ProjectContextProvider userId="owner">
    <ResearchChat projectId="project-1" projectTitle="Papers" sourceCount={5} sources={sources}
      initialTurns={[{ role: "assistant", text: "The **evidence [S1, 2]** indicates better recall [3-4, 9, 5].", sourceIds }]} />
  </ProjectContextProvider>);
  const reply = within(screen.getByRole("list", { name: "Conversation" }));
  const labels = () => reply.getAllByRole("button", { name: /Open source/ }).map((button) => button.textContent);
  expect(labels()).toEqual(sourceIds.slice(0, 3));
  expect(reply.getByText("No source").classList.contains("text-warning")).toBe(true);
  const toggle = reply.getByRole("button", { name: "+2 more", expanded: false });
  fireEvent.click(toggle);
  expect(labels()).toEqual(sourceIds);
  expect(toggle.getAttribute("aria-expanded")).toBe("true");
  expect(reply.getAllByText("No source")).toHaveLength(1);
});

function renderWorkspace(active = true) {
  window.history.replaceState(null, "", "/research/project-1" + (active ? "?chat=saved-chat" : ""));
  const chats = [
    { id: "saved-chat", title: "Compare papers", updatedAt: new Date("2026-01-02"), messageCount: 2 },
    { id: "other-chat", title: "Other chat", updatedAt: new Date("2026-01-01"), messageCount: 1 },
  ];
  return render(<ProjectWorkspace
    project={{ id: "project-1", title: "Papers", phase: "SOURCES", meta: "2 sources", details: [], archived: false }}
    chats={chats} chat={{ sourceCount: 2, sessionId: active ? "saved-chat" : undefined }} />);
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

it("the chat's source links open the Sources tab beside the chat, keeping the open chat", () => {
  window.history.replaceState(null, "", "/research/project-1?chat=saved-chat");
  render(<ProjectContextProvider userId="owner">
    <ResearchChat projectId="project-1" projectTitle="Papers" sessionId="saved-chat" sourceCount={0} initialTurns={[]} />
  </ProjectContextProvider>);
  expect(screen.getByRole("link", { name: "Add a PDF or DOI" }).getAttribute("href"))
    .toBe("/research/project-1?chat=saved-chat&panel=sources&upload=1#source-upload");
  expect(screen.queryByRole("link", { name: "Generate a source card" })).toBeNull();
  expect(screen.queryByText(/or find papers to get started/)).toBeNull();
});

const START_LINE = "Start by asking a question, or say “find papers on …”.";

it("starts a chat with no turns with one line above the composer, gone after the first message", async () => {
  request.mockResolvedValueOnce(reply("saved-chat"));
  render(<ResearchChat projectId="project-1" projectTitle="Papers" sourceCount={0} />);
  const line = screen.getByText(START_LINE);
  const input = screen.getByRole("textbox", { name: "Ask about your sources" });
  expect(line.compareDocumentPosition(input) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  fireEvent.change(input, { target: { value: "hello" } });
  fireEvent.click(screen.getByRole("button", { name: "Send (Ask)" }));
  expect(screen.queryByText(START_LINE)).toBeNull();
  await screen.findByText("An answer from your sources.");
});

it("shows no start line on a chat with turns, or while a landing question is on its way", () => {
  const view = render(<ResearchChat projectId="project-1" projectTitle="Papers" sessionId="saved-chat" sourceCount={2}
    initialTurns={[{ role: "user", text: "hello" }, { role: "assistant", text: "hi" }]} />);
  expect(screen.queryByText(START_LINE)).toBeNull();
  view.unmount();
  render(<ResearchChat projectId="project-1" projectTitle="Papers" sourceCount={2} launchToken="token" />);
  expect(screen.queryByText(START_LINE)).toBeNull();
});

it("never shows the get-started line once the chat has turns", () => {
  render(<ResearchChat projectId="project-1" projectTitle="Papers" sessionId="saved-chat" sourceCount={0}
    initialTurns={[{ role: "user", text: "hello" }, { role: "assistant", text: "hi" }]} />);
  expect(screen.queryByText(/or find papers to get started/)).toBeNull();
});

function ndjson(...events: Record<string, unknown>[]) {
  return new Response(events.map((event) => JSON.stringify(event) + "\n").join(""));
}
const sentBody = (call: number) => JSON.parse(String(request.mock.calls[call][1]?.body));

it("lets the composer send at zero sources", async () => {
  request.mockResolvedValueOnce(reply("saved-chat"));
  render(<ResearchChat projectId="project-1" projectTitle="Papers" sourceCount={0} />);
  const input = screen.getByRole("textbox", { name: "Ask about your sources" }) as HTMLTextAreaElement;
  expect(input.disabled).toBe(false);
  expect(input.getAttribute("placeholder")).toBe("Ask about this project’s sources, or say “find papers on …”");
  expect(screen.getByText("No sources yet. Say “find papers on …” to start.")).toBeTruthy();
  fireEvent.change(input, { target: { value: "hello there" } });
  expect(fireEvent.keyDown(input, { key: "Enter" })).toBe(false);
  expect(await screen.findByText("An answer from your sources.")).toBeTruthy();
  expect(sentBody(0).message).toBe("hello there");
});

it("the Find papers chip sends paper-search intent once, then clears", async () => {
  request.mockResolvedValue(reply("saved-chat"));
  render(<ResearchChat projectId="project-1" projectTitle="Papers" sourceCount={2} />);
  const input = screen.getByRole("textbox", { name: "Ask about your sources" });
  const chip = screen.getByRole("button", { name: "Find papers" });
  expect(chip.getAttribute("aria-pressed")).toBe("false");
  fireEvent.click(chip);
  expect(chip.getAttribute("aria-pressed")).toBe("true");
  fireEvent.change(input, { target: { value: "sleep and memory" } });
  fireEvent.click(screen.getByRole("button", { name: "Send (Ask)" }));
  await waitFor(() => expect(request).toHaveBeenCalledTimes(1));
  expect(sentBody(0).intent).toBe("paper-search");
  expect(chip.getAttribute("aria-pressed")).toBe("false");
  await screen.findByText("An answer from your sources.");
  fireEvent.change(input, { target: { value: "second" } });
  fireEvent.click(screen.getByRole("button", { name: "Send (Ask)" }));
  await waitFor(() => expect(request).toHaveBeenCalledTimes(2));
  expect(sentBody(1).intent).toBeUndefined();
});

it("shows a papers card from the stream and keeps its message id", async () => {
  const card = { kind: "papers", query: "sleep", filters: {}, pages: [], failedProviders: [], results: [{
    key: "k1", provider: "openalex", externalId: "W1", doi: null, title: "Sleep paper", authors: [], year: 2020,
    publication: null, type: null, abstract: null, citedByCount: null, isOpenAccess: false, pdfUrl: null, landingUrl: null,
  }] };
  request.mockResolvedValueOnce(ndjson({ type: "session", sessionId: "saved-chat" }, { type: "card", card, messageId: "msg-9" }, { type: "saved" }));
  render(<ResearchChat projectId="project-1" projectTitle="Papers" sourceCount={0} />);
  fireEvent.change(screen.getByRole("textbox", { name: "Ask about your sources" }), { target: { value: "find papers on sleep" } });
  fireEvent.click(screen.getByRole("button", { name: "Send (Ask)" }));
  expect(await screen.findByText("Sleep paper")).toBeTruthy();
  expect(screen.getByText('Papers for "sleep"')).toBeTruthy();
});

it("the no-sources card button sends its query as a paper search", async () => {
  request.mockResolvedValueOnce(ndjson({ type: "session", sessionId: "saved-chat" },
    { type: "card", card: { kind: "no-sources", suggestQuery: "Sleep and memory" }, messageId: "m" }, { type: "saved" }));
  request.mockResolvedValueOnce(reply("saved-chat"));
  render(<ResearchChat projectId="project-1" projectTitle="Papers" sourceCount={0} />);
  fireEvent.change(screen.getByRole("textbox", { name: "Ask about your sources" }), { target: { value: "explain my methodology" } });
  fireEvent.click(screen.getByRole("button", { name: "Send (Ask)" }));
  fireEvent.click(await screen.findByRole("button", { name: 'Find papers on "Sleep and memory"' }));
  await waitFor(() => expect(request).toHaveBeenCalledTimes(2));
  expect(sentBody(1)).toMatchObject({ message: "Sleep and memory", intent: "paper-search" });
});

it("says the sources are not read yet when the project has sources but none can be read", () => {
  render(<ResearchChat projectId="project-1" projectTitle="Papers" sourceCount={0} totalSourceCount={5} />);
  expect(screen.getByText("None of your sources is read yet. Read them in Sources, or say “find papers on …”.")).toBeTruthy();
  expect(screen.queryByText(/No sources yet/)).toBeNull();
  expect(screen.queryByRole("link", { name: "Generate a source card" })).toBeNull();
});

it("opens Sources from a no-sources card that knows the project has unread sources", async () => {
  request.mockResolvedValueOnce(ndjson({ type: "session", sessionId: "saved-chat" },
    { type: "card", card: { kind: "no-sources", suggestQuery: "Sleep and memory", sourceCount: 5 }, messageId: "m" }, { type: "saved" }));
  render(<ResearchChat projectId="project-1" projectTitle="Papers" sourceCount={0} totalSourceCount={5} />);
  fireEvent.change(screen.getByRole("textbox", { name: "Ask about your sources" }), { target: { value: "explain" } });
  fireEvent.click(screen.getByRole("button", { name: "Send (Ask)" }));
  expect(await screen.findByText(/None of your 5 sources has been read yet/)).toBeTruthy();
  expect(screen.getByRole("link", { name: "Open Sources" }).getAttribute("href")).toContain("panel=sources");
  expect(screen.getByRole("button", { name: 'Find papers on "Sleep and memory"' })).toBeTruthy();
});

it("restores the Find papers chip with the draft when a send fails", async () => {
  request.mockResolvedValueOnce(Response.json({ message: "Too fast." }, { status: 429 }));
  request.mockResolvedValueOnce(reply("saved-chat"));
  render(<ResearchChat projectId="project-1" projectTitle="Papers" sourceCount={2} />);
  const input = screen.getByRole("textbox", { name: "Ask about your sources" }) as HTMLTextAreaElement;
  const chip = screen.getByRole("button", { name: "Find papers" });
  fireEvent.click(chip);
  fireEvent.change(input, { target: { value: "sleep and memory" } });
  fireEvent.click(screen.getByRole("button", { name: "Send (Ask)" }));
  expect(await screen.findByText("Too fast.")).toBeTruthy();
  expect(input.value).toBe("sleep and memory");
  expect(chip.getAttribute("aria-pressed")).toBe("true");
  fireEvent.click(screen.getByRole("button", { name: "Send (Ask)" }));
  await waitFor(() => expect(request).toHaveBeenCalledTimes(2));
  expect(sentBody(1).intent).toBe("paper-search");
});

it("says the terms are waiting, and keeps the question", async () => {
  const message = "Agree to the terms to keep using Thales. Reload this page.";
  request.mockResolvedValueOnce(Response.json({ message }, { status: 403 }));
  render(<ResearchChat projectId="project-1" projectTitle="Papers" sourceCount={2} />);
  const input = screen.getByRole("textbox", { name: "Ask about your sources" }) as HTMLTextAreaElement;
  fireEvent.change(input, { target: { value: "sleep and memory" } });
  fireEvent.click(screen.getByRole("button", { name: "Send (Ask)" }));
  expect(await screen.findByText(message)).toBeTruthy();
  expect(input.value).toBe("sleep and memory");
});

it("exposes the composer height so a card footer can stick above it", () => {
  let notify: () => void = () => {};
  class FakeObserver {
    constructor(callback: () => void) { notify = callback; }
    observe() {}
    disconnect() {}
  }
  vi.stubGlobal("ResizeObserver", FakeObserver);
  const rect = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect")
    .mockReturnValue({ height: 138 } as DOMRect);
  const { container } = render(<ResearchChat projectId="project-1" projectTitle="Papers" sourceCount={2} />);
  const holder = container.querySelector<HTMLElement>("div.flex-1");
  expect(holder?.style.getPropertyValue("--chat-composer-height")).toBe("138px");
  rect.mockReturnValue({ height: 160 } as DOMRect);
  act(() => notify());
  expect(holder?.style.getPropertyValue("--chat-composer-height")).toBe("160px");
});

it("replaces the streamed reply with the stored text from the saved event", async () => {
  request.mockResolvedValueOnce(new Response([
    { type: "session", sessionId: "saved-chat" },
    { type: "chunk", text: "Streamed reply." },
    { type: "saved", text: "Stored reply." },
  ].map((event) => JSON.stringify(event) + "\n").join("")));
  render(<ResearchChat projectId="project-1" projectTitle="Papers" sourceCount={2} />);
  fireEvent.change(screen.getByRole("textbox", { name: "Ask about your sources" }), { target: { value: "Compare" } });
  fireEvent.click(screen.getByRole("button", { name: "Send (Ask)" }));
  expect(await screen.findByText("Stored reply.")).toBeTruthy();
  expect(screen.queryByText("Streamed reply.")).toBeNull();
});

it("resolves a streamed [S1.k] against the pack the route numbered, not the page's cards", async () => {
  const location = (findingId: string, label: string) => ({ findingId, label, quote: "a quote", pdfPage: 4, section: null });
  // The page knows three findings; the pack the model saw was trimmed to two.
  request.mockResolvedValueOnce(new Response([
    { type: "session", sessionId: "saved-chat", sourceIds: ["s1"], findingIdsBySource: { s1: ["f1", "f2"] } },
    { type: "chunk", text: "Workload matters [S1.2]. Sleep matters [S1.3]." },
    { type: "error", message: researchReplyFailure },
  ].map((event) => JSON.stringify(event) + "\n").join("")));
  render(<ResearchChat projectId="project-1" projectTitle="Papers" sourceCount={1}
    sources={new Map([["s1", { id: "s1", label: "Okano 2019", title: "Okano paper" }]])}
    findingLocations={{ s1: { f2: location("f2", "p. 5"), f3: location("f3", "p. 9") } }} />);
  fireEvent.change(screen.getByRole("textbox", { name: "Ask about your sources" }), { target: { value: "Compare" } });
  fireEvent.click(screen.getByRole("button", { name: "Send (Ask)" }));
  expect(await screen.findByRole("link", { name: /Okano 2019 · p\. 5/ })).toBeTruthy();
  expect(screen.queryByRole("link", { name: /p\. 9/ })).toBeNull();
  expect(screen.getByText("Okano 2019")).toBeTruthy();
});

it("labels citations by the papers actually sent when fewer went than first planned", async () => {
  const sources = new Map(["paper-a", "paper-b"].map((id) => [id, { id, label: id }]));
  request.mockResolvedValueOnce(ndjson(
    { type: "session", sessionId: "saved-chat", sourceIds: ["paper-a", "paper-b"] },
    { type: "meta", provider: "GROQ", model: "m", sourceIds: ["paper-b"], findingIdsBySource: {} },
    { type: "chunk", text: "Sleep fell [S1]." },
    { type: "saved" },
  ));
  render(<ProjectContextProvider userId="owner">
    <ResearchChat projectId="project-1" projectTitle="Papers" sourceCount={2} sources={sources} />
  </ProjectContextProvider>);
  fireEvent.change(screen.getByRole("textbox", { name: "Ask about your sources" }), { target: { value: "Why?" } });
  fireEvent.click(screen.getByRole("button", { name: "Send (Ask)" }));
  expect((await screen.findByRole("button", { name: /Open source/ })).textContent).toBe("paper-b");
});
