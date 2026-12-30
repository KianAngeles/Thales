// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Cards from missed questions show their price first. The real quiz page,
// results screen, action, provider client and meter run here on one saved quiz;
// what is faked is the network and the database.

const mocks = vi.hoisted(() => ({
  query: "",
  listSets: vi.fn(),
  findAttempt: vi.fn(),
  transaction: vi.fn(),
  reserve: vi.fn(),
  settle: vi.fn(),
  release: vi.fn(),
}));

class Redirected extends Error {}

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({
  notFound: vi.fn(),
  permanentRedirect: vi.fn(),
  redirect: (url: string) => { throw new Redirected(url); },
  useRouter: () => ({}),
  usePathname: () => "/quizzes",
  useSearchParams: () => new URLSearchParams(mocks.query),
}));
vi.mock("@/src/lib/config/env", () => ({ env: { geminiApiKey: "fixture" }, isProduction: false }));
vi.mock("@/src/lib/config/public-env", () => ({ publicEnv: {} }));
vi.mock("@/src/lib/db/client", () => ({
  prisma: {
    quizSet: { findMany: mocks.listSets },
    quizAttempt: { findFirst: mocks.findAttempt },
    $transaction: mocks.transaction,
  },
}));
vi.mock("@/src/server/auth/session", () => ({
  getOptionalOnboardedAppUser: async () => ({ id: "owner", timeZone: "UTC" }),
  requireOnboardedAppUser: async () => ({ id: "owner", timeZone: "UTC" }),
}));
vi.mock("@/src/features/settings/server/read", () => ({
  readPreferences: async () => ({ preferredProvider: "GEMINI" }),
  readPreferencesForCurrentUser: async () => ({
    defaultQuizMode: "standard", defaultQuizLength: "all", shuffleQuestions: false, revealAnswers: false,
  }),
}));
vi.mock("@/src/features/usage/server/gemini-day", async () => (await import("./support/open-gemini")).openGeminiDay);
vi.mock("@/src/features/usage/server/period", () => ({
  sweepExpiredReservations: vi.fn(),
  openPeriod: async () => ({ id: "period", geminiRequests: 0, geminiRequestAllowance: 18 }),
  reserveCreditsWithEntry: mocks.reserve,
  settleReservation: mocks.settle,
  releaseReservation: mocks.release,
  readUsageSnapshot: async () => ({ remainingCredits: 900, allowanceCredits: 1_000 }),
}));
vi.mock("@/src/features/study-partner/ui/widget/ask-widget-context", () => ({ useAskWidget: () => vi.fn() }));
vi.mock("@/src/ui/app/notice-toast", () => ({ NoticeToast: () => null }));

import QuizzesPage from "@/app/(app)/quizzes/page";
import { generateRemediationFlashcardsAction } from "@/src/features/flashcards/actions/remediation";
import type { UsageSnapshot } from "@/src/features/usage/domain/types";
import { UsageProvider } from "@/src/features/usage/ui/usage-context";

const CHANGED = "The price changed. Check it and try again.";
const at = new Date("2026-12-24T00:00:00Z");
const words = (count: number) => Array.from({ length: count }, (_, index) => `word${index}`).join(" ");

const questions = Array.from({ length: 10 }, (_, index) => ({
  id: `q${index}`, prompt: `Question number ${index}?`, choices: ["Alpha", "Beta", "Gamma", "Delta"],
  correctChoice: 0, explanation: words(60), position: index, editedAt: null,
}));

type Answer = number | { choice: number; confidence: string };
const attempt = (id: string, answers: Record<string, Answer>) =>
  ({ id, correctAnswers: 0, totalQuestions: 10, createdAt: at, answers });
const answered = (overrides: Record<string, Answer | undefined>) =>
  Object.fromEntries(
    questions.map(({ id }) => [id, id in overrides ? overrides[id] : 0]).filter(([, value]) => value !== undefined),
  ) as Record<string, Answer>;

const attempts = [
  // Three wrong, one guessed right, and one added since that it never asked.
  attempt("four", answered({ q0: 1, q1: 2, q2: 3, q3: { choice: 0, confidence: "guessed" }, q9: undefined })),
  attempt("ten", answered(Object.fromEntries(questions.map(({ id }) => [id, 1])))),
  attempt("perfect", answered({})),
  attempt("unasked", answered({ q9: undefined })),
];

