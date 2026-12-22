// @vitest-environment jsdom

import { cleanup, render } from "@testing-library/react";
import { isValidElement, type ReactElement, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// "Made 21 of the 30 you asked for": shown once, from what the database holds,
// and never because of what someone typed into the address.

const mocks = vi.hoisted(() => ({
  show: vi.fn(),
  getDocument: vi.fn(),
  listQuizSets: vi.fn(),
}));

vi.mock("@/src/ui/toast-context", () => ({ useToast: () => ({ show: mocks.show }) }));
vi.mock("@/src/lib/db/client", () => ({ prisma: {} }));
vi.mock("next/navigation", () => ({
  notFound: vi.fn(),
  permanentRedirect: vi.fn(),
  redirect: vi.fn(),
  useRouter: vi.fn(),
  usePathname: vi.fn(),
  useSearchParams: vi.fn(),
}));
vi.mock("@/src/server/auth/session", () => ({
  getOptionalOnboardedAppUser: async () => ({ id: "owner", timeZone: "UTC" }),
  requireOnboardedAppUser: async () => ({ id: "owner", timeZone: "UTC" }),
}));
vi.mock("@/src/features/settings/server/read", () => ({ readPreferencesForCurrentUser: async () => ({}) }));
vi.mock("@/src/features/documents/server/collections", () => ({ listCollectionsForCurrentUser: async () => [] }));
vi.mock("@/src/features/documents/server/library", () => ({ getResearchUseCounts: async () => new Map() }));
vi.mock("@/src/features/study-partner/server/sessions", () => ({
  getLatestDocumentChatSessionForCurrentUser: async () => null,
}));
vi.mock("@/src/features/documents/server/documents", async (importActual) => ({
  ...(await importActual<typeof import("@/src/features/documents/server/documents")>()),
  getOwnedDocumentOrThrow: mocks.getDocument,
}));
vi.mock("@/src/features/quizzes/server/quizzes", async (importActual) => ({
  ...(await importActual<typeof import("@/src/features/quizzes/server/quizzes")>()),
  listQuizSetPageForCurrentUser: mocks.listQuizSets,
}));
// The pages are only asked which notice they show, so none of these is drawn.
vi.mock("@/src/features/quizzes/ui/quizzes-workspace", () => ({ QuizzesWorkspace: () => null }));
vi.mock("@/src/features/documents/ui/generate-flashcards-form", () => ({ GenerateFlashcardsForm: () => null }));
vi.mock("@/src/features/documents/ui/generate-quiz-form", () => ({ GenerateQuizForm: () => null }));
vi.mock("@/src/features/documents/ui/generate-summary-form", () => ({ GenerateSummaryForm: () => null }));
vi.mock("@/src/features/documents/ui/summary-editor", () => ({ SummaryEditor: () => null }));
vi.mock("@/src/features/documents/ui/update-document-form", () => ({ UpdateDocumentForm: () => null }));
vi.mock("@/src/features/documents/ui/pdf-selectable-viewer-lazy", () => ({ PdfSelectableViewer: () => null }));
vi.mock("@/src/features/documents/ui/detail/document-detail-header", () => ({ DocumentDetailHeader: () => null }));
vi.mock("@/src/features/study-partner/ui/widget/chat-widget", () => ({ ChatWidget: () => null }));
vi.mock("@/src/features/study-partner/ui/widget/ask-about-selection", () => ({ AskAboutSelection: () => null }));

import DocumentDetailPage from "@/app/(app)/documents/[documentId]/page";
import QuizzesPage from "@/app/(app)/quizzes/page";
import { shortSetLine } from "@/src/features/documents/domain/study-set-size";
import { NoticeToast } from "@/src/ui/app/notice-toast";

const line = (made: number, asked = 30) =>
  `Made ${made} of the ${asked} you asked for. Thales only keeps good, different ones.`;

type Query = { notice?: string; asked?: string };

/** The notice a page hands to its toast. */
function noticeIn(node: ReactNode): string | undefined {
  if (Array.isArray(node)) {
    return node.map(noticeIn).find((message) => message !== undefined);
  }

  if (!isValidElement(node)) return undefined;

  const element = node as ReactElement<{ notice?: { message: string }; children?: ReactNode }>;

  return element.type === NoticeToast
    ? element.props.notice?.message
    : noticeIn(element.props.children);
}

const at = new Date("2026-12-23T00:00:00Z");
const made = { model: "m", provider: "GEMINI", degradedGrounding: false, generationCount: 1 };

const documentNotice = async (query: Query) =>
  noticeIn(await DocumentDetailPage({
    params: Promise.resolve({ documentId: "doc" }),
    searchParams: Promise.resolve(query),
  }));
const quizNotice = async (query: Query) =>
  noticeIn(await QuizzesPage({ searchParams: Promise.resolve({ set: "quiz", ...query }) }));

beforeEach(() => {
  mocks.getDocument.mockResolvedValue({
    id: "doc", title: "Biology", content: "Notes", storagePath: null, extractionStatus: "PENDING",
    extractedText: null, summary: null, collection: null, createdAt: at, updatedAt: at,
    flashcardSet: {
      ...made, id: "deck",
      cards: Array.from({ length: 21 }, (_, index) => ({
        id: `c${index}`, prompt: "p", answer: "a", dueAt: at, intervalDays: 0, lastReviewedAt: null,
      })),
    },
    quizSet: {
      ...made, id: "quiz", attempts: [], _count: { attempts: 0 },
      questions: Array.from({ length: 13 }, (_, index) => ({ id: `q${index}`, editedAt: null })),
    },
  });
  mocks.listQuizSets.mockResolvedValue({
    items: [
      { id: "other", questions: [{}] },
      { id: "quiz", questions: Array.from({ length: 17 }, () => ({})) },
    ],
  });
});

afterEach(cleanup);

describe("the line on the document page", () => {
  it("compares with the cards or the questions, by which notice it follows", async () => {
    expect(await documentNotice({ notice: "flashcards-generated", asked: "30" })).toBe(
      `Flashcards generated and saved to this document. ${line(21)}`,
    );
    expect(await documentNotice({ notice: "flashcards-regenerated", asked: "30" })).toContain(line(21));
    expect(await documentNotice({ notice: "quiz-generated", asked: "30" })).toContain(line(13));
    expect(await documentNotice({ notice: "quiz-regenerated", asked: "20" })).toContain(line(13, 20));
  });

  it.each([undefined, "15", "999", "lots", "", "10", "20"])(
    "is not shown for an asked of %j, with 21 cards",
    async (asked) => {
      expect(await documentNotice({ notice: "flashcards-generated", asked })).toBe(
        "Flashcards generated and saved to this document.",
      );
    },
  );

  it("needs a notice about a set just made", async () => {
    expect(await documentNotice({ asked: "30" })).toBeUndefined();
    expect(await documentNotice({ notice: "made-up", asked: "30" })).toBeUndefined();
    expect(await documentNotice({ notice: "updated", asked: "30" })).toBe("Document changes saved.");
  });
});

describe("the line on the quiz page", () => {
  it("counts the questions of the quiz that is open", async () => {
    expect(await quizNotice({ notice: "collection-quiz-generated", asked: "30" })).toBe(
      `Collection quiz generated from every document in the collection. ${line(17)}`,
    );
    expect(await quizNotice({ notice: "collection-quiz-regenerated", asked: "20" })).toContain(line(17, 20));
  });

  it("is not shown for a forged number or another notice", async () => {
    for (const asked of ["15", "999", "10"]) {
      expect(await quizNotice({ notice: "collection-quiz-generated", asked })).not.toContain("asked for");
    }
    expect(await quizNotice({ notice: "quiz-submitted", asked: "30" })).not.toContain("asked for");
    expect(await quizNotice({ asked: "30" })).toBeUndefined();
  });
});

describe("the toast", () => {
  it("is shown once and takes the notice and the number out of the address", () => {
    window.history.replaceState(null, "", "/documents/doc?view=quiz&notice=quiz-generated&asked=30");
    const notice = { tone: "success" as const, message: "Saved." };
    const { rerender } = render(<NoticeToast notice={notice} />);
    rerender(<NoticeToast notice={{ ...notice }} />);

    expect(mocks.show).toHaveBeenCalledExactlyOnceWith(notice);
    expect(window.location.search).toBe("?view=quiz");
  });
});

describe("shortSetLine", () => {
  it("speaks only when fewer were made than asked for", () => {
    expect(shortSetLine(13, 25)).toBe(line(13, 25));
    expect(shortSetLine(30, 30)).toBeNull();
    expect(shortSetLine(10, undefined)).toBeNull();
    // Nothing there means the set is gone, not that none were made.
    expect(shortSetLine(0, 30)).toBeNull();
  });
});
