// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { RedirectBoundary } from "next/dist/client/components/redirect-boundary";
import { getRedirectError } from "next/dist/client/components/redirect";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { useEffect } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ saveNotes: vi.fn() }));
vi.mock("@/src/features/documents/actions/documents", () => ({ updateDocumentAction: mocks.saveNotes }));

import { DocumentTabs, DocumentWorkspace } from "@/src/features/documents/ui/detail/document-workspace";
import { UpdateDocumentForm } from "@/src/features/documents/ui/update-document-form";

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

it("leaves the address alone after an action that went to another one, even with a tab opened meanwhile", async () => {
  window.history.replaceState({ __NA: true }, "", "/documents/doc");
  const replace = vi.spyOn(window.history, "replaceState");
  let fail: (reason: unknown) => void = () => {};
  mocks.saveNotes.mockImplementation(() => new Promise((_, reject) => { fail = reject; }));
  const tabs = [{ value: "original" as const, label: "Original" }, { value: "quiz" as const, label: "Quiz" }];
  render(
    <AppRouterContext.Provider value={{} as never}>
      <RedirectBoundary>
        <DocumentWorkspace
          initialView="original"
          tabs={tabs}
          header={<DocumentTabs items={tabs} />}
          aside={null}
          panels={{
            summary: null,
            original: <UpdateDocumentForm document={{ id: "doc", title: "Biology", content: "Notes", storagePath: null, originalFileName: null, collectionId: null }} collections={[]} />,
            flashcards: null,
            quiz: "The quiz",
          }}
        />
      </RedirectBoundary>
    </AppRouterContext.Provider>,
  );
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Save changes" })); });
  fireEvent.click(screen.getByRole("tab", { name: "Quiz" }));
  expect(window.location.search).toBe("?view=quiz");

  // Next goes to the new address itself, and draws the page again from scratch.
  await act(async () => {
    window.history.replaceState({ __NA: true }, "", "/documents/doc?view=original&notice=updated");
    fail(Object.assign(getRedirectError("/documents/doc?view=original&notice=updated", "push" as never), { handled: true }));
  });
  await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 5); }); });

  expect(screen.getByRole("tab", { name: "Original" }).getAttribute("aria-selected")).toBe("true");
  expect(window.location.search).toBe("?view=original&notice=updated");
  expect(replace.mock.calls.filter(([state]) => state === null)).toEqual([]);
  // Nothing counts as running any more.
  fireEvent.click(screen.getByRole("tab", { name: "Quiz" }));
  expect(replace).toHaveBeenLastCalledWith(null, "", expect.objectContaining({ search: "?view=quiz&notice=updated" }));
});

// `act` runs every effect at once. The browser doesn't: after a redirect the
// passive ones can come later than the timer that tells the router.
it("forgets the opened tab in time, with React's own timing", async () => {
  const environment = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
  const before = environment.IS_REACT_ACT_ENVIRONMENT;
  environment.IS_REACT_ACT_ENVIRONMENT = false;
  const until = (check: () => boolean) =>
    vi.waitFor(() => { if (!check()) throw new Error("not yet"); }, { interval: 1 });
  window.history.replaceState({ __NA: true }, "", "/documents/doc");
  const replace = vi.spyOn(window.history, "replaceState");
  let fail: (reason: unknown) => void = () => {};
  mocks.saveNotes.mockImplementation(() => new Promise((_, reject) => { fail = reject; }));
  const tabs = [{ value: "original" as const, label: "Original" }, { value: "quiz" as const, label: "Quiz" }];
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container, { onCaughtError: () => {} });
  const button = (name: string) => [...container.querySelectorAll("button")].find(({ textContent }) => textContent === name)!;

  try {
    root.render(
      <AppRouterContext.Provider value={{} as never}>
        <RedirectBoundary>
          <DocumentWorkspace
            initialView="original"
            tabs={tabs}
            header={<DocumentTabs items={tabs} />}
            aside={null}
            panels={{
              summary: null,
              original: <UpdateDocumentForm document={{ id: "doc", title: "Biology", content: "Notes", storagePath: null, originalFileName: null, collectionId: null }} collections={[]} />,
              flashcards: null,
              quiz: "The quiz",
            }}
          />
        </RedirectBoundary>
      </AppRouterContext.Provider>,
    );
    await until(() => Boolean(button("Save changes")));
    button("Save changes").click();
    await until(() => Boolean(button("Saving changes...")));
    button("Quiz").click();
    expect(window.location.search).toBe("?view=quiz");
    const old = container.querySelector("[role=tablist]")!;

    window.history.replaceState({ __NA: true }, "", "/documents/doc?view=original&notice=updated");
    fail(Object.assign(getRedirectError("/documents/doc?view=original&notice=updated", "push" as never), { handled: true }));
    await until(() => !old.isConnected);
    await new Promise((resolve) => { setTimeout(resolve, 5); });

    expect(window.location.search).toBe("?view=original&notice=updated");
    expect(replace.mock.calls.filter(([state]) => state === null)).toEqual([]);
  } finally {
    root.unmount();
    await new Promise((resolve) => { setTimeout(resolve, 5); });
    container.remove();
    environment.IS_REACT_ACT_ENVIRONMENT = before;
  }
});
