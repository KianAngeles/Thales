// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { scholarSearchLengths } from "@/src/features/research/domain/scholar";
import { takeComposerHandoff, takeComposerHandoffEntry } from "@/src/features/research/ui/composer-handoff";
import { WRITE_HANDOFF_INTENT } from "@/src/features/research/domain/write-handoff";
import { ResearchLandingComposer } from "@/src/features/research/ui/research-landing-composer";

const { push } = vi.hoisted(() => ({ push: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));
vi.mock("@/src/features/research/actions/sources", () => ({ addUploadedSourceAction: vi.fn() }));
vi.mock("@/src/features/research/ui/resolve-scholar-upload", () => ({ ResolveScholarUpload: () => null }));

afterEach(() => {
  cleanup();
  push.mockClear();
  window.sessionStorage.clear();
});

const project = {
  id: "project", title: "Retrieval practice", phaseLabel: "Synthesis", sourceCount: 2, groundedCount: 2,
  sections: [{ id: "methods-id", title: "Methods" }],
};

it("prevents sending 4,001 characters to project chat and uses the Study Partner limit without a project", () => {
  render(<ResearchLandingComposer projects={[project]} />);
  const prompt = screen.getByRole("textbox", { name: "Research prompt" });
  const send = screen.getByRole<HTMLButtonElement>("button", { name: "Send (Ask)" });

  expect(screen.queryByText(/\/ 4,000/)).toBeNull();
  fireEvent.change(prompt, { target: { value: "a".repeat(4_000) } });
  expect(screen.getByText("4,000 / 4,000")).toBeTruthy();
  expect(send.disabled).toBe(false);

  fireEvent.change(prompt, { target: { value: "a".repeat(4_001) } });
  expect(screen.getByText("4,001 / 4,000")).toBeTruthy();
  expect(send.disabled).toBe(true);
  fireEvent.click(send);
  fireEvent.keyDown(prompt, { key: "Enter" });
  expect(push).not.toHaveBeenCalled();

  fireEvent.click(screen.getByRole("button", { name: "Project: Retrieval practice" }));
  fireEvent.click(screen.getByRole("menuitem", { name: "No project" }));
  expect(send.disabled).toBe(false);
  expect(screen.queryByText(/\/ 4,000/)).toBeNull();
  fireEvent.change(prompt, { target: { value: "a".repeat(8_001) } });
  expect(screen.getByText("8,001 / 8,000")).toBeTruthy();
  expect(send.disabled).toBe(true);
});

it("opens project Ask in the chat-first view", async () => {
  render(<ResearchLandingComposer projects={[project]} />);
  fireEvent.change(screen.getByRole("textbox", { name: "Research prompt" }), { target: { value: "Compare the methods" } });
  fireEvent.click(screen.getByRole("button", { name: "Send (Ask)" }));

  await waitFor(() => expect(push).toHaveBeenCalledOnce());
  const destination = new URL(push.mock.calls[0][0], "http://localhost");
  expect(destination.pathname).toBe("/research/project");
  expect(destination.searchParams.has("panel")).toBe(false);
  expect(destination.hash).toBe("#research-chat");
  const token = destination.searchParams.get("ask");
  expect(token).toBeTruthy();
  expect(takeComposerHandoff(token!, destination.pathname)).toBe("Compare the methods");
});

it.each([
  ["draft the whole paper for me", true],
  ["write my Methods", false],
] as const)("routes the Write request %j without putting the request in the URL", async (message, wholePaper) => {
  render(<ResearchLandingComposer projects={[{ ...project, groundedCount: 0 }]} />);
  fireEvent.click(screen.getByRole("button", { name: "Research mode: Ask" }));
  fireEvent.click(screen.getByRole("menuitem", { name: /^Write/ }));
  fireEvent.change(screen.getByRole("textbox", { name: "Writing request (optional)" }), { target: { value: message } });
  fireEvent.click(screen.getByRole("button", { name: "Open (Write)" }));
  await waitFor(() => expect(push).toHaveBeenCalledOnce());
  const destination = new URL(push.mock.calls[0][0], "http://localhost");
  expect(destination.pathname).toBe("/research/project");
  expect(decodeURIComponent(destination.href)).not.toContain(message);
  if (wholePaper) {
    // The chat answers the handoff; the Draft tab opens beside it.
    expect(destination.searchParams.get("panel")).toBe("draft");
    expect(destination.hash).toBe("#research-chat");
    expect(takeComposerHandoffEntry(destination.searchParams.get("ask")!, destination.pathname))
      .toEqual({ text: message, intent: WRITE_HANDOFF_INTENT });
  } else {
    expect(Object.fromEntries(destination.searchParams)).toEqual({ panel: "draft", section: "methods-id", mode: "COACH" });
    expect(window.sessionStorage.length).toBe(0);
  }
});

it("uses the scholar query and identifier limits and passes valid text as a prefill", async () => {
  render(<ResearchLandingComposer projects={[project]} />);
  fireEvent.click(screen.getByRole("button", { name: "Research mode: Ask" }));
  fireEvent.click(screen.getByRole("menuitem", { name: /Search/ }));
  const prompt = screen.getByRole("textbox", { name: "Research prompt" });
  const send = screen.getByRole<HTMLButtonElement>("button", { name: "Send (Search)" });

  fireEvent.change(prompt, { target: { value: "a".repeat(scholarSearchLengths.query.min - 1) } });
  expect(send.disabled).toBe(true);
  fireEvent.change(prompt, { target: { value: "a".repeat(scholarSearchLengths.query.max) } });
  expect(send.disabled).toBe(false);
  fireEvent.change(prompt, { target: { value: "a".repeat(scholarSearchLengths.query.max + 1) } });
  expect(send.disabled).toBe(true);

  const identifier = "10.1234/" + "a".repeat(scholarSearchLengths.identifier.max - "10.1234/".length);
  fireEvent.change(prompt, { target: { value: "doi:" + identifier + "a" } });
  expect(send.disabled).toBe(true);
  fireEvent.change(prompt, { target: { value: "doi:" + identifier } });
  expect(send.disabled).toBe(false);
  fireEvent.click(send);

  await waitFor(() => expect(push).toHaveBeenCalledOnce());
  const destination = new URL(push.mock.calls[0][0], "http://localhost");
  expect(destination.searchParams.get("panel")).toBe("sources");
  expect(destination.searchParams.get("find")).toBe("1");
  expect(destination.href).not.toContain(identifier);
  expect(destination.searchParams.has("scholar")).toBe(false);
  const token = destination.searchParams.get("scholarIntent");
  expect(token).toBeTruthy();
  expect(takeComposerHandoff(token!, destination.pathname + "#scholar-search")).toBe(identifier);
  expect(destination.searchParams.get("lookup")).toBe("1");
});

// "Look up a DOI" pre-fills `doi:`; what the box holds when it is sent decides
// whether the scholar form opens on a lookup or a topic search.
it.each([
  ["a topic typed over it searches the topic", "food allergen detection system", "food allergen detection system", false],
  ["a DOI typed after it is still a lookup", "doi:10.1038/nature12373", "10.1038/nature12373", true],
  ["a bare DOI typed over it is still a lookup", "10.1038/nature12373", "10.1038/nature12373", true],
] as const)("Look up a DOI, then %s", async (_, typed, handedOff, lookup) => {
  render(<ResearchLandingComposer projects={[project]} />);
  fireEvent.click(screen.getByRole("button", { name: "Research mode: Ask" }));
  fireEvent.click(screen.getByRole("menuitem", { name: /Search/ }));
  fireEvent.click(screen.getByRole("button", { name: "Look up a DOI" }));
  const prompt = screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Research prompt" });
  expect(prompt.value).toBe("doi:");

  fireEvent.change(prompt, { target: { value: typed } });
  fireEvent.click(screen.getByRole("button", { name: "Send (Search)" }));

  await waitFor(() => expect(push).toHaveBeenCalledOnce());
  const destination = new URL(push.mock.calls[0][0], "http://localhost");
  expect(destination.hash).toBe("#scholar-search");
  expect(destination.searchParams.get("lookup")).toBe(lookup ? "1" : null);
  expect(takeComposerHandoff(destination.searchParams.get("scholarIntent")!, destination.pathname + "#scholar-search")).toBe(handedOff);
});

it.each([
  ["Analyze", "Synthesis action", "Find gaps", "synthesis", "synthesis-gaps", "view", "synthesis-gaps"],
  ["Analyze", "Synthesis action", "Contradictions", "synthesis", "synthesis-contradictions", "view", "synthesis-contradictions"],
  ["Analyze", "Synthesis action", "Themes", "synthesis", "synthesis-themes", "view", "synthesis-themes"],
  ["Analyze", "Synthesis action", "Literature matrix", "synthesis", "synthesis-matrix", "view", "synthesis-matrix"],
  ["Write", "Section", "Methods", "draft", "research-draft-section", "section", "methods-id"],
  ["Review", "Review action", "Readiness check", "review", "review-readiness", "", ""],
  ["Review", "Review action", "AI review", "review", "review-ai", "", ""],
])(
  "opens %s at the chosen %s option %s",
  async (mode, picker, label, tab, anchor, parameter, value) => {
    render(<ResearchLandingComposer projects={[project]} />);
    const privateDraft = "My unsent draft";
    fireEvent.change(screen.getByRole("textbox", { name: "Research prompt" }), { target: { value: privateDraft } });
    fireEvent.click(screen.getByRole("button", { name: "Research mode: Ask" }));
    fireEvent.click(screen.getByRole("menuitem", { name: new RegExp("^" + mode) }));

    expect(screen.queryByRole("textbox", { name: "Research prompt" })).toBeNull();
    const open = screen.getByRole<HTMLButtonElement>("button", { name: "Open (" + mode + ")" });
    expect(open.disabled).toBe(true);
    const option = screen.getByRole<HTMLOptionElement>("option", { name: label });
    fireEvent.change(screen.getByRole("combobox", { name: picker }), { target: { value: option.value } });
    expect(push).not.toHaveBeenCalled();
    fireEvent.click(open);

    await waitFor(() => expect(push).toHaveBeenCalledOnce());
    const destination = new URL(push.mock.calls[0][0], "http://localhost");
    const params = parameter ? { panel: tab, [parameter]: value } : { panel: tab };
    if (mode === "Write") Object.assign(params, { mode: "COACH" });
    expect(Object.fromEntries(destination.searchParams)).toEqual(params);
    expect(destination.hash).toBe("#" + anchor);
    expect(window.sessionStorage.length).toBe(0);
  },
);
