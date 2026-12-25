// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

vi.mock("@/src/features/research/ui/note-composer", () => ({
  NoteComposer: ({ open, quote }: { open: boolean; quote?: string }) => (open ? <p>Composer: {quote}</p> : null),
}));

const { SourceTextReader } = await import("@/src/features/research/ui/source-text-reader");

afterEach(cleanup);

it("shows the full text as markdown, never as HTML, in a keyboard-scrollable region", () => {
  render(<SourceTextReader projectId="p1" sourceId="s1" text={"# Paper\n\n## §1 Methods\n\nWe slept. <img src=x onerror=alert(1)>"} />);
  expect(screen.getByRole("heading", { name: "§1 Methods" })).toBeTruthy();
  const region = screen.getByRole("region", { name: "Full text of this source" });
  expect(region.getAttribute("tabindex")).toBe("0");
  expect(region.querySelector("img")).toBeNull();
});

it("saves a passage selected in the text as a note, and asks for a selection otherwise", () => {
  render(<SourceTextReader projectId="p1" sourceId="s1" text={"Sleep consolidates memory."} />);
  fireEvent.click(screen.getByRole("button", { name: "Save selection as note" }));
  expect(screen.getByText("Select a passage in the text first.")).toBeTruthy();
  const paragraph = screen.getByText("Sleep consolidates memory.");
  const range = document.createRange();
  range.selectNodeContents(paragraph);
  window.getSelection()!.removeAllRanges();
  window.getSelection()!.addRange(range);
  fireEvent.click(screen.getByRole("button", { name: "Save selection as note" }));
  expect(screen.getByText("Composer: Sleep consolidates memory.")).toBeTruthy();
});

const located = [
  "# Paper", "", "## §1 Methods", "", "We recruited 40 students.", "",
  "## §2 Results", "", "Recall fell. Sleep deprivation reduced *recall* by a third in the delayed test. More followed.",
].join("\n");
const quote = "Sleep deprivation reduced recall by a third in the delayed test.";

function stubPositions() {
  // Headings and marks sit at fixed offsets below the top of the scroll region.
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    if (this.tagName === "MARK") return new DOMRect(0, 640, 100, 20);
    if (this.textContent === "§2 Results") return new DOMRect(0, 500, 100, 20);
    return new DOMRect(0, 0, 400, 600);
  });
}

it("marks the quote in the text and scrolls it into view", () => {
  stubPositions();
  const missed = vi.fn();
  render(<SourceTextReader projectId="p1" sourceId="s1" text={located}
    scrollToSection="§2 Results" highlight={quote} onHighlightMissed={missed} />);
  const marks = Array.from(document.querySelectorAll("mark"));
  expect(marks.map((mark) => mark.textContent).join("")).toBe(quote);
  expect(screen.getByRole("region", { name: "Full text of this source" }).scrollTop).toBe(640 - 16);
  expect(missed).not.toHaveBeenCalled();
});

it("scrolls to the section heading and reports a miss when the quote is not in the text", () => {
  stubPositions();
  const missed = vi.fn();
  render(<SourceTextReader projectId="p1" sourceId="s1" text={located}
    scrollToSection="§2 Results" highlight="A sentence the paper never contained at any point." onHighlightMissed={missed} />);
  expect(document.querySelector("mark")).toBeNull();
  expect(screen.getByRole("region", { name: "Full text of this source" }).scrollTop).toBe(500 - 16);
  expect(missed).toHaveBeenCalledOnce();
});

it("removes its marks when the highlight changes, leaving the text as it was", () => {
  const { rerender } = render(<SourceTextReader projectId="p1" sourceId="s1" text={located} highlight={quote} />);
  expect(document.querySelectorAll("mark").length).toBeGreaterThan(0);
  rerender(<SourceTextReader projectId="p1" sourceId="s1" text={located} />);
  expect(document.querySelector("mark")).toBeNull();
  expect(screen.getByText(/Recall fell\. Sleep deprivation reduced/).textContent)
    .toBe("Recall fell. Sleep deprivation reduced recall by a third in the delayed test. More followed.");
});

it("keeps today's label unless given another", () => {
  render(<SourceTextReader projectId="p1" sourceId="s1" text={located} label="Extracted text, PDF pages 4–5" />);
  expect(screen.getByText("Extracted text, PDF pages 4–5")).toBeTruthy();
  expect(screen.queryByText("Full text")).toBeNull();
});
