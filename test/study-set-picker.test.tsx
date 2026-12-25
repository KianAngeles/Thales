// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Choosing 10, 20 or 30 and seeing the price first. The forms and dialogs here
// are the real ones; only the server actions are faked, and what was submitted
// is read from the FormData they received.

type State = { message?: string; quote?: number };

const mocks = vi.hoisted(() => ({
  flashcards: vi.fn(),
  quiz: vi.fn(),
  collectionQuiz: vi.fn(),
  quoteCollection: vi.fn(),
  regenerateAll: vi.fn(),
}));

vi.mock("@/src/features/flashcards/actions/flashcards", () => ({
  generateFlashcardsAction: mocks.flashcards,
}));
vi.mock("@/src/features/quizzes/actions/generate", () => ({
  generateQuizAction: mocks.quiz,
  generateCollectionQuizAction: mocks.collectionQuiz,
  quoteCollectionQuizAction: mocks.quoteCollection,
}));
vi.mock("@/src/features/documents/actions/regenerate", () => ({
  regenerateAllAction: mocks.regenerateAll,
}));

import { RegenerateAllDialog } from "@/src/features/documents/ui/detail/regenerate-all-dialog";
import { GenerateCollectionQuizForm } from "@/src/features/documents/ui/generate-collection-quiz-form";
import { GenerateFlashcardsForm } from "@/src/features/documents/ui/generate-flashcards-form";
import { GenerateQuizForm } from "@/src/features/documents/ui/generate-quiz-form";

const CHANGED = "The price changed. Check it and try again.";
const prices = { 10: 85, 20: 145, 30: 205 };

const button = (name: string | RegExp) => screen.getByRole<HTMLButtonElement>("button", { name });
const option = (name: string) => screen.getByRole<HTMLButtonElement>("radio", { name });
const press = (name: string | RegExp) => fireEvent.click(button(name));
const choose = (name: string) => fireEvent.click(option(name));
const chosen = () => screen.getAllByRole("radio").filter((radio) => radio.getAttribute("aria-checked") === "true").map((radio) => radio.textContent);
const dialog = () => screen.queryByRole("dialog");
/** The dialog's button while it runs; the page's own says the same behind it. */
const runningButton = (name: string) =>
  within(screen.getByRole("dialog")).getByRole<HTMLButtonElement>("button", { name });

/** What each press sent, in order. */
const posted = (action: ReturnType<typeof vi.fn>) =>
  action.mock.calls.map(([, formData]) => Object.fromEntries(formData as FormData));

/** An action that stays running until it is given its answer. */
function running(action: ReturnType<typeof vi.fn>) {
  let finish!: (state: State) => void;
  action.mockImplementationOnce(() => new Promise<State>((resolve) => { finish = resolve; }));

  return (state: State) => act(async () => finish(state));
}

beforeEach(() => {
  for (const mock of Object.values(mocks)) mock.mockReset().mockResolvedValue({});
  mocks.quoteCollection.mockResolvedValue({ prices });
});
afterEach(cleanup);

