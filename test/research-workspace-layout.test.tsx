// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { ResearchPhase } from "@prisma/client";
import type { AnchorHTMLAttributes, ReactNode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { getPhases, toPhaseParam } from "@/src/features/research/domain/phases";
import { readSynthesisStatus } from "@/src/features/research/server/synthesis-status";
import { ProjectWorkspace } from "@/src/features/research/ui/project-workspace";
import { SynthesisTab } from "@/src/features/research/ui/synthesis-tab";

const state = vi.hoisted(() => ({ search: "", pathname: "/research/project-1" }));
vi.mock("next/navigation", () => ({
  usePathname: () => state.pathname,
  useSearchParams: () => new URLSearchParams(state.search),
  useRouter: () => ({ refresh: vi.fn(), replace: vi.fn() }),
}));
vi.mock("next/link", () => ({
  default: ({ onNavigate, ...props }: AnchorHTMLAttributes<HTMLAnchorElement> & { onNavigate?: () => void }) => (
    <a {...props} onClick={(event) => {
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
const panels = Object.fromEntries(
  getPhases().map(({ phase, label }) => [phase, <p key={phase}>{label} content</p>]),
) as Record<ResearchPhase, ReactNode>;
const chats = [{ id: "chat-1", title: "Compare methods", updatedAt: new Date("2026-01-02"), messageCount: 2 }];

beforeEach(() => { state.search = ""; });
afterEach(cleanup);

function renderWorkspace(search: string, nextStep?: { message: string; href: string; label: string } | null) {
  state.search = search;
  return render(<ProjectWorkspace project={project} panels={panels} chats={chats} nextStep={nextStep}
    context={{
      userId: "owner", projectId: project.id, archived: false, sources: [], sourceDetail: null,
      content: { outputs: null, citations: null, project: null },
    }}
    chat={{ sourceCount: 3 }} />);
}

it.each(getPhases())("renders the existing $label panel for its old deep link", ({ phase, label }) => {
  const tab = toPhaseParam(phase);
  renderWorkspace("?tab=" + tab);

  const workspaceNav = screen.getByRole("navigation", { name: "Project phases" });
  const links = within(workspaceNav).getAllByRole("link");
  expect(links).toHaveLength(6);
  expect(links.find((link) => link.getAttribute("aria-current") === "page")?.getAttribute("href"))
    .toBe(state.pathname + "?panel=" + tab);
  expect(within(workspaceNav).getByRole("button", { name: "Current project phase: Sources" })).toBeTruthy();
  expect(within(screen.getByRole("region", { name: label })).getByText(label + " content")).toBeTruthy();
  expect(screen.getByRole("button", { name: "Show project context" })).toBeTruthy();
  expect(screen.queryByRole("textbox", { name: "Research chat composer" })).toBeNull();
});

it.each(["", "?chat=chat-1"])("shows the chat with no active phase link for %s", (search) => {
  renderWorkspace(search);
  expect(screen.getByRole("textbox", { name: "Research chat composer" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "Show project context" })).toBeTruthy();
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
  render(<ProjectWorkspace project={project} panels={panels} chats={chats}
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
    context={{
      userId: "owner", projectId: project.id, archived: false, sources: [], sourceDetail: null,
      content: { outputs: null, citations: null, project: null },
    }}
    chat={{ sourceCount: 3 }} />);

  const [nav] = screen.getAllByRole("navigation", { name: "Sections" });
  const names = within(nav).getAllByRole("link").map((link) => link.textContent);
  expect(names[0]).toMatch(/^Introduction120w/);
  expect(names[1]).toMatch(/^Appendix 10w/);
  // Matched ignoring case and spacing, and numbered by outline position.
  expect(names[2]).toMatch(/^ appendix  215w/);
  expect(within(nav).getByRole("link", { name: /appendix\s+2/i }).getAttribute("aria-current")).toBe("true");
});