const documentQuiz = {
  id: "quiz", title: "Biology quiz", model: "m", provider: "GEMINI", degradedGrounding: false, generationCount: 1,
  createdAt: at, updatedAt: at, documentId: "doc" as string | null,
  document: { id: "doc", title: "Biology", updatedAt: at } as object | null,
  collectionId: null as string | null, collection: null as object | null, sourceDocumentIds: [] as string[],
  questions, attempts, _count: { attempts: attempts.length },
};
const collectionQuiz: typeof documentQuiz = {
  ...documentQuiz, documentId: null, document: null, collectionId: "col", collection: { id: "col", name: "Finals" },
};
let stored: typeof documentQuiz;

/** What the server sends for an address, inside the shell's credit reading. */
async function load(query: string, remainingCredits = 1_000) {
  mocks.query = `set=quiz&${query}`;
  const page = await QuizzesPage({
    searchParams: Promise.resolve(Object.fromEntries(new URLSearchParams(mocks.query))),
  });

  return <UsageProvider initialUsage={{ remainingCredits } as UsageSnapshot}>{page}</UsageProvider>;
}

const show = async (query: string, remainingCredits?: number) => render(await load(query, remainingCredits));

const button = () => screen.getByRole<HTMLButtonElement>("button", { name: /^Make flashcards/ });
const noButton = () => expect(screen.queryByRole("button", { name: /Make flashcards/ })).toBeNull();
const shownPrice = () => Number(/up to ([\d,]+) credits?$/.exec(button().textContent ?? "")![1]!.replace(",", ""));

const fetchMock = vi.fn();
let inputTokens: number;
const prompt = () => String(fetchMock.mock.calls[0]![1].body);

async function press(attemptId: string, quotedCredits?: string) {
  const form = new FormData();
  form.set("attemptId", attemptId);
  if (quotedCredits !== undefined) form.set("quotedCredits", quotedCredits);

  try {
    return { state: await generateRemediationFlashcardsAction({}, form), url: null };
  } catch (error) {
    if (error instanceof Redirected) return { state: null, url: error.message };
    throw error;
  }
}

/** The server's own price, from its answer to a shown price of 0. */
const serverPrice = async (attemptId: string) => (await press(attemptId, "0")).state!.quote!;

function expectNothingRan() {
  expect(fetchMock).not.toHaveBeenCalled();
  expect(mocks.reserve).not.toHaveBeenCalled();
  expect(mocks.transaction).not.toHaveBeenCalled();
}

