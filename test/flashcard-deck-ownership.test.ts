import { beforeEach, describe, expect, it, vi } from "vitest";

// How a flashcard action proves the caller owns what it is about to write.
//
// `FlashcardSet.userId` is denormalized — it was added in the 2026-08-17
// migration precisely so a study artifact could be reached without going
// through its document. Five of the six flashcard actions use it. One did not,
// and that one is the review submission, which is the action every card passes
// through on every study session.
//
// While every deck had a document the two forms were equivalent, so nothing
// caught it. A hand-written deck has no document, so `flashcardSet: { document:
// { userId } }` matches no row: the card is real, the user owns it, and the
// review silently returns `{ success: false }`, which the UI shows as a failed
// save. The assertions below are on the exact `where` object rather than on the
// outcome, so the nested-document form cannot come back unnoticed.

const mocks = vi.hoisted(() => ({
  flashcardFindFirst: vi.fn(),
  transaction: vi.fn(),
  requireUser: vi.fn(),
  revalidatePath: vi.fn(),
  recordReview: vi.fn(),
}));

vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidatePath }));
vi.mock("@/src/lib/db/client", () => ({
  prisma: {
    flashcard: { findFirst: mocks.flashcardFindFirst },
    $transaction: mocks.transaction,
  },
}));
vi.mock("@/src/server/auth/session", () => ({
  requireOnboardedAppUser: mocks.requireUser,
}));
vi.mock("@/src/server/progress", () => ({
  recordFlashcardReviewActivity: mocks.recordReview,
}));
// The action module is one `"use server"` file, so importing it for the review
// action also pulls in the generation path. These stand in for the modules
// that reach Supabase, the provider chain, and the AI pipeline — none of which
// the review action touches.
vi.mock("@/src/lib/supabase/server", () => ({
  createServerSupabaseClient: vi.fn(),
}));
vi.mock("@/src/features/study-partner/server/chain", () => ({
  isAnyChatProviderConfigured: () => true,
}));
vi.mock("@/src/features/documents/server/grounding", () => ({
  buildDocumentGroundingContext: vi.fn(),
}));
vi.mock("@/src/features/flashcards/server/generation", () => ({
  flashcardGenerationDocumentSelect: {},
  generateAndSaveDocumentFlashcards: vi.fn(),
  getFlashcardSourceBlocker: vi.fn(),
  revalidateFlashcardRoutes: vi.fn(),
}));
vi.mock("@/src/features/usage/server/meter", () => ({ runMetered: vi.fn() }));
vi.mock("@/src/features/usage/domain/estimates", () => ({
  estimateGeneration: () => ({
    credits: 1,
    inputTokens: 0,
    outputTokens: 0,
    complexityScore: 0,
  }),
}));

import { submitFlashcardReviewAction } from "@/src/features/flashcards/actions/flashcards";

beforeEach(() => {
  Object.values(mocks).forEach((mock) => mock.mockReset());
  mocks.requireUser.mockResolvedValue({ id: "user-1", timeZone: "Asia/Manila" });
  mocks.transaction.mockImplementation(async (run: (tx: unknown) => unknown) =>
    run({ flashcard: { update: vi.fn() } }),
  );
});

describe("submitFlashcardReviewAction ownership", () => {
  it("scopes the card to its deck's owner, not to a document's owner", async () => {
    mocks.flashcardFindFirst.mockResolvedValue({
      id: "card-1",
      intervalDays: 0,
      easeFactor: 2.5,
      repetitions: 0,
      lastReviewedAt: null,
    });

    await submitFlashcardReviewAction("card-1", "good");

    expect(mocks.flashcardFindFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: "card-1",
          flashcardSet: { userId: "user-1" },
        },
      }),
    );
  });

  it("reviews a card in a deck that has no document", async () => {
    // The regression in one case: the row exists and belongs to the caller,
    // and its deck's `documentId` is null. Under the old filter the lookup
    // returned nothing and the student's review was dropped on the floor.
    mocks.flashcardFindFirst.mockImplementation(
      async ({ where }: { where: Record<string, unknown> }) => {
        const scope = where.flashcardSet as Record<string, unknown>;

        // Stand in for the database: a deck with no document satisfies a
        // `userId` scope and fails a nested `document` one.
        if (!("userId" in scope)) {
          return null;
        }

        return {
          id: "card-1",
          intervalDays: 0,
          easeFactor: 2.5,
          repetitions: 0,
          lastReviewedAt: null,
        };
      },
    );

    await expect(
      submitFlashcardReviewAction("card-1", "good"),
    ).resolves.toEqual({ success: true });
  });
});
