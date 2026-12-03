// @vitest-environment jsdom

import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { QuizSetSnapshot } from "@/src/features/quizzes/domain/types";
import type { QuizDefaults } from "@/src/features/settings/domain/defaults";

let query = "";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  useSearchParams: () => new URLSearchParams(query),
  usePathname: () => "/quizzes",
}));
vi.mock("@/src/features/study-partner/ui/widget/ask-widget-context", () => ({ useAskWidget: () => vi.fn() }));
vi.mock("@/src/features/quizzes/actions/attempts", () => ({ submitQuizAttemptAction: vi.fn() }));
vi.mock("@/src/features/quizzes/actions/questions", () => ({
  createQuizQuestionAction: vi.fn(),
  deleteQuizQuestionAction: vi.fn(),
  updateQuizQuestionAction: vi.fn(),
}));
vi.mock("@/src/features/flashcards/actions/remediation", () => ({
  generateRemediationFlashcardsAction: vi.fn(),
}));

const { QuizzesWorkspace } = await import("@/src/features/quizzes/ui/quizzes-workspace");

const quizSet = {
  id: "quiz-1",
  title: "Cell biology quiz",
  model: "gemini-2.5-flash",
  provider: "GEMINI",
  degradedGrounding: false,
  generationCount: 1,
  createdAt: new Date("2026-11-01"),
  updatedAt: new Date("2026-11-01"),
  documentId: "doc-1",
  document: { id: "doc-1", title: "Cell biology", updatedAt: new Date("2026-11-01") },
  collectionId: null,
  collection: null,
  sourceDocumentIds: [],
  questions: [1, 2, 3].map((n) => ({
    id: `q${n}`,
    prompt: `Question number ${n}?`,
    choices: ["Alpha", "Beta", "Gamma", "Delta"],
    correctChoice: 0,
    explanation: "Alpha is right.",
    position: n,
    editedAt: null,
  })),
  attempts: [],
} as unknown as QuizSetSnapshot;

function renderWorkspace(search: string, defaults: QuizDefaults) {
  query = search;
  render(<QuizzesWorkspace quizSets={[quizSet]} quizDefaults={defaults} />);
}

afterEach(() => {
  cleanup();
  localStorage.clear();
});

describe("Retake (?start=1) starts the quiz without the setup screen", () => {
  it("opens setup without it", () => {
    renderWorkspace("set=quiz-1", { mode: "standard", length: "all", shuffle: false, revealAnswers: false });

    expect(screen.getByRole("button", { name: "Start quiz" })).toBeTruthy();
    expect(screen.queryByRole("group", { name: "Quiz layout" })).toBeNull();
  });

  it("starts in All questions for a standard default", () => {
    renderWorkspace("set=quiz-1&start=1", { mode: "standard", length: "all", shuffle: false, revealAnswers: false });

    expect(screen.queryByRole("button", { name: "Start quiz" })).toBeNull();
    const layout = screen.getByRole("group", { name: "Quiz layout" });
    expect(layout.querySelector('[aria-pressed="true"]')?.textContent).toBe("All questions");
    // Every question is on the page at once.
    expect(screen.getByText("Question number 1?")).toBeTruthy();
    expect(screen.getByText("Question number 3?")).toBeTruthy();
  });

  it("starts in One at a time for a flashcard default", () => {
    renderWorkspace("set=quiz-1&start=1", { mode: "flashcard", length: "all", shuffle: false, revealAnswers: true });

    const layout = screen.getByRole("group", { name: "Quiz layout" });
    expect(layout.querySelector('[aria-pressed="true"]')?.textContent).toBe("One at a time");
    expect(screen.getByText("Question number 1?")).toBeTruthy();
    expect(screen.queryByText("Question number 2?")).toBeNull();
  });

  it("uses the saved length, so a shorter default is a practice run", () => {
    renderWorkspace("set=quiz-1&start=1", { mode: "standard", length: "5", shuffle: false, revealAnswers: false });
    // Five is more than the quiz has, so it is the whole quiz and scored.
    expect(screen.queryByText(/practice, not saved/)).toBeNull();
  });

  it("is ignored on a results address", () => {
    renderWorkspace("set=quiz-1&attempt=missing&start=1", { mode: "standard", length: "all", shuffle: false, revealAnswers: false });
    // An unknown attempt falls back to setup, never to a run.
    expect(screen.getByRole("button", { name: "Start quiz" })).toBeTruthy();
  });
});
