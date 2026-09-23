// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The way into a hand-written deck.
//
// Mounted from two places — the empty state on /flashcards and the library's
// header — so it owns its own open state rather than taking `open`/`onClose`
// from each of them.

const mocks = vi.hoisted(() => ({ createDeck: vi.fn() }));

vi.mock("@/src/features/flashcards/actions/decks", () => ({
  createFlashcardDeckAction: mocks.createDeck,
}));

import { CreateDeckButton } from "@/src/features/flashcards/ui/create-deck-button";

beforeEach(() => {
  mocks.createDeck.mockReset();
  mocks.createDeck.mockResolvedValue({});
});

afterEach(cleanup);

function openDialog() {
  fireEvent.click(screen.getByRole("button", { name: /new deck/i }));
}

describe("CreateDeckButton", () => {
  it("opens a dialog with a title field", () => {
    render(<CreateDeckButton />);

    expect(screen.queryByRole("dialog")).toBeNull();

    openDialog();

    expect(screen.getByRole("dialog")).toBeTruthy();
    expect(screen.getByLabelText(/deck name/i)).toBeTruthy();
  });

  it("sends the typed name to the action", async () => {
    render(<CreateDeckButton />);
    openDialog();

    const input = screen.getByLabelText(/deck name/i) as HTMLInputElement;
    fireEvent.change(input, { target: { value: "Anatomy — week 3" } });

    const submit = screen.getByRole("button", { name: /create deck/i });

    // `fireEvent.submit` on the form, never `.click()`: React parks a
    // `javascript:` href on an action form, and `requestSubmit` trips jsdom's
    // constraint validation instead of dispatching.
    await act(async () => {
      fireEvent.submit((submit as HTMLButtonElement).form!);
    });

    expect(mocks.createDeck).toHaveBeenCalled();
    const formData = mocks.createDeck.mock.calls[0]?.[1] as FormData;
    expect(formData.get("title")).toBe("Anatomy — week 3");
  });

  it("shows a field error and stays open when the name is rejected", async () => {
    mocks.createDeck.mockResolvedValue({
      fieldErrors: { title: "Give the deck a name." },
    });

    render(<CreateDeckButton />);
    openDialog();

    const submit = screen.getByRole("button", { name: /create deck/i });

    await act(async () => {
      fireEvent.submit((submit as HTMLButtonElement).form!);
    });

    expect(screen.getByText("Give the deck a name.")).toBeTruthy();
    // Still open, so the student can fix it rather than start again.
    expect(screen.getByRole("dialog")).toBeTruthy();
  });
});
