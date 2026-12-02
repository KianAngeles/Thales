import { describe, expect, it } from "vitest";
import {
  choosePrimaryAction,
  countChips,
  filterLibrary,
  getOutputSteps,
  getReadiness,
  libraryViewStorageKey,
  matchesChip,
  parseLibraryView,
  READINESS_LABELS,
} from "@/src/features/documents/domain/library";
import { resolveDocumentView } from "@/src/features/documents/domain/document-view";

const outputs = (hasSummary: boolean, flashcardCount: number, quizQuestionCount: number) => ({
  hasSummary,
  flashcardCount,
  quizQuestionCount,
});

describe("the status tag", () => {
  it("says Ready to study only when all three outputs exist", () => {
    expect(getReadiness(outputs(true, 16, 10))).toBe("ready");
    expect(READINESS_LABELS[getReadiness(outputs(true, 16, 10))]).toBe("Ready to study");
  });

  it("says New while nothing exists", () => {
    expect(READINESS_LABELS[getReadiness(outputs(false, 0, 0))]).toBe("New");
  });

  it("says Partly set up for any one or two, not only when the summary is there", () => {
    expect(getReadiness(outputs(true, 0, 0))).toBe("partial");
    expect(getReadiness(outputs(false, 8, 0))).toBe("partial");
    expect(getReadiness(outputs(true, 8, 0))).toBe("partial");
    expect(getReadiness(outputs(false, 0, 10))).toBe("partial");
  });
});

describe("the filter chips", () => {
  const library = [
    { id: "a", title: "API", fileName: "api.pdf", collectionId: null, ...outputs(true, 16, 10) },
    { id: "b", title: "PORAC-SDSS", fileName: "WD403.pdf", collectionId: null, ...outputs(true, 0, 0) },
    { id: "c", title: "OOP Part 2", fileName: "6OOP week 3.pdf", collectionId: "oop", ...outputs(false, 0, 0) },
    { id: "d", title: "OOP Part 1", fileName: null, collectionId: "oop", ...outputs(false, 5, 0) },
  ];

  it("keeps documents without a summary, or without flashcards", () => {
    expect(matchesChip(library[2], "needs-summary")).toBe(true);
    expect(matchesChip(library[0], "needs-summary")).toBe(false);
    expect(matchesChip(library[1], "no-flashcards")).toBe(true);
    expect(matchesChip(library[3], "no-flashcards")).toBe(false);
    expect(matchesChip(library[0], null)).toBe(true);
  });

  it("counts both chips for the label", () => {
    expect(countChips(library)).toEqual({ "needs-summary": 2, "no-flashcards": 2 });
  });

  it("filters by tab, then search, then chip, keeping the server's order", () => {
    const ids = (list: typeof library) => list.map((document) => document.id);

    expect(ids(filterLibrary(library, { collection: "all", query: "", chip: "needs-summary", sort: "recent" }))).toEqual(["c", "d"]);
    expect(ids(filterLibrary(library, { collection: "oop", query: "", chip: "no-flashcards", sort: "recent" }))).toEqual(["c"]);
    expect(ids(filterLibrary(library, { collection: "uncategorized", query: "", chip: null, sort: "recent" }))).toEqual(["a", "b"]);
    // Search reads the file name too.
    expect(ids(filterLibrary(library, { collection: "all", query: "wd403", chip: null, sort: "recent" }))).toEqual(["b"]);
  });

  it("sorts least set up first, then by title", () => {
    const sorted = filterLibrary(library, { collection: "all", query: "", chip: null, sort: "progress" });

    expect(sorted.map((document) => document.id)).toEqual(["c", "d", "b", "a"]);
  });
});

