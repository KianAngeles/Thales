// @vitest-environment jsdom

import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";
import { AskAboutSelection } from "@/src/features/study-partner/ui/widget/ask-about-selection";

// The selection bar, rendered.
//
// The suite runs on `environment: "node"` globally, which is right for
// everything else in it — the docblock above turns this one file over to
// jsdom rather than paying for a DOM in 35 files that never touch one.
// testing.md §3 says @testing-library/react is available for the few
// components with real logic; this is the first place that promise is
// actually cashed, and the two-pill bar shipped untested because it was not.
//
// The logic worth pinning: both pills read the same captured selection, both
// dismiss it, and the second one only exists when a caller asked for it.

// jsdom has no layout engine and does not implement
// Range.prototype.getBoundingClientRect at all — it throws rather than
// returning zeros. The component calls it to place a fixed-position pill over
// the selection, which is the one thing a test could not assert anyway, so it
// is stubbed rather than worked around. Everything below still exercises the
// real selection, the real listener and the real handlers.
beforeAll(() => {
  Range.prototype.getBoundingClientRect = () =>
    ({ left: 0, top: 0, width: 0, height: 0, right: 0, bottom: 0, x: 0, y: 0 }) as DOMRect;
});

function selectTextIn(element: HTMLElement) {
  const selection = window.getSelection();
  const range = document.createRange();

  range.selectNodeContents(element);
  selection?.removeAllRanges();
  selection?.addRange(range);

  // jsdom does not fire `selectionchange` off a programmatic selection, so
  // the event the component listens for is dispatched here. The selection
  // itself is real; only the notification is hand-delivered.
  act(() => {
    document.dispatchEvent(new Event("selectionchange"));
  });
}

afterEach(() => {
  cleanup();
  window.getSelection()?.removeAllRanges();
});

describe("the selection bar", () => {
  const onAsk = vi.fn();
  const onSaveAsNote = vi.fn();

  beforeEach(() => {
    onAsk.mockReset();
    onSaveAsNote.mockReset();
  });

  function renderBar(withSecondary: boolean) {
    render(
      <AskAboutSelection
        onAsk={onAsk}
        secondaryAction={
          withSecondary
            ? { label: "Save as note", onSelect: onSaveAsNote }
            : undefined
        }
      >
        <p data-testid="passage">Workload correlated with emotional exhaustion.</p>
      </AskAboutSelection>,
    );

    return screen.getByTestId("passage");
  }

  it("shows nothing until something is selected", () => {
    renderBar(true);

    expect(screen.queryByRole("button", { name: /ask about this/i })).toBeNull();
    expect(screen.queryByRole("button", { name: /save as note/i })).toBeNull();
  });

  it("offers both actions once text is selected", () => {
    selectTextIn(renderBar(true));

    expect(screen.getByRole("button", { name: /ask about this/i })).toBeTruthy();
    expect(screen.getByRole("button", { name: /save as note/i })).toBeTruthy();
  });

  it("offers only the ask action when no second one was given", () => {
    // Every existing caller — the PDF viewer, the chat thread — passes no
    // secondary action, and must be unchanged by its arrival.
    selectTextIn(renderBar(false));

    expect(screen.getByRole("button", { name: /ask about this/i })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /save as note/i })).toBeNull();
  });

  it("hands the selected text to the ask handler", () => {
    selectTextIn(renderBar(true));
    act(() => {
      screen.getByRole("button", { name: /ask about this/i }).click();
    });

    expect(onAsk).toHaveBeenCalledWith(
      "Workload correlated with emotional exhaustion.",
    );
    expect(onSaveAsNote).not.toHaveBeenCalled();
  });

  it("hands the same text to the note handler", () => {
    // The quotation is what a QUOTE note is made of, so the second pill has
    // to receive exactly what the first one would have.
    selectTextIn(renderBar(true));
    act(() => {
      screen.getByRole("button", { name: /save as note/i }).click();
    });

    expect(onSaveAsNote).toHaveBeenCalledWith(
      "Workload correlated with emotional exhaustion.",
    );
    expect(onAsk).not.toHaveBeenCalled();
  });

  it("dismisses the bar after the ask action", () => {
    selectTextIn(renderBar(true));
    act(() => {
      screen.getByRole("button", { name: /ask about this/i }).click();
    });

    expect(screen.queryByRole("button", { name: /ask about this/i })).toBeNull();
  });

  it("dismisses the bar after the note action too", () => {
    // The regression this file exists for. Both pills go through one
    // dismissal path; a second action wired up separately could have fired
    // its handler and left the bar floating over a cleared selection.
    selectTextIn(renderBar(true));
    act(() => {
      screen.getByRole("button", { name: /save as note/i }).click();
    });

    expect(screen.queryByRole("button", { name: /save as note/i })).toBeNull();
    expect(screen.queryByRole("button", { name: /ask about this/i })).toBeNull();
  });

  it("clears the browser selection, not just the bar", () => {
    selectTextIn(renderBar(true));
    act(() => {
      screen.getByRole("button", { name: /save as note/i }).click();
    });

    expect(window.getSelection()?.toString()).toBe("");
  });

  it("renders nothing at all when the student turned the feature off", () => {
    render(
      <AskAboutSelection enabled={false} onAsk={onAsk}>
        <p data-testid="passage">Workload correlated with emotional exhaustion.</p>
      </AskAboutSelection>,
    );

    selectTextIn(screen.getByTestId("passage"));

    expect(screen.queryByRole("button", { name: /ask about this/i })).toBeNull();
  });
});