describe("a new set", () => {
  it("starts at 20, with the price of 20 on the button", () => {
    render(<GenerateQuizForm documentId="doc" prices={prices} existing={null} />);

    expect(screen.getByText("How many questions?")).toBeTruthy();
    expect(within(screen.getByRole("radiogroup", { name: "How many questions?" })).getAllByRole("radio").map((radio) => radio.textContent))
      .toEqual(["10", "20 · Recommended", "30"]);
    expect(chosen()).toEqual(["20 · Recommended"]);
    expect(button("Generate quiz · up to 145 credits").type).toBe("submit");
    expect(dialog()).toBeNull();
  });

  it("submits the number chosen with the price that was on the button", async () => {
    render(<GenerateQuizForm documentId="doc" prices={prices} existing={null} />);
    choose("30");
    press("Generate quiz · up to 205 credits");

    await waitFor(() => expect(posted(mocks.quiz)).toEqual([{ documentId: "doc", count: "30", quotedCredits: "205" }]));
  });

  it("asks how many cards for a deck", async () => {
    render(<GenerateFlashcardsForm documentId="doc" prices={{ 10: 1, 20: 1_450, 30: 2_050 }} existing={null} />);

    expect(screen.getByRole("radiogroup", { name: "How many cards?" })).toBeTruthy();
    expect(button("Generate flashcards · up to 1,450 credits")).toBeTruthy();
    choose("10");
    press("Generate flashcards · up to 1 credit");

    await waitFor(() => expect(posted(mocks.flashcards)).toEqual([{ documentId: "doc", count: "10", quotedCredits: "1" }]));
  });

  it("moves the choice with the arrow keys", () => {
    render(<GenerateQuizForm documentId="doc" prices={prices} existing={null} />);
    option("20 · Recommended").focus();
    fireEvent.keyDown(option("20 · Recommended"), { key: "ArrowRight" });

    expect(chosen()).toEqual(["30"]);
    expect(document.activeElement).toBe(option("30"));
    expect(button("Generate quiz · up to 205 credits")).toBeTruthy();

    fireEvent.keyDown(option("30"), { key: "ArrowRight" });
    expect(chosen()).toEqual(["10"]);
  });

  it("can't be changed or sent twice while it runs", async () => {
    const finish = running(mocks.quiz);
    render(<GenerateQuizForm documentId="doc" prices={prices} existing={null} />);
    press(/^Generate quiz/);

    await waitFor(() => expect(button("Generating quiz...").disabled).toBe(true));
    expect(screen.getAllByRole<HTMLButtonElement>("radio").every((radio) => radio.disabled)).toBe(true);
    await finish({});
    expect(button("Generate quiz · up to 145 credits").disabled).toBe(false);
    expect(option("30").disabled).toBe(false);
  });
});

describe("a price that changed", () => {
  it("shows the new price for that number only, and submits it next time", async () => {
    mocks.quiz.mockResolvedValueOnce({ message: CHANGED, quote: 230 });
    render(<GenerateQuizForm documentId="doc" prices={prices} existing={null} />);
    choose("30");
    press(/^Generate quiz/);

    expect((await screen.findByRole("alert")).textContent).toBe(CHANGED);
    // The form resets once its action has run; the choice has to outlive that.
    expect(chosen()).toEqual(["30"]);
    expect(button("Generate quiz · up to 230 credits")).toBeTruthy();

    choose("10");
    expect(button("Generate quiz · up to 85 credits")).toBeTruthy();
    choose("20 · Recommended");
    expect(button("Generate quiz · up to 145 credits")).toBeTruthy();
    choose("30");
    press("Generate quiz · up to 230 credits");

    await waitFor(() => expect(mocks.quiz).toHaveBeenCalledTimes(2));
    expect(posted(mocks.quiz)).toEqual([
      { documentId: "doc", count: "30", quotedCredits: "205" },
      { documentId: "doc", count: "30", quotedCredits: "230" },
    ]);
  });

  it("changes again on a second refusal, and says so again", async () => {
    mocks.quiz.mockResolvedValueOnce({ message: CHANGED, quote: 160 });
    render(<GenerateQuizForm documentId="doc" prices={prices} existing={null} />);
    press(/^Generate quiz/);
    const first = await screen.findByRole("alert");

    const finish = running(mocks.quiz);
    press("Generate quiz · up to 160 credits");
    // Taken away while it runs, so the same words are announced once more.
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
    await finish({ message: CHANGED, quote: 175 });

    expect(screen.getByRole("alert")).not.toBe(first);
    press("Generate quiz · up to 175 credits");
    await waitFor(() => expect(posted(mocks.quiz).map((form) => form.quotedCredits)).toEqual(["145", "160", "175"]));
  });

  it("gives way to newer prices from the page, but not to the same ones again", async () => {
    mocks.quiz.mockResolvedValueOnce({ message: CHANGED, quote: 160 });
    const { rerender } = render(<GenerateQuizForm documentId="doc" prices={prices} existing={null} />);
    press(/^Generate quiz/);
    await screen.findByRole("alert");

    rerender(<GenerateQuizForm documentId="doc" prices={{ ...prices }} existing={null} />);
    expect(button("Generate quiz · up to 160 credits")).toBeTruthy();
    rerender(<GenerateQuizForm documentId="doc" prices={{ ...prices, 20: 120 }} existing={null} />);
    expect(button("Generate quiz · up to 120 credits")).toBeTruthy();
  });

  it("puts focus back on the button, unless the student has moved on", async () => {
    render(
      <>
        <input aria-label="Notes" />
        <GenerateQuizForm documentId="doc" prices={prices} existing={null} />
      </>,
    );
    for (const movedOn of [false, true]) {
      const finish = running(mocks.quiz);
      button(/^Generate quiz/).focus();
      press(/^Generate quiz/);
      await waitFor(() => expect(button("Generating quiz...").disabled).toBe(true));
      // A browser drops focus from a button that becomes disabled; jsdom doesn't.
      (document.activeElement as HTMLElement).blur();
      if (movedOn) screen.getByLabelText("Notes").focus();
      await finish({ message: CHANGED, quote: 160 });

      expect(document.activeElement).toBe(movedOn ? screen.getByLabelText("Notes") : button(/^Generate quiz/));
    }
  });

  it("keeps the price when something else went wrong", async () => {
    mocks.quiz.mockResolvedValueOnce({ message: "Quiz generation failed. Try again in a moment." });
    render(<GenerateQuizForm documentId="doc" prices={prices} existing={null} />);
    press(/^Generate quiz/);

    expect((await screen.findByRole("alert")).textContent).toBe("Quiz generation failed. Try again in a moment.");
    expect(button("Generate quiz · up to 145 credits")).toBeTruthy();
  });
});