describe("the three outputs in the Library panel", () => {
  const base = { id: "doc 1", flashcardSetId: "deck-1", quizSetId: "quiz-1", bestScorePercent: 72 };

  it("gives the primary button to the first missing output only", () => {
    const steps = getOutputSteps({ ...base, ...outputs(true, 0, 0), flashcardSetId: null, quizSetId: null, bestScorePercent: null });

    expect(steps.map((step) => [step.key, step.done, step.action, step.primary])).toEqual([
      ["summary", true, "View", false],
      ["flashcards", false, "Generate", true],
      ["quiz", false, "Generate", false],
    ]);
    // Generating opens the tab with the cost line, never a run from here.
    expect(steps[1].href).toBe("/documents/doc%201?view=flashcards");
  });

  it("has no primary button when everything exists", () => {
    const steps = getOutputSteps({ ...base, ...outputs(true, 16, 10) });

    expect(steps.some((step) => step.primary)).toBe(false);
    expect(steps[1]).toMatchObject({ status: "16 cards", action: "Study", href: "/flashcards?set=deck-1" });
    expect(steps[2]).toMatchObject({ status: "Best 72%", action: "Retake", href: "/quizzes?set=quiz-1" });
  });

  it("offers Take for a quiz that was never taken", () => {
    const [, , quiz] = getOutputSteps({ ...base, ...outputs(true, 16, 10), bestScorePercent: null });

    expect(quiz).toMatchObject({ status: "10 questions · not taken yet", action: "Take" });
  });
});

describe("the document's primary action", () => {
  const document = {
    ...outputs(true, 16, 10),
    flashcardSetId: "deck-1",
    quizSetId: "quiz-1",
    dueCardCount: 0,
    lastScorePercent: 85 as number | null,
  };

  it("studies the due cards first", () => {
    expect(choosePrimaryAction({ ...document, dueCardCount: 16 })).toEqual({
      kind: "link",
      label: "Study 16 cards",
      href: "/flashcards?set=deck-1",
    });
    expect(choosePrimaryAction({ ...document, dueCardCount: 1 }).label).toBe("Study 1 card");
  });

  it("generates a summary when there is none, by opening its tab", () => {
    expect(
      choosePrimaryAction({ ...document, ...outputs(false, 0, 0), flashcardSetId: null, quizSetId: null }),
    ).toEqual({ kind: "tab", label: "Generate summary", tab: "summary" });
  });

  it("still studies due cards before generating a missing summary", () => {
    expect(choosePrimaryAction({ ...document, hasSummary: false, dueCardCount: 4 }).label).toBe("Study 4 cards");
  });

  it("walks the missing outputs in study order", () => {
    expect(choosePrimaryAction({ ...document, flashcardCount: 0, flashcardSetId: null })).toMatchObject({
      kind: "tab",
      tab: "flashcards",
    });
    expect(choosePrimaryAction({ ...document, quizQuestionCount: 0, quizSetId: null })).toMatchObject({
      kind: "tab",
      tab: "quiz",
    });
  });

  it("takes an untaken quiz, retakes a low score, and otherwise reviews the deck", () => {
    expect(choosePrimaryAction({ ...document, lastScorePercent: null }).label).toBe("Take quiz");
    expect(choosePrimaryAction({ ...document, lastScorePercent: 60 }).label).toBe("Retake quiz");
    expect(choosePrimaryAction(document)).toEqual({
      kind: "link",
      label: "Review 16 cards",
      href: "/flashcards?set=deck-1",
    });
  });
});

describe("the remembered grid or list choice", () => {
  it("reads only list or grid back, falling back to grid", () => {
    expect(parseLibraryView("list")).toBe("list");
    expect(parseLibraryView("grid")).toBe("grid");
    expect(parseLibraryView(null)).toBe("grid");
    expect(parseLibraryView("table")).toBe("grid");
  });

  it("is kept per user", () => {
    expect(libraryViewStorageKey("u1")).not.toBe(libraryViewStorageKey("u2"));
    expect(libraryViewStorageKey(null)).toBe("thales:library-view:guest");
  });
});

describe("document tabs in the URL", () => {
  it("opens the four tabs by name", () => {
    expect(resolveDocumentView("original")).toBe("original");
    expect(resolveDocumentView("quiz")).toBe("quiz");
  });

  it("sends links to the old tabs to where their content now lives", () => {
    expect(resolveDocumentView("overview")).toBe("summary");
    expect(resolveDocumentView("notes")).toBe("original");
    expect(resolveDocumentView("source")).toBe("original");
    expect(resolveDocumentView(undefined)).toBe("summary");
    expect(resolveDocumentView("nonsense")).toBe("summary");
  });
});
