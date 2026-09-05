// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";

// The add-source dialog, and the render-phase state write it used to do.
//
// The first version had each form call a parent `onSaved` while rendering,
// which sets a parent's state during a child's render. React warns about it,
// and `useOpenUntilSaved` exists precisely so nobody has to. These tests hold
// the dialog to the outcome — it closes on a save — and the console spy holds
// it to getting there without the warning.

const actions = vi.hoisted(() => ({
  addUploadedSourceAction: vi.fn(),
  addManualSourceAction: vi.fn(),
}));

vi.mock("@/src/features/research/actions/sources", () => actions);

import { AddSourceDialog } from "@/src/features/research/ui/add-source-dialog";

function renderDialog() {
  render(
    <AddSourceDialog
      projectId="p1"
      atCap={false}
      sourceCount={2}
      maxSources={50}
    />,
  );
}

function open() {
  act(() => {
    screen.getByRole("button", { name: /add a source/i }).click();
  });
}

/**
 * Submits the form the given button belongs to.
 *
 * Dispatching the event rather than pressing the button, because neither
 * route a real user takes survives jsdom. A bare `.click()` skips React
 * entirely and leaves the form carrying the `javascript:` href React parks
 * there, which throws; `requestSubmit` runs constraint validation and refuses,
 * because the file input is `required` and there is no file picker to satisfy
 * it. The submit event is what React's form action actually listens for.
 */
async function submit(name: RegExp) {
  const button = screen.getByRole("button", { name }) as HTMLButtonElement;
  const form = button.form;

  if (!form) {
    throw new Error("that button is not inside a form");
  }

  await act(async () => {
    fireEvent.submit(form);
  });
}

beforeEach(() => {
  actions.addUploadedSourceAction.mockReset();
  actions.addManualSourceAction.mockReset();
  actions.addUploadedSourceAction.mockResolvedValue({});
  actions.addManualSourceAction.mockResolvedValue({});
});

afterEach(cleanup);

describe("opening and closing", () => {
  it("stays shut until asked", () => {
    renderDialog();

    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("opens on the upload route", () => {
    renderDialog();
    open();

    expect(screen.getByLabelText(/the pdf/i)).toBeTruthy();
  });

  it("switches to the manual form without closing", () => {
    renderDialog();
    open();

    act(() => {
      screen.getByRole("radio", { name: /enter it by hand/i }).click();
    });

    expect(screen.getByLabelText(/^title$/i)).toBeTruthy();
    expect(screen.queryByLabelText(/the pdf/i)).toBeNull();
  });

  it("shows the search stub greyed out rather than hiding it", () => {
    renderDialog();
    open();

    expect(
      screen
        .getByRole("button", { name: /search — coming soon/i })
        .hasAttribute("disabled"),
    ).toBe(true);
  });
});

describe("closing on a completed save", () => {
  it("closes when the upload reports saved", async () => {
    actions.addUploadedSourceAction.mockResolvedValue({
      saved: true,
      sourceId: "s1",
    });

    renderDialog();
    open();

    await submit(/^add source$/i);

    expect(screen.queryByLabelText(/the pdf/i)).toBeNull();
  });

  it("closes when the manual form reports saved", async () => {
    actions.addManualSourceAction.mockResolvedValue({
      saved: true,
      sourceId: "s1",
    });

    renderDialog();
    open();
    act(() => {
      screen.getByRole("radio", { name: /enter it by hand/i }).click();
    });

    await submit(/^add source$/i);

    expect(screen.queryByLabelText(/^title$/i)).toBeNull();
  });

  it("stays open when the action reports a problem", async () => {
    // A duplicate PDF is information, not a dismissal: the dialog holds so
    // the student can read what happened and pick another file.
    actions.addUploadedSourceAction.mockResolvedValue({
      message: "That PDF is already a source in this project.",
    });

    renderDialog();
    open();

    await submit(/^add source$/i);

    expect(screen.getByLabelText(/the pdf/i)).toBeTruthy();
    expect(screen.getByText(/already a source/i)).toBeTruthy();
  });

  it("never writes state during another component's render", async () => {
    // The finding this file was written for. React logs
    // "Cannot update a component ... while rendering a different component"
    // as an error, so any recurrence fails here rather than in a console
    // nobody is watching.
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});

    actions.addUploadedSourceAction.mockResolvedValue({ saved: true });

    renderDialog();
    open();

    await submit(/^add source$/i);

    const messages = errors.mock.calls.map((call) => String(call[0]));
    expect(messages.filter((entry) => /while rendering a different component/i.test(entry))).toEqual([]);

    errors.mockRestore();
  });
});