beforeEach(() => {
  vi.resetAllMocks();
  for (const level of ["info", "warn", "error"] as const) {
    vi.spyOn(console, level).mockImplementation(() => {});
  }
  stored = documentQuiz;
  inputTokens = 1_000;
  fetchMock.mockImplementation(async (_url: string, init: RequestInit) => {
    const { maxItems } = JSON.parse(String(init.body)).generationConfig.responseJsonSchema.properties.cards;
    const cards = Array.from({ length: maxItems }, (_, index) => ({ prompt: `P${index}`, answer: `A${index}` }));

    return Response.json({
      candidates: [{ content: { parts: [{ text: JSON.stringify({ cards }) }] } }],
      usageMetadata: { promptTokenCount: inputTokens, candidatesTokenCount: 200 },
    });
  });
  vi.stubGlobal("fetch", fetchMock);
  mocks.listSets.mockImplementation(async () => [stored]);
  mocks.findAttempt.mockImplementation(async ({ where }) => {
    const found = stored.attempts.find(({ id }) => id === where.id);
    return found ? { ...found, quizSetId: stored.id, quizSet: stored } : null;
  });
  mocks.reserve.mockResolvedValue({ id: "entry" });
  mocks.settle.mockResolvedValue(true);
  mocks.release.mockResolvedValue(true);
  mocks.transaction.mockImplementation(async (work: (tx: unknown) => unknown) =>
    work({
      flashcardSet: { findUnique: async () => null, create: vi.fn(), update: vi.fn() },
      progressEvent: { create: vi.fn() },
    }));
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("the button on the results page", () => {
  it.each([
    ["right after an attempt", "attempt=four&notice=quiz-submitted"],
    ["after a reload", "attempt=four"],
  ])("names the questions and the server's price %s", async (_, query) => {
    await show(query);
    const price = await serverPrice("four");

    expect(price).toBeGreaterThan(0);
    expect(button().textContent).toBe(`Make flashcards from 4 · up to ${price} credits`);
    expect(Object.fromEntries(new FormData(button().form!))).toEqual({
      attemptId: "four", quotedCredits: String(price),
    });
  });

  it("has each attempt's own price when another is opened without a reload", async () => {
    const page = await load("attempt=four");
    const { rerender } = render(page);
    const four = shownPrice();
    // What "All attempts" does: the address changes and the server isn't asked.
    mocks.query = "set=quiz&attempt=ten";
    rerender(<div key="moved">{page}</div>);

    expect(button().textContent).toBe(`Make flashcards from 10 · up to ${await serverPrice("ten")} credits`);
    expect(shownPrice()).toBeGreaterThan(four);
  });

  it("is made from the same questions as the run", async () => {
    await show("attempt=four");
    const price = shownPrice();

    expect((await press("four", String(price))).url).toContain("notice=remediation-flashcards-added");
    expect(mocks.reserve).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ estimatedCredits: price }));
    for (const index of [0, 1, 2, 3]) expect(prompt()).toContain(`Question number ${index}?`);
    for (const index of [4, 5, 6, 7, 8, 9]) expect(prompt()).not.toContain(`Question number ${index}?`);
  });

  it.each(["perfect", "unasked"])("isn't there with nothing to make cards from (%s)", async (id) => {
    await show(`attempt=${id}`);

    expect(screen.getByRole("button", { name: "Retake quiz" })).toBeTruthy();
    noButton();
  });

  it("isn't there for a collection's quiz", async () => {
    stored = collectionQuiz;
    await show("attempt=four");

    expect(screen.getByRole("button", { name: "Practice what I missed" })).toBeTruthy();
    noButton();
  });

  it("isn't there after a practice run", async () => {
    await show("attempt=four");
    fireEvent.click(screen.getByRole("button", { name: "Practice what I missed" }));

    // The four, and the one never asked, all answered wrong again.
    for (let index = 0; index < 5; index += 1) {
      fireEvent.click(screen.getByRole("radio", { name: /Delta/ }));
      fireEvent.click(screen.getByRole("button", { name: "Check answer" }));
      fireEvent.click(screen.getByRole("button", { name: index === 4 ? "See results" : "Next question" }));
    }

    expect(screen.getByText("Practice run · not saved to your history")).toBeTruthy();
    noButton();
  });

  it("can't be pressed for more credits than are left, and says why", async () => {
    const price = await serverPrice("four");
    await show("attempt=four", price - 1);

    expect(button().disabled).toBe(true);
    const reason = document.getElementById(button().getAttribute("aria-describedby")!);
    expect(reason!.textContent).toBe(`This needs up to ${price} credits and you have ${price - 1} left today.`);
  });

  it("shows the new price when it went up", async () => {
    await show("attempt=four");
    // The questions were corrected in another tab since.
    stored = { ...stored, questions: questions.map((question) => ({ ...question, explanation: words(900) })) };
    await act(async () => { fireEvent.click(button()); });

    expect((await screen.findByRole("alert")).textContent).toBe(CHANGED);
    expect(shownPrice()).toBe(await serverPrice("four"));
    expectNothingRan();
  });
});

describe("pressing it", () => {
  it.each([undefined, "", "-5", "1e9x"])("runs nothing for a shown price of %j", async (quote) => {
    expect((await press("four", quote)).state).toEqual({ message: CHANGED, quote: await serverPrice("four") });
    expectNothingRan();
  });

  it("runs nothing below the price, and runs at it or above", async () => {
    const price = await serverPrice("four");

    expect((await press("four", String(price - 1))).state).toEqual({ message: CHANGED, quote: price });
    expectNothingRan();
    expect((await press("four", String(price))).url).not.toBeNull();
    expect((await press("four", "999999")).url).not.toBeNull();
    expect(mocks.reserve.mock.calls.map(([input]) => input.estimatedCredits)).toEqual([price, price]);
  });

  it("never charges more than the price", async () => {
    const price = await serverPrice("four");
    inputTokens = 900_000;
    await press("four", String(price));

    expect(mocks.settle).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ actualCredits: price, chargedCredits: price, inputTokens: 900_000 }),
    );
  });

  it("costs 0 when the cards can't be saved", async () => {
    mocks.transaction.mockRejectedValue(new Error("database down"));

    expect((await press("four", "999")).state!.message).toBe("Flashcard generation failed. Try again in a moment.");
    expect(mocks.settle).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ actualCredits: 0, chargedCredits: 0, inputTokens: 1_000, geminiCalls: 1 }),
    );
  });

  it("costs 0 when the answer can't be used", async () => {
    fetchMock.mockImplementation(async () => Response.json({
      candidates: [{ content: { parts: [{ text: "not cards" }] } }],
      usageMetadata: { promptTokenCount: 1_000, candidatesTokenCount: 200 },
    }));

    expect((await press("four", "999")).state!.message).toBeTruthy();
    expect(mocks.transaction).not.toHaveBeenCalled();
    expect(mocks.settle).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ actualCredits: 0, chargedCredits: 0 }),
    );
  });
});
