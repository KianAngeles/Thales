// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  usePathname: () => "/library",
  useRouter: () => ({ refresh: vi.fn(), replace: vi.fn(), push: vi.fn() }),
}));
vi.mock("@/src/features/auth/ui/sign-in-prompt", () => ({
  useSignInPrompt: () => ({ requireAuth: (continuation: () => void) => continuation() }),
}));
vi.mock("@/src/features/documents/actions/collections", () => ({
  createCollectionAction: vi.fn(),
  deleteCollectionAction: vi.fn(),
  renameCollectionAction: vi.fn(),
}));
vi.mock("@/src/features/documents/actions/documents", () => ({
  deleteDocumentAction: vi.fn(),
  deleteDocumentsAction: vi.fn(),
  moveDocumentsToCollectionAction: vi.fn(),
  renameDocumentAction: vi.fn(),
}));
vi.mock("@/src/features/documents/ui/generate-collection-quiz-form", () => ({
  GenerateCollectionQuizForm: () => null,
}));

import {
  DocumentsLibrary,
  type DocumentLibraryEntry,
} from "@/src/features/documents/ui/documents-library";

function entry(overrides: Partial<DocumentLibraryEntry> & Pick<DocumentLibraryEntry, "id" | "title">): DocumentLibraryEntry {
  return {
    fileName: null,
    isPdf: true,
    hasSummary: false,
    flashcardCount: 0,
    quizQuestionCount: 0,
    flashcardSetId: null,
    quizSetId: null,
    needsGeminiToRead: false,
    collectionId: null,
    collectionName: null,
    masteredCount: 0,
    bestScorePercent: null,
    attemptCount: 0,
    lastStudied: null,
    updated: "Nov 30",
    chats: [],
    ...overrides,
  };
}

const documents = [
  entry({
    id: "api",
    title: "API",
    hasSummary: true,
    flashcardCount: 16,
    quizQuestionCount: 10,
    flashcardSetId: "deck-1",
    quizSetId: "quiz-1",
    bestScorePercent: 72,
    attemptCount: 3,
    lastStudied: "Nov 28",
  }),
  entry({ id: "porac", title: "PORAC-SDSS", hasSummary: true }),
  entry({ id: "oop", title: "OOP Part 2" }),
];

beforeEach(() => {
  window.localStorage.clear();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("the Library", () => {
  it("tags each document by how far it is set up", () => {
    render(<DocumentsLibrary documents={documents} collections={[]} userId="u1" />);

    const list = screen.getByRole("list", { name: "Documents" });
    expect(within(list).getByText("Ready to study")).toBeTruthy();
    expect(within(list).getByText("Partly set up")).toBeTruthy();
    expect(within(list).getByText("New")).toBeTruthy();
  });

  it("filters the list with the chips, and a second press clears the chip", () => {
    render(<DocumentsLibrary documents={documents} collections={[]} userId="u1" />);

    const summaryChip = screen.getByRole("button", { name: "1 waiting on a summary" });
    const cardsChip = screen.getByRole("button", { name: "2 without flashcards" });

    fireEvent.click(summaryChip);
    expect(summaryChip.getAttribute("aria-pressed")).toBe("true");
    expect(within(screen.getByRole("list", { name: "Documents" })).getAllByRole("listitem")).toHaveLength(1);
    expect(within(screen.getByRole("list", { name: "Documents" })).getByRole("button", { name: /OOP Part 2/ })).toBeTruthy();

    fireEvent.click(cardsChip);
    expect(within(screen.getByRole("list", { name: "Documents" })).getAllByRole("listitem")).toHaveLength(2);

    fireEvent.click(cardsChip);
    expect(within(screen.getByRole("list", { name: "Documents" })).getAllByRole("listitem")).toHaveLength(3);
  });

  it("remembers grid or list per user, and survives storage that throws", () => {
    const { unmount } = render(<DocumentsLibrary documents={documents} collections={[]} userId="u1" />);

    fireEvent.click(screen.getByRole("button", { name: "List view" }));
    expect(window.localStorage.getItem("thales:library-view:u1")).toBe("list");
    expect(screen.getByRole("button", { name: "List view" }).getAttribute("aria-pressed")).toBe("true");
    unmount();

    render(<DocumentsLibrary documents={documents} collections={[]} userId="u2" />);
    expect(screen.getByRole("button", { name: "Grid view" }).getAttribute("aria-pressed")).toBe("true");
    cleanup();

    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    render(<DocumentsLibrary documents={documents} collections={[]} userId="u1" />);
    expect(screen.getByRole("button", { name: "Grid view" }).getAttribute("aria-pressed")).toBe("true");
    vi.restoreAllMocks();
  });

  it("shows the picked document in the panel, with the first missing output as the primary action", () => {
    render(<DocumentsLibrary documents={documents} collections={[]} userId="u1" />);

    fireEvent.click(within(screen.getByRole("list", { name: "Documents" })).getByRole("button", { name: /PORAC-SDSS/ }));
    const panel = screen.getByRole("complementary", { name: "Selected document" });

    expect(within(panel).getByRole("heading", { name: "PORAC-SDSS" })).toBeTruthy();
    expect(within(panel).getByRole("link", { name: "Open" }).getAttribute("href")).toBe("/documents/porac");
    const generateCards = within(panel).getByRole("link", { name: "Generate flashcards" });
    const generateQuiz = within(panel).getByRole("link", { name: "Generate quiz" });
    expect(generateCards.className).toContain("bg-primary");
    expect(generateQuiz.className).not.toContain("bg-primary");
  });

  it("leaves Used in chats out when no chat used the document", () => {
    render(<DocumentsLibrary documents={documents} collections={[]} userId="u1" />);

    expect(screen.queryByText("Used in chats")).toBeNull();
  });
});
