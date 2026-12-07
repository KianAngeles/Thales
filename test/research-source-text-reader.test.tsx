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