describe("replacing a set", () => {
  const quiz = (questions: number, attempts: number) => {
    cleanup();
    render(<GenerateQuizForm documentId="doc" prices={prices} existing={{ questions, attempts }} />);
    press("Regenerate quiz");
    return within(screen.getByRole("dialog"));
  };

  it("keeps one button on the page, which asks first", async () => {
    render(<GenerateQuizForm documentId="doc" prices={prices} existing={{ questions: 10, attempts: 3 }} />);
    expect(screen.getAllByRole("button")).toEqual([button("Regenerate quiz")]);
    expect(screen.queryByRole("radiogroup")).toBeNull();

    press("Regenerate quiz");
    const asked = within(screen.getByRole("dialog"));
    expect(asked.getByText("This replaces your 10 questions and deletes 3 past scores.")).toBeTruthy();
    expect(chosen()).toEqual(["20 · Recommended"]);
    expect(mocks.quiz).not.toHaveBeenCalled();

    choose("30");
    press("Replace quiz · up to 205 credits");
    await waitFor(() => expect(posted(mocks.quiz)).toEqual([{ documentId: "doc", count: "30", quotedCredits: "205" }]));
  });

  it("announces the warning when the dialog opens, and nothing when there is none", () => {
    const description = () => {
      const ids = screen.getByRole("dialog").getAttribute("aria-describedby");
      return ids && document.getElementById(ids)?.textContent;
    };

    quiz(10, 3);
    expect(description()).toBe("This replaces your 10 questions and deletes 3 past scores.");
    quiz(0, 0);
    expect(description()).toBeNull();
  });

  it("names only what will be lost", () => {
    expect(quiz(10, 0).getByText("This replaces your 10 questions.")).toBeTruthy();
    expect(quiz(1, 1).getByText("This replaces your 1 question and deletes 1 past score.")).toBeTruthy();
    expect(quiz(10, 1_200).getByText("This replaces your 10 questions and deletes 1,200 past scores.")).toBeTruthy();
    // Emptied by hand: there is nothing left to replace, though the scores go.
    expect(quiz(0, 2).getByText("This deletes 2 past scores.")).toBeTruthy();
    expect(quiz(0, 0).queryByText(/^This /)).toBeNull();
  });

  it("warns about the review progress of a deck", async () => {
    const { unmount } = render(<GenerateFlashcardsForm documentId="doc" prices={prices} existing={{ cards: 8 }} />);
    press("Regenerate flashcards");
    expect(screen.getByText("This replaces your 8 cards and their review progress.")).toBeTruthy();
    press("Replace flashcards · up to 145 credits");
    await waitFor(() => expect(posted(mocks.flashcards)).toEqual([{ documentId: "doc", count: "20", quotedCredits: "145" }]));
    unmount();

    render(<GenerateFlashcardsForm documentId="doc" prices={prices} existing={{ cards: 1 }} />);
    press("Regenerate flashcards");
    expect(screen.getByText("This replaces your 1 card and its review progress.")).toBeTruthy();
  });

  it("submits nothing on Cancel or Escape, and gives focus back", () => {
    render(<GenerateQuizForm documentId="doc" prices={prices} existing={{ questions: 10, attempts: 3 }} />);
    for (const leave of [
      () => press("Cancel"),
      () => fireEvent.keyDown(document, { key: "Escape" }),
    ]) {
      button("Regenerate quiz").focus();
      press("Regenerate quiz");
      expect(document.activeElement).toBe(option("20 · Recommended"));
      leave();
      expect(dialog()).toBeNull();
      expect(document.activeElement).toBe(button("Regenerate quiz"));
    }
    expect(mocks.quiz).not.toHaveBeenCalled();
  });

  it("shows a new price in the dialog and returns focus to its button", async () => {
    render(<GenerateQuizForm documentId="doc" prices={prices} existing={{ questions: 10, attempts: 3 }} />);
    press("Regenerate quiz");
    const finish = running(mocks.quiz);
    press(/^Replace quiz/);
    await waitFor(() => expect(runningButton("Generating quiz...").disabled).toBe(true));
    expect(button("Cancel").disabled).toBe(true);
    // Tab has nowhere to go but the dialog itself while its controls are off.
    screen.getByRole("dialog").focus();
    await finish({ message: CHANGED, quote: 160 });

    expect(within(screen.getByRole("dialog")).getByRole("alert").textContent).toBe(CHANGED);
    expect(document.activeElement).toBe(button("Replace quiz · up to 160 credits"));

    // Read once, so it isn't waiting on the page or in the next dialog.
    press("Cancel");
    expect(screen.queryByRole("alert")).toBeNull();
    press("Regenerate quiz");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(button("Replace quiz · up to 160 credits")).toBeTruthy();
  });

  it("keeps the result of a request whose dialog was closed", async () => {
    render(<GenerateQuizForm documentId="doc" prices={prices} existing={{ questions: 10, attempts: 3 }} />);
    press("Regenerate quiz");
    choose("30");
    const finish = running(mocks.quiz);
    press(/^Replace quiz/);
    await waitFor(() => expect(runningButton("Generating quiz...")).toBeTruthy());
    fireEvent.keyDown(document, { key: "Escape" });

    expect(dialog()).toBeNull();
    expect(button("Generating quiz...")).toBeTruthy();
    await finish({ message: CHANGED, quote: 230 });

    expect(screen.getByRole("alert").textContent).toBe(CHANGED);
    press("Regenerate quiz");
    expect(chosen()).toEqual(["30"]);
    expect(button("Replace quiz · up to 230 credits")).toBeTruthy();
    expect(mocks.quiz).toHaveBeenCalledTimes(1);
  });
});

