// @vitest-environment jsdom

import { useState } from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  QuizQuestionCard,
  type QuizQuestionCardQuestion,
} from "@/src/features/quizzes/ui/quiz-question-card";
import { FlashcardQuizRunner } from "@/src/features/quizzes/ui/flashcard-quiz-runner";
import { WeakSpotDrill } from "@/src/features/quizzes/ui/weak-spot-drill";

vi.mock(
  "@/src/features/study-partner/ui/widget/ask-widget-context",
  () => ({ useAskWidget: () => vi.fn() }),
);

const question: QuizQuestionCardQuestion = {
  id: "question-1",
  prompt: "Which option follows the rule?",
  choices: ["Alpha", "Beta", "Gamma"],
  correctChoice: 1,
  explanation: "Beta follows the rule.",
};

function StatefulCard({
  choiceOrder,
  showChoiceKeys = false,
}: {
  choiceOrder?: number[];
  showChoiceKeys?: boolean;
}) {
  const [selectedChoice, setSelectedChoice] = useState<number | null>(null);

  return (
    <QuizQuestionCard
      question={question}
      selectedChoice={selectedChoice}
      checked={false}
      showCorrectAnswer
      onSelect={setSelectedChoice}
      choiceOrder={choiceOrder}
      showChoiceKeys={showChoiceKeys}
    />
  );
}

afterEach(() => {
  cleanup();
  localStorage.clear();
});

describe("quiz radio keyboard navigation", () => {
  it("moves focus and selection through the displayed shuffled order", () => {
    render(<StatefulCard choiceOrder={[2, 0, 1]} />);
    const radios = screen.getAllByRole("radio");

    radios[0].focus();
    expect(fireEvent.keyDown(radios[0], { key: "ArrowRight" })).toBe(false);
    expect(document.activeElement).toBe(radios[1]);
    expect(radios[1].getAttribute("aria-checked")).toBe("true");
    expect(radios[1].textContent).toContain("Alpha");

    expect(fireEvent.keyDown(radios[1], { key: "End" })).toBe(false);
    expect(document.activeElement).toBe(radios[2]);
    expect(radios[2].getAttribute("aria-checked")).toBe("true");

    expect(fireEvent.keyDown(radios[2], { key: "ArrowDown" })).toBe(false);
    expect(document.activeElement).toBe(radios[0]);
    expect(radios[0].getAttribute("aria-checked")).toBe("true");
  });

  it("keeps optional digit shortcuts inside the group and ignores modifiers", () => {
    render(
      <>
        <button type="button">Outside control</button>
        <StatefulCard showChoiceKeys />
      </>,
    );
    const outside = screen.getByRole("button", { name: "Outside control" });
    const radios = screen.getAllByRole("radio");

    outside.focus();
    expect(fireEvent.keyDown(outside, { key: "ArrowDown" })).toBe(true);
    expect(fireEvent.keyDown(outside, { key: "2" })).toBe(true);
    expect(radios.every((radio) => radio.getAttribute("aria-checked") === "false")).toBe(
      true,
    );

    radios[0].focus();
    expect(
      fireEvent.keyDown(radios[0], { key: "2", ctrlKey: true }),
    ).toBe(true);
    expect(radios[1].getAttribute("aria-checked")).toBe("false");

    expect(fireEvent.keyDown(radios[0], { key: "2" })).toBe(false);
    expect(document.activeElement).toBe(radios[1]);
    expect(radios[1].getAttribute("aria-checked")).toBe("true");
  });

  it("gives the weak-spot consumer the same arrow behavior", () => {
    render(
      <WeakSpotDrill
        sourceLabel="Biology quiz"
        questions={[
          {
            ...question,
            timesMissed: 2,
            timesAsked: 3,
            state: "repeat",
          },
        ]}
        retakeHref="/quizzes/example"
        onExit={vi.fn()}
      />,
    );
    const radios = screen.getAllByRole("radio");

    radios[0].focus();
    fireEvent.keyDown(radios[0], { key: "ArrowDown" });

    expect(document.activeElement).toBe(radios[1]);
    expect(radios[1].getAttribute("aria-checked")).toBe("true");
    expect(
      (screen.getByRole("button", { name: "Check answer" }) as HTMLButtonElement)
        .disabled,
    ).toBe(false);
  });

  it("does not intercept arrows on controls outside the flashcard group", () => {
    render(
      <>
        <button type="button">Page control</button>
        <FlashcardQuizRunner
          quizSetId="quiz-1"
          questions={[{ ...question, position: 0 }]}
          showCorrectAnswer
          shuffle={false}
          formAction={vi.fn()}
          pending={false}
          onExit={vi.fn()}
        />
      </>,
    );
    const outside = screen.getByRole("button", { name: "Page control" });

    outside.focus();
    const event = new KeyboardEvent("keydown", {
      key: "ArrowDown",
      bubbles: true,
      cancelable: true,
    });
    outside.dispatchEvent(event);

    expect(event.defaultPrevented).toBe(false);
    expect(
      screen
        .getAllByRole("radio")
        .every((radio) => radio.getAttribute("aria-checked") === "false"),
    ).toBe(true);
  });
});
