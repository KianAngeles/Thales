// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/research/p1",
  useSearchParams: () => new URLSearchParams(),
}));

import { ResearchChatMarkdown } from "@/src/features/research/ui/research-chat-markdown";
import type { FindingLocation } from "@/src/features/research/domain/finding-location";

afterEach(cleanup);

const sources = new Map([["s1", { id: "s1", label: "Okano 2019", title: "Okano paper" }]]);
const location = (over: Partial<FindingLocation> = {}): FindingLocation => ({
  findingId: "f2", label: "p. 344", quote: "the exact quote", pdfPage: 4, section: null, ...over,
});

function renderText(text: string, over: Partial<Parameters<typeof ResearchChatMarkdown>[0]> = {}) {
  return render(
    <ResearchChatMarkdown text={text} answerId="a" sourceIds={["s1"]} sources={sources}
      projectId="p1" chatSessionId="chat1"
      findingLocations={{ s1: { f2: location() } }}
      findingIdsBySource={{ s1: ["f1", "f2"] }} {...over} />,
  );
}

it("renders a stored finding citation as a location chip linking to the finding", () => {
  renderText("A claim [@s1#f2].");
  const link = screen.getByRole("link", { name: /Okano 2019 · p\. 344/ });
  expect(link.textContent).toBe("Okano 2019 · p. 344");
  const href = link.getAttribute("href") ?? "";
  expect(href).toContain("panel=sources");
  expect(href).toContain("source=s1");
  expect(href).toContain("finding=f2");
  expect(href).toContain("chat=chat1");
  expect(link.getAttribute("aria-label")).toContain("the exact quote");
  expect(link.className).toMatch(/min-w-0|max-w-/);
  expect(link.querySelector(".truncate")).not.toBeNull();
});

it("renders a live [S1.2] through the pack's finding order", () => {
  renderText("A claim [S1.2].");
  expect(screen.getByRole("link", { name: /Okano 2019 · p\. 344/ })).toBeTruthy();
});

it("falls back to the paper chip when the finding is gone from the card", () => {
  renderText("A claim [@s1#gone].");
  expect(screen.queryByRole("link")).toBeNull();
  expect(screen.getByText("Okano 2019")).toBeTruthy();
});

it("falls back to the paper chip when the card was re-read and ids changed", () => {
  renderText("A claim [@s1#f2].", { findingLocations: { s1: { n9: location({ findingId: "n9", label: "p. 12" }) } }, findingIdsBySource: { s1: ["n8", "n9"] } });
  expect(screen.queryByRole("link")).toBeNull();
  expect(screen.queryByText(/p\. 12/)).toBeNull();
  expect(screen.getByText("Okano 2019")).toBeTruthy();
});

it("falls back to the paper chip when the finding has no location", () => {
  renderText("A claim [@s1#f2].", { findingLocations: { s1: {} } });
  expect(screen.queryByRole("link")).toBeNull();
  expect(screen.getByText("Okano 2019")).toBeTruthy();
});

it("shows a quote with markup as text", () => {
  const { container } = renderText("A claim [@s1#f2].", {
    findingLocations: { s1: { f2: location({ quote: "<script>alert(1)</script>" }) } },
  });
  expect(container.querySelector("script")).toBeNull();
  act(() => screen.getByRole("link").focus());
  expect(screen.getByRole("tooltip").textContent).toContain("<script>alert(1)</script>");
});

const four = new Map(["s1", "s2", "s3", "s4"].map((id, i) => [id, { id, label: `Author${i + 1} 2019`, title: id }]));

it("counts sources, not findings, toward the three shown per claim", () => {
  renderText("A claim [S2.1][S2.2][S3][S4].", {
    sourceIds: ["s1", "s2", "s3", "s4"], sources: four, findingLocations: {}, findingIdsBySource: { s2: ["f1", "f2"] },
  });
  expect(screen.queryByRole("button", { name: /more/ })).toBeNull();
  expect(screen.getAllByText("Author2 2019")).toHaveLength(2);
  expect(screen.getByText("Author4 2019")).toBeTruthy();
});

