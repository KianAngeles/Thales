// @vitest-environment jsdom

import type { ComponentProps } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";

const mocks = vi.hoisted(() => ({ critique: vi.fn(), refresh: vi.fn(), save: vi.fn() }));
vi.mock("@/src/features/research/actions/critique", () => ({ critiqueSectionAction: mocks.critique }));
vi.mock("@/src/features/research/actions/section-text", () => ({ saveSectionTextAction: mocks.save }));
vi.mock("@/src/features/research/actions/draft", () => ({
  generateSectionDraftAction: vi.fn(), setSectionAssistModeAction: vi.fn(),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: mocks.refresh }) }));

import { CritiquePanel } from "@/src/features/research/ui/critique-panel";
import { SectionEditor } from "@/src/features/research/ui/section-editor";

const TEXT = "This might perhaps matter [@s1].";
const sources = new Map([["s1", { id: "s1", label: "Reyes 2021" }]]);
const finding = {
  kind: "hedging" as const, paragraph: 1, quote: "might perhaps",
  note: "Two qualifiers weaken the point. Compare [@s1].",
};
const report = {
  findings: [finding], reviewedText: TEXT, provider: "GROQ", model: "test-model", sourceCount: 1,
};
type Props = ComponentProps<typeof CritiquePanel>;
function panel(overrides: Partial<Props> = {}) {
  return <CritiquePanel projectId="p1" sectionId="sec1" text={TEXT} savedText={TEXT} saving={false} price={33} sources={sources} {...overrides} />;
}
const run = () => fireEvent.click(screen.getByRole("button", { name: /Run critique/ }));

beforeEach(() => { mocks.critique.mockResolvedValue(report); });
afterEach(cleanup);

describe("critique in the Draft tab", () => {
  it("is reachable without drafting assistance and never saves or rewrites text", async () => {
    render(<SectionEditor projectId="p1" section={{
      id: "sec1", title: "Introduction", studentContent: TEXT, aiContent: "AI's separate words.",
      wordTarget: 100, aiContentMode: "DRAFT", aiFirstUsed: "Oct 15, 2026",
    }} sources={sources} assist={null} critiquePrice={33} remainingCredits={1000} allowanceCredits={1000} />);
    run();
    await screen.findByText("Hedging");
    const data = mocks.critique.mock.calls[0][1] as FormData;
    expect(Object.fromEntries(data)).toEqual({ projectId: "p1", sectionId: "sec1", expectedText: TEXT, quotedCredits: "33" });
    expect(within(screen.getByRole("region", { name: "Your writing" })).queryByText(/Two qualifiers/)).toBeNull();
    expect(screen.getByRole("region", { name: "Written by AI" }).textContent).toContain("AI's separate words.");
    expect(mocks.save).not.toHaveBeenCalled();
  });

  it.each([
    { savedText: " \n ", text: " \n " },
    { text: "Unsaved new words" },
    { saving: true },
  ])("does not spend on an empty, unsaved, or saving section: %j", (props) => {
    render(panel(props));
    const button = screen.getByRole("button", { name: "Run critique · up to 33 credits" }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    fireEvent.click(button);
    expect(mocks.critique).not.toHaveBeenCalled();
  });

  it("shows location, the student's quote, source links and provider with no raw resolved markers", async () => {
    render(panel()); run();
    await screen.findByText("Hedging");
    expect(screen.getByText("Paragraph 1")).toBeTruthy();
    expect(screen.getByText("might perhaps")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Reyes 2021" }).getAttribute("href")).toBe("/research/p1/sources/s1");
    const region = screen.getByRole("region", { name: "Critique your writing" });
    expect(region.textContent).not.toContain("[@s1]");
    expect(region.textContent).toContain("Reviewed by Groq (test-model)");
    expect(region.textContent).toContain("1 assigned source card");
    expect(mocks.refresh).toHaveBeenCalled();
  });

  it("does not imply an empty report verifies the claims, especially with no sources", async () => {
    mocks.critique.mockResolvedValue({ ...report, findings: [], sourceCount: 0 });
    render(panel()); run();
    await screen.findByText("No issues flagged in this pass");
    expect(screen.getByText(/No source cards were available/).textContent).toContain("does not verify factual accuracy");
  });

  it("names and links excluded assigned sources alongside the included-card count", async () => {
    mocks.critique.mockResolvedValue({ ...report, excludedSources: [
      { id: "s2", title: "Unread paper", reason: "No source card yet" },
    ] });
    render(panel()); run();
    await screen.findByText("Not included");
    expect(screen.getByRole("link", { name: "Unread paper" }).getAttribute("href")).toBe("/research/p1/sources/s2");
    expect(screen.getByText(/No source card yet/)).toBeTruthy();
    expect(screen.getByText(/Checked against 1 assigned source card/)).toBeTruthy();
  });

  it("marks feedback outdated after editing, even if the new text is then saved", async () => {
    const view = render(panel()); run();
    await screen.findByText("Hedging");
    view.rerender(panel({ text: "Changed words" }));
    expect(screen.getByText(/Your writing has changed since this critique/)).toBeTruthy();
    view.rerender(panel({ text: "Changed words", savedText: "Changed words" }));
    expect(screen.getByText(/Your writing has changed since this critique/)).toBeTruthy();
    mocks.critique.mockResolvedValue({ ...report, reviewedText: "Changed words" });
    run();
    await act(async () => {});
    expect(screen.queryByText(/Your writing has changed since this critique/)).toBeNull();
  });

  it("allows typing while pending, blocks duplicate runs, and labels a late report outdated", async () => {
    let resolve!: (value: typeof report) => void;
    mocks.critique.mockReturnValue(new Promise((done) => { resolve = done; }));
    const view = render(panel()); run();
    const reviewing = await screen.findByRole("button", { name: "Reviewing…" });
    expect((reviewing as HTMLButtonElement).disabled).toBe(true);
    view.rerender(panel({ text: "Edited during the run" }));
    await act(async () => { resolve(report); });
    expect(screen.getByText(/Your writing has changed since this critique/)).toBeTruthy();
    expect(mocks.critique).toHaveBeenCalledTimes(1);
  });

  it.each([false, true])("shows an actionable error and permits retry (unexpected=%s)", async (unexpected) => {
    if (unexpected) mocks.critique.mockRejectedValueOnce(new Error("network"));
    else mocks.critique.mockResolvedValueOnce({ message: "Daily allowance reached. Try tomorrow." });
    render(panel()); run();
    const error = await screen.findByRole("alert");
    expect(error.textContent).toMatch(unexpected ? /Try again/ : /Try tomorrow/);
    expect(screen.queryByText("No issues flagged in this pass")).toBeNull();
    run();
    await screen.findByText("Hedging");
  });

  it("renders whole-section comments and unresolved citations honestly", async () => {
    mocks.critique.mockResolvedValue({ ...report, findings: [{
      kind: "unresolved-citation", paragraph: null, quote: "[@gone]", note: "Fix this citation [@gone].",
    }] });
    render(panel()); run();
    await screen.findByText("Whole section");
    expect(screen.getAllByText("unresolved").length).toBe(2);
    expect(screen.queryByRole("link")).toBeNull();
  });
});
