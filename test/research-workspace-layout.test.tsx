// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { ResearchPhase } from "@prisma/client";
import type { AnchorHTMLAttributes, ReactNode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { getPhases, toPhaseParam } from "@/src/features/research/domain/phases";
import type { ProjectContextData } from "@/src/features/research/ui/project-context-panel";
import { readSynthesisStatus } from "@/src/features/research/server/synthesis-status";
import { ProjectWorkspace } from "@/src/features/research/ui/project-workspace";
import { SynthesisTab } from "@/src/features/research/ui/synthesis-tab";

const state = vi.hoisted(() => ({ search: "", pathname: "/research/project-1", push: (() => {}) as (href: string) => void }));
vi.mock("next/navigation", () => ({
  usePathname: () => state.pathname,
  useSearchParams: () => new URLSearchParams(state.search),
  useRouter: () => ({ refresh: vi.fn(), replace: vi.fn(), push: state.push }),
}));
vi.mock("next/link", () => ({
  default: ({ onNavigate, scroll, ...props }: AnchorHTMLAttributes<HTMLAnchorElement> & { onNavigate?: () => void; scroll?: boolean }) => (
    <a {...props} data-scroll={String(scroll)} onClick={(event) => {
      event.preventDefault();
      onNavigate?.();
    }} />
  ),
}));
vi.mock("@/src/features/study-partner/actions/study-partner", () => ({
  renameStudyPartnerSessionAction: vi.fn(),
  deleteStudyPartnerSessionAction: vi.fn(),
}));
vi.mock("@/src/features/research/ui/artifact-editor", () => ({ ArtifactEditor: () => null }));
vi.mock("@/src/features/research/ui/synthesis-panel", () => ({ SynthesisPanel: ({ children }: { children: ReactNode }) => children }));
vi.mock("@/src/features/research/ui/research-chat", () => ({
  ResearchChat: () => <textarea aria-label="Research chat composer" />,
}));

const project = {
  id: "project-1",
  title: "Retrieval practice",
  phase: ResearchPhase.SOURCES,
  meta: "3 sources · Undergraduate · APA 7",
  details: ["Thesis", "IMRaD"],
  archived: false,
};
const content = {
  ...Object.fromEntries(getPhases().map(({ phase, label }) => [toPhaseParam(phase), <p key={phase}>{label} content</p>])),
  draft: <textarea aria-label="Part text" />,
  outputs: <p>Outputs content</p>, citations: <p>Citations content</p>, project: <p>Project content</p>,
} as ProjectContextData["content"];
const context: ProjectContextData = {
  userId: "owner", projectId: "project-1", archived: false, sources: [], sourceDetail: null,
  sourceTools: <p>Find papers form</p>, content,
};
const chats = [{ id: "chat-1", title: "Compare methods", updatedAt: new Date("2026-01-02"), messageCount: 2 }];

beforeEach(() => { state.search = ""; state.push = vi.fn(); window.localStorage.clear(); });
afterEach(cleanup);

function renderWorkspace(search: string, nextStep?: { message: string; href: string; label: string } | null, dock = 1100) {
  state.search = search;
  // The dock row is measured once on mount (jsdom has no ResizeObserver).
  const bounds = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, dock, 700));
  const view = render(<ProjectWorkspace project={project} chats={chats} nextStep={nextStep}
    context={context} chat={{ sourceCount: 3 }} />);
  bounds.mockRestore();
  return view;
}

const composer = () => screen.getByRole("textbox", { name: "Research chat composer" });
const shown = (element: HTMLElement) => element.closest("[hidden]") === null;

it.each(getPhases())("opens the $label tab beside the chat for its old ?tab= link", ({ phase, label }) => {
  const tab = toPhaseParam(phase);
  renderWorkspace("?tab=" + tab);

  const workspaceNav = screen.getByRole("navigation", { name: "Project phases" });
  const links = within(workspaceNav).getAllByRole("link");
  expect(links).toHaveLength(6);
  expect(links.find((link) => link.getAttribute("aria-current") === "page")?.getAttribute("href"))
    .toBe(state.pathname + "?panel=" + tab);
  expect(within(workspaceNav).getByRole("button", { name: "Current project phase: Sources" })).toBeTruthy();
  const panel = screen.getByRole("tabpanel", { name: label });
  expect(shown(panel)).toBe(true);
  if (tab === "draft") expect(within(panel).getByRole("textbox", { name: "Part text" })).toBeTruthy();
  else if (tab === "sources") expect(within(panel).getByText("Find papers form")).toBeTruthy();
  else expect(within(panel).getByText(label + " content")).toBeTruthy();
  expect(shown(composer())).toBe(true);
});