it("still hides a fourth source behind the toggle", () => {
  renderText("A claim [S1][S2.1][S3][S4].", {
    sourceIds: ["s1", "s2", "s3", "s4"], sources: four, findingLocations: {}, findingIdsBySource: { s2: ["f1"] },
  });
  expect(screen.getByRole("button", { name: "+1 more" })).toBeTruthy();
  expect(screen.queryByText("Author4 2019")).toBeNull();
});

it("shows the quote when the chip is focused or hovered, and hides it on Escape", () => {
  renderText("A claim [@s1#f2].");
  const link = screen.getByRole("link", { name: /Okano 2019 · p. 344/ });
  expect(screen.queryByRole("tooltip")).toBeNull();
  act(() => link.focus());
  expect(screen.getByRole("tooltip").textContent).toBe("“the exact quote”");
  expect(document.activeElement).toBe(link);
  fireEvent.keyDown(link, { key: "Escape" });
  expect(screen.queryByRole("tooltip")).toBeNull();
  act(() => link.blur());
  fireEvent.mouseEnter(link.parentElement!);
  expect(screen.getByRole("tooltip")).toBeTruthy();
  fireEvent.mouseLeave(link.parentElement!);
  expect(screen.queryByRole("tooltip")).toBeNull();
});

it("keeps the quote inside a 390px viewport", () => {
  const width = window.innerWidth;
  Object.defineProperty(window, "innerWidth", { configurable: true, value: 390 });
  try {
    renderText("A claim [@s1#f2].", { findingLocations: { s1: { f2: location({ quote: "word ".repeat(50).trim() }) } } });
    const link = screen.getByRole("link");
    link.getBoundingClientRect = () => new DOMRect(360, 100, 80, 20);
    act(() => link.focus());
    const tooltip = screen.getByRole("tooltip");
    expect(tooltip.className).toContain("max-w-[calc(100vw-1rem)]");
    // Too wide to start at the chip (x = 360): pulled in to the 8px margin.
    expect(tooltip.style.left).toBe("8px");
  } finally {
    Object.defineProperty(window, "innerWidth", { configurable: true, value: width });
  }
});

it("leaves an author-year before its matching chip as plain text, with no warning badge", () => {
  const labelled = new Map([["s1", { id: "s1", label: "Morgan and De Leon 2021", title: "Short-form video", family: "Morgan", year: 2021 }]]);
  const { container } = renderText("Morgan and De Leon (2021) [S1] report it.", { sources: labelled });
  expect(screen.queryByText("No source")).toBeNull();
  expect(container.textContent).toContain("Morgan and De Leon (2021)");
});

it("keeps the warning badge when the chip's paper has another year", () => {
  const labelled = new Map([["s1", { id: "s1", label: "Morgan 2019", title: "Other", family: "Morgan", year: 2019 }]]);
  const { container } = renderText("Morgan and De Leon (2021) [S1] report it.", { sources: labelled });
  expect(screen.getByText("No source")).toBeTruthy();
  expect(container.textContent).not.toContain("Morgan and De");
});

it("shows a chip for a label that arrives split across two stream chunks", () => {
  const first = "A claim [\u200bS1.";
  const { rerender } = renderText(first);
  expect(screen.queryByRole("link")).toBeNull();
  rerender(
    <ResearchChatMarkdown text={first + "F2]."} answerId="a" sourceIds={["s1"]} sources={sources}
      projectId="p1" chatSessionId="chat1" findingLocations={{ s1: { f2: location() } }}
      findingIdsBySource={{ s1: ["f1", "f2"] }} />,
  );
  expect(screen.getByRole("link", { name: /Okano 2019 · p\. 344/ })).toBeTruthy();
  expect(screen.queryByText("No source")).toBeNull();
});
