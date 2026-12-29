// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useEffect } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { DocumentTabs, DocumentWorkspace } from "@/src/features/documents/ui/detail/document-workspace";

// Next only learns of a new address from a replaceState call without its own
// mark in the state. A call with it is ignored, and the next router.refresh()
// writes the old address back.

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  window.history.replaceState(null, "", "/");
});

it("tells the router about the open tab, and keeps what was opened as it was", () => {
  window.history.replaceState({ __NA: true, __PRIVATE_NEXTJS_INTERNALS_TREE: {} }, "", "/documents/doc?notice=updated");
  const replace = vi.spyOn(window.history, "replaceState");
  const removed = vi.fn();
  function Viewer() {
    useEffect(() => removed, []);
    return <p>The PDF</p>;
  }
  const tabs = [
    { value: "summary" as const, label: "Summary" }, { value: "original" as const, label: "Original" },
    { value: "flashcards" as const, label: "Flashcards" }, { value: "quiz" as const, label: "Quiz" },
  ];
  const page = (initialView: "original" | "quiz") => (
    <DocumentWorkspace
      initialView={initialView}
      tabs={tabs}
      header={<DocumentTabs items={tabs} />}
      aside={null}
      panels={{ summary: "The summary", original: <Viewer />, flashcards: "The cards", quiz: "The quiz" }}
    />
  );
  const { rerender } = render(page("original"));
  const viewer = screen.getByText("The PDF");

  fireEvent.click(screen.getByRole("tab", { name: "Quiz" }));
  expect(replace).toHaveBeenLastCalledWith(null, "", expect.objectContaining({ search: "?notice=updated&view=quiz" }));

  // What a refresh does: the same page again, for the address with the new tab.
  rerender(page("quiz"));
  expect(screen.getByRole("tab", { name: "Quiz" }).getAttribute("aria-selected")).toBe("true");
  expect(screen.getByText("The PDF")).toBe(viewer);
  expect(removed).not.toHaveBeenCalled();

  fireEvent.click(screen.getByRole("tab", { name: "Summary" }));
  expect(replace).toHaveBeenLastCalledWith(null, "", expect.objectContaining({ search: "?notice=updated" }));
});