it("keeps the chat on screen while a panel tab is open", () => {
  renderWorkspace("?panel=draft");
  expect(shown(composer())).toBe(true);
  expect(shown(screen.getByRole("tabpanel", { name: "Draft" }))).toBe(true);
  expect(screen.getByRole("complementary", { name: "Project panel" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "Hide project panel" }).textContent).toContain("Panel");
});

it("makes each tab a panel-width container, marked when docked", () => {
  renderWorkspace("?panel=draft");
  const draft = screen.getByRole("tabpanel", { name: "Draft" });
  expect(draft.classList.contains("@container/panel")).toBe(true);
  expect(draft.classList.contains("group/panel")).toBe(true);
  expect(draft.hasAttribute("data-docked")).toBe(true);
  cleanup();
  renderWorkspace("?panel=draft", undefined, 800);
  expect(screen.getByRole("tabpanel", { name: "Draft" }).hasAttribute("data-docked")).toBe(false);
});

it("lists the nine tabs in order with a divider before Outputs", () => {
  renderWorkspace("?panel=question");
  const tabs = screen.getAllByRole("tab");
  expect(tabs.map((tab) => tab.textContent)).toEqual(
    ["Question", "Sources", "Synthesis", "Outline", "Draft", "Review", "Outputs", "Citations", "Project"]);
  expect(tabs[6].previousElementSibling?.hasAttribute("data-tab-divider")).toBe(true);
});

it("a phase in the project column opens that tab instead of replacing the chat", () => {
  renderWorkspace("?chat=chat-1");
  const nav = screen.getByRole("navigation", { name: "Project phases" });
  expect(within(nav).getByRole("link", { name: /Synthesis/ }).getAttribute("href"))
    .toBe(state.pathname + "?chat=chat-1&panel=synthesis");
  expect(shown(composer())).toBe(true);
});

it("phase links, Next step and Add a chapter or part do not scroll the page", () => {
  renderWorkspace("?chat=chat-1", { message: "1 source added since this was generated.", href: "/research/project-1?panel=synthesis#synthesis-generate", label: "Review synthesis" });
  const links = within(screen.getByRole("navigation", { name: "Project phases" })).getAllByRole("link");
  expect(links.length).toBeGreaterThan(0);
  for (const link of links) expect(link.getAttribute("data-scroll")).toBe("false");
  const next = within(screen.getByRole("region", { name: "Next step" })).getByRole("link", { name: "Review synthesis" });
  expect(next.getAttribute("data-scroll")).toBe("false");
  // It keeps the chat open, as the phase links do, so the chat keeps its place.
  const href = new URL(next.getAttribute("href")!, "http://localhost");
  expect(href.pathname).toBe("/research/project-1");
  expect(href.searchParams.get("chat")).toBe("chat-1");
  expect(href.searchParams.get("panel")).toBe("synthesis");
  expect(href.hash).toBe("#synthesis-generate");
  cleanup();

  state.search = "?tab=draft";
  render(<ProjectWorkspace project={project} chats={chats}
    draft={{ sections: [{ id: "c1", parentId: null, title: "Chapter One", words: 0, wordTarget: 1000 }], paperWords: 0, paperTarget: 1000 }}
    context={context} chat={{ sourceCount: 3 }} />);
  const add = screen.getAllByRole("link", { name: "Add a chapter or part in Outline" });
  expect(add.length).toBeGreaterThan(0);
  for (const link of add) expect(link.getAttribute("data-scroll")).toBe("false");
});