describe("a collection quiz", () => {
  const form = (quiz: { questions: number; attempts: number } | null, documentCount = 3) => (
    <GenerateCollectionQuizForm
      collectionId="col"
      collectionName="Biology"
      documentCount={documentCount}
      minimumDocuments={2}
      maximumDocuments={8}
      quiz={quiz}
    />
  );

  it("asks for the price first, then for the number", async () => {
    let answer!: (result: unknown) => void;
    mocks.quoteCollection.mockImplementationOnce(() => new Promise((resolve) => { answer = resolve; }));
    render(form(null));
    press("Generate collection quiz");

    expect(button("Checking the price…").disabled).toBe(true);
    expect(dialog()).toBeNull();
    await act(async () => answer({ prices }));

    expect(mocks.quoteCollection).toHaveBeenCalledExactlyOnceWith("col");
    expect(mocks.collectionQuiz).not.toHaveBeenCalled();
    const asked = within(screen.getByRole("dialog"));
    expect(asked.getByRole("radiogroup", { name: "How many questions?" })).toBeTruthy();
    expect(asked.queryByText(/This replaces/)).toBeNull();
    choose("10");
    press("Generate collection quiz · up to 85 credits");
    await waitFor(() => expect(posted(mocks.collectionQuiz)).toEqual([{ collectionId: "col", count: "10", quotedCredits: "85" }]));
  });

  it("warns when there is a quiz to replace", async () => {
    render(form({ questions: 10, attempts: 3 }));
    press("Regenerate collection quiz");

    expect(await screen.findByText("This replaces your 10 questions and deletes 3 past scores.")).toBeTruthy();
    expect(button("Generate collection quiz · up to 145 credits")).toBeTruthy();
  });

  it.each([
    ["says why", () => Promise.resolve({ message: "Collection not found." }), "Collection not found."],
    ["fails", () => Promise.reject(new Error("offline")), "The price could not be worked out. Try again in a moment."],
  ])("shows no generate button when the price check %s", async (_, result, message) => {
    mocks.quoteCollection.mockImplementationOnce(result);
    render(form(null));
    press("Generate collection quiz");

    expect((await screen.findByRole("alert")).textContent).toBe(message);
    expect(dialog()).toBeNull();
    expect(screen.getAllByRole("button")).toEqual([button("Generate collection quiz")]);
    expect(button("Generate collection quiz").disabled).toBe(false);
    // Focus comes back an effect later than the message.
    await waitFor(() => expect(document.activeElement).toBe(button("Generate collection quiz")));

    press("Generate collection quiz");
    await screen.findByRole("dialog");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("fetches a fresh price each time, even one that went back down", async () => {
    render(form(null));
    press("Generate collection quiz");
    mocks.collectionQuiz.mockResolvedValueOnce({ message: CHANGED, quote: 160 });
    await screen.findByRole("dialog");
    press("Generate collection quiz · up to 145 credits");
    await screen.findByRole("button", { name: "Generate collection quiz · up to 160 credits" });
    press("Cancel");
    // The button was disabled during the check, so the dialog had no opener to
    // give focus back to.
    await waitFor(() => expect(document.activeElement).toBe(button("Generate collection quiz")));

    press("Generate collection quiz");
    await screen.findByRole("dialog");
    expect(mocks.quoteCollection).toHaveBeenCalledTimes(2);
    expect(button("Generate collection quiz · up to 145 credits")).toBeTruthy();
  });

  it("reopens a running request instead of checking the price again", async () => {
    render(form(null));
    press("Generate collection quiz");
    await screen.findByRole("dialog");
    const finish = running(mocks.collectionQuiz);
    press(/up to 145/);
    await waitFor(() => expect(runningButton("Generating collection quiz...")).toBeTruthy());
    fireEvent.keyDown(document, { key: "Escape" });
    press("Generating collection quiz...");

    expect(screen.getByRole("dialog")).toBeTruthy();
    expect(mocks.quoteCollection).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(document, { key: "Escape" });
    await finish({ message: "Quiz generation failed. Try again in a moment." });
    expect(screen.getByRole("alert").textContent).toContain("Quiz generation failed.");
  });

  it("leaves focus alone when the collection is opened", () => {
    render(form(null));

    expect(document.activeElement).toBe(document.body);
  });

  it("is off with too few documents, as before", () => {
    render(form(null, 1));

    expect(button("Generate collection quiz").disabled).toBe(true);
    expect(screen.getByText("Needs at least 2 documents to quiz across.")).toBeTruthy();
  });
});

describe("regenerate everything", () => {
  const element = (open = true, onClose = () => {}) => (
    <RegenerateAllDialog
      open={open}
      onClose={onClose}
      documentId="doc"
      targets={["the summary", "8 flashcards"]}
      summaryEdited={false}
      price={1_290}
    />
  );

  it("shows the total and submits it, then the new one after a refusal", async () => {
    mocks.regenerateAll
      .mockResolvedValueOnce({ message: CHANGED, quote: 1_400 })
      .mockResolvedValueOnce({ message: CHANGED, quote: 1_500 });
    render(element());
    press("Regenerate everything · up to 1,290 credits");
    expect((await screen.findByRole("alert")).textContent).toBe(CHANGED);
    press("Regenerate everything · up to 1,400 credits");
    await screen.findByRole("button", { name: "Regenerate everything · up to 1,500 credits" });

    expect(posted(mocks.regenerateAll)).toEqual([
      { documentId: "doc", quotedCredits: "1290" },
      { documentId: "doc", quotedCredits: "1400" },
    ]);
  });

  it("keeps the result of a request whose dialog was closed", async () => {
    const finish = running(mocks.regenerateAll);
    const { rerender } = render(element());
    press(/^Regenerate everything/);
    await waitFor(() => expect(button("Regenerating...").disabled).toBe(true));
    rerender(element(false));
    await finish({ message: "Regeneration failed." });

    expect(screen.getByRole("alert").textContent).toBe("Regeneration failed.");
  });
});