it("keeps unsaved Draft text when switching tabs and closing the panel", () => {
  const push = vi.fn();
  state.push = push;
  renderWorkspace("?panel=draft");
  const editor = screen.getByRole("textbox", { name: "Part text" }) as HTMLTextAreaElement;
  fireEvent.change(editor, { target: { value: "My unsaved paragraph" } });

  fireEvent.click(screen.getByRole("tab", { name: "Citations" }));
  expect(push).toHaveBeenLastCalledWith(state.pathname + "?panel=citations", { scroll: false });
  expect(shown(screen.getByRole("tabpanel", { name: "Citations" }))).toBe(true);
  expect(shown(editor)).toBe(false);
  fireEvent.click(screen.getByRole("tab", { name: "Draft" }));
  expect(screen.getByRole("textbox", { name: "Part text" })).toBe(editor);
  expect(editor.value).toBe("My unsaved paragraph");

  fireEvent.click(screen.getByRole("button", { name: "Hide project panel" }));
  expect(screen.queryByRole("complementary", { name: "Project panel" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Show project panel" }));
  expect(screen.getByRole("textbox", { name: "Part text" })).toBe(editor);
  expect(editor.value).toBe("My unsaved paragraph");
});

it("keeps the composer text and scroll when the panel opens, resizes and closes", () => {
  state.push = vi.fn();
  renderWorkspace("");
  const box = composer() as HTMLTextAreaElement;
  fireEvent.change(box, { target: { value: "Half-typed question" } });
  box.scrollTop = 40;

  fireEvent.click(screen.getByRole("button", { name: "Show project panel" }));
  fireEvent.keyDown(screen.getByRole("separator", { name: "Resize panel" }), { key: "ArrowLeft" });
  fireEvent.click(screen.getByRole("button", { name: "Hide project panel" }));

  expect(composer()).toBe(box);
  expect(box.value).toBe("Half-typed question");
  expect(box.scrollTop).toBe(40);
});

it("old ?tab=sources&find=1 opens Sources with its Find papers tools beside the chat", () => {
  renderWorkspace("?tab=sources&find=1");
  expect(screen.getByRole("tab", { name: "Sources" }).getAttribute("aria-selected")).toBe("true");
  expect(within(screen.getByRole("tabpanel", { name: "Sources" })).getByText("Find papers form")).toBeTruthy();
  expect(shown(composer())).toBe(true);
});

it("on a narrow screen the panel is a full-screen sheet with Back to chat", () => {
  state.push = vi.fn();
  renderWorkspace("", undefined, 800);
  fireEvent.click(screen.getByRole("button", { name: "Show project panel" }));
  const sheet = screen.getByRole("dialog", { name: "Project panel" });
  expect(screen.queryByRole("separator", { name: "Resize panel" })).toBeNull();
  fireEvent.click(within(sheet).getByRole("button", { name: "Back to chat" }));
  expect(screen.queryByRole("dialog", { name: "Project panel" })).toBeNull();
  expect(shown(composer())).toBe(true);
});

it("Escape closes the docked panel and returns focus to the Panel button", async () => {
  renderWorkspace("?panel=citations");
  const tab = screen.getByRole("tab", { name: "Citations" });
  tab.focus();
  fireEvent.keyDown(tab, { key: "Escape" });
  expect(screen.queryByRole("complementary", { name: "Project panel" })).toBeNull();
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("button", { name: "Show project panel" })));
});

it.each(["", "?chat=chat-1"])("shows the chat with no active phase link for %s", (search) => {
  renderWorkspace(search);
  expect(screen.getByRole("textbox", { name: "Research chat composer" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "Show project panel" })).toBeTruthy();
  const phaseLinks = within(screen.getByRole("navigation", { name: "Project phases" })).getAllByRole("link");
  expect(phaseLinks.every((link) => !link.hasAttribute("aria-current"))).toBe(true);
  const thread = screen.getByRole("link", { name: /Compare methods/ });
  expect(thread.getAttribute("aria-current")).toBe(search ? "page" : null);
});

it("makes Current guidance available on focus and toggles it by activation", () => {
  renderWorkspace("?tab=draft");
  const guidance = "Add the literature you are working from";
  const marker = screen.getByRole("button", { name: "Current project phase: Sources", description: guidance });
  const text = document.getElementById(marker.getAttribute("aria-controls")!);
  expect(text?.hidden).toBe(true);

  fireEvent.click(marker);
  expect(marker.getAttribute("aria-expanded")).toBe("true");
  expect(text?.hidden).toBe(false);
  fireEvent.click(marker);
  expect(text?.hidden).toBe(true);

  const focusVisible = vi.spyOn(marker, "matches").mockImplementation((selector) => selector === ":focus-visible");
  act(() => marker.focus());
  expect(document.activeElement).toBe(marker);
  expect(marker.getAttribute("aria-expanded")).toBe("true");
  expect(text?.hidden).toBe(false);
  expect(screen.getByRole("link", { name: "Sources" }).getAttribute("aria-current")).toBeNull();
  focusVisible.mockRestore();
});

it("opens the project drawer, traps focus, and restores the trigger on Escape", () => {
  renderWorkspace("");
  const trigger = screen.getByRole("button", { name: "Project menu" });
  trigger.focus();
  fireEvent.click(trigger);
  const dialog = screen.getByRole("dialog", { name: "Project workspace" });
  expect(dialog.classList.contains("border-r")).toBe(true);
  expect(dialog.parentElement?.classList.contains("items-stretch")).toBe(true);
  expect(dialog.parentElement?.classList.contains("justify-end")).toBe(false);
  const first = within(dialog).getByRole("button", { name: "Close project menu" });
  const last = within(dialog).getByRole("button", { name: "More actions for Compare methods" });
  expect(trigger.getAttribute("aria-expanded")).toBe("true");
  expect(document.activeElement).toBe(first);

  expect(fireEvent.keyDown(first, { key: "Tab", shiftKey: true })).toBe(false);
  expect(document.activeElement).toBe(last);
  expect(fireEvent.keyDown(last, { key: "Tab" })).toBe(false);
  expect(document.activeElement).toBe(first);

  fireEvent.keyDown(first, { key: "Escape" });
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(trigger.getAttribute("aria-expanded")).toBe("false");
  expect(document.activeElement).toBe(trigger);
});

it.each(["Review", "New chat", /Compare methods/])("closes the drawer on %s navigation", (name) => {
  renderWorkspace("");
  fireEvent.click(screen.getByRole("button", { name: "Project menu" }));
  const drawer = screen.getByRole("dialog");
  fireEvent.click(within(drawer).getByRole("link", { name }));
  expect(screen.queryByRole("dialog")).toBeNull();
});

it("hides Next step when there are no coverage or staleness warnings", () => {
  const status = readSynthesisStatus({
    projectId: project.id, rows: [], subQuestions: [], qualifyingSourceIds: [],
  });
  expect(status.nextStep).toBeNull();
  renderWorkspace("", status.nextStep);
  expect(screen.queryByRole("region", { name: "Next step" })).toBeNull();
});

it("links a real staleness warning to the existing synthesis controls", () => {
  const status = readSynthesisStatus({
    projectId: project.id, rows: [], subQuestions: [],
    themeArtifact: { content: {}, sourceIds: ["older"] }, qualifyingSourceIds: ["older", "recent"],
  });
  renderWorkspace("", status.nextStep);
  const next = screen.getByRole("region", { name: "Next step" });
  expect(within(next).getByText("1 source added since this was generated.")).toBeTruthy();
  expect(within(next).getByRole("link", { name: "Review synthesis" }).getAttribute("href"))
    .toBe(state.pathname + "?panel=synthesis#synthesis-generate");
});

it("leaves Synthesis with just a link to chat, preserving the selected thread", () => {
  render(<SynthesisTab projectId={project.id} projectTitle={project.title} rows={[]} artifacts={[]}
    sourceLabels={new Map()} qualifyingSourceIds={[]} hasResearchQuestion={false}
    remainingCredits={1} allowanceCredits={1} themeMap={null} warnings={[]} staleness={null}
    chatHref={state.pathname + "?chat=chat-1#research-chat"} />);
  expect(screen.queryByRole("textbox", { name: "Research chat composer" })).toBeNull();
  expect(screen.getByRole("link", { name: "Ask about these sources" }).getAttribute("href"))
    .toBe(state.pathname + "?chat=chat-1#research-chat");
});

it("numbers repeated section titles in the Draft tab's section list", () => {
  state.search = "?tab=draft&section=s3";
  render(<ProjectWorkspace project={project} chats={chats}
    draft={{
      sections: [
        { id: "c1", parentId: null, title: "Chapter One", words: 0, wordTarget: 1000 },
        { id: "s1", parentId: "c1", title: "Introduction", words: 120, wordTarget: 300 },
        { id: "s2", parentId: "c1", title: "Appendix", words: 0, wordTarget: null },
        { id: "s3", parentId: "c1", title: " appendix ", words: 15, wordTarget: null },
      ],
      paperWords: 135,
      paperTarget: 1000,
    }}
    context={context}
    chat={{ sourceCount: 3 }} />);

  const [nav] = screen.getAllByRole("navigation", { name: "Sections" });
  const names = within(nav).getAllByRole("link").map((link) => link.textContent);
  expect(names[0]).toMatch(/^Introduction120w/);
  expect(names[1]).toMatch(/^Appendix 10w/);
  // Matched ignoring case and spacing, and numbered by outline position.
  expect(names[2]).toMatch(/^ appendix  215w/);
  expect(within(nav).getByRole("link", { name: /appendix\s+2/i }).getAttribute("aria-current")).toBe("true");
});

it("Escape on the resize handle closes the panel too and returns focus to the Panel button", async () => {
  renderWorkspace("?panel=citations");
  const handle = screen.getByRole("separator", { name: "Resize panel" });
  handle.focus();
  fireEvent.keyDown(handle, { key: "Escape" });
  expect(screen.queryByRole("complementary", { name: "Project panel" })).toBeNull();
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("button", { name: "Show project panel" })));
});
