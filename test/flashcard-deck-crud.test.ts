import { beforeEach, describe, expect, it, vi } from "vitest";

// Creating, renaming and deleting a deck the student owns.
//
// A deck used to have no lifecycle of its own: it was created by a generation
// run and destroyed by deleting its document. A hand-written deck has no
// document to carry either, so all three become actions — and all three are
// owner-scoped writes, which is what most of this file pins.
//
// The ownership assertions are on the exact `where` object rather than on the
// outcome. `updateMany`/`deleteMany` are used in place of `update`/`delete`
// for the reason `renameCollectionAction` uses them: ownership then lives in
// the `where`, so a forged id writes nothing instead of throwing after the
// fact.

const mocks = vi.hoisted(() => ({
  create: vi.fn(),
  updateMany: vi.fn(),
  deleteMany: vi.fn(),
  requireUser: vi.fn(),
  revalidatePath: vi.fn(),
  redirect: vi.fn(),
}));

vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidatePath }));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    mocks.redirect(url);
    // The real `redirect` throws to unwind the action. Tests assert on the
    // call, so returning is enough and keeps the assertions readable.
    return undefined as never;
  },
}));
vi.mock("@/src/lib/db/client", () => ({
  prisma: {
    flashcardSet: {
      create: mocks.create,
      updateMany: mocks.updateMany,
      deleteMany: mocks.deleteMany,
    },
  },
}));
vi.mock("@/src/server/auth/session", () => ({
  requireOnboardedAppUser: mocks.requireUser,
}));

import {
  createFlashcardDeckAction,
  deleteFlashcardDeckAction,
  renameFlashcardDeckAction,
} from "@/src/features/flashcards/actions/decks";
import { MAX_FLASHCARD_DECK_TITLE } from "@/src/features/flashcards/domain/limits";

function formOf(entries: Record<string, string>) {
  const formData = new FormData();

  for (const [key, value] of Object.entries(entries)) {
    formData.set(key, value);
  }

  return formData;
}

beforeEach(() => {
  Object.values(mocks).forEach((mock) => mock.mockReset());
  mocks.requireUser.mockResolvedValue({ id: "user-1" });
  mocks.create.mockResolvedValue({ id: "set-1" });
  mocks.updateMany.mockResolvedValue({ count: 1 });
  mocks.deleteMany.mockResolvedValue({ count: 1 });
});

describe("createFlashcardDeckAction", () => {
  it("creates a deck with no document and no model", async () => {
    await createFlashcardDeckAction({}, formOf({ title: "Anatomy — week 3" }));

    expect(mocks.create).toHaveBeenCalledWith({
      data: {
        userId: "user-1",
        title: "Anatomy — week 3",
        model: null,
        provider: null,
        // Zero, not the schema's default of 1: nothing has been generated into
        // this deck, and the UI reads the count to decide whether to show a
        // "runs" line at all.
        generationCount: 0,
      },
      select: { id: true },
    });
  });

  it("takes the owner from the session, never from the form", async () => {
    await createFlashcardDeckAction(
      {},
      formOf({ title: "Anatomy", userId: "someone-else" }),
    );

    expect(mocks.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ userId: "user-1" }),
      }),
    );
  });

  it("lands the student in the card editor", async () => {
    await createFlashcardDeckAction({}, formOf({ title: "Anatomy" }));

    // An empty deck is useless until it has cards, so the create ends where
    // the student types them rather than back on a library of one empty deck.
    expect(mocks.redirect).toHaveBeenCalledWith(
      "/flashcards?set=set-1&view=edit",
    );
  });

  it("refuses an empty title without touching the database", async () => {
    const state = await createFlashcardDeckAction({}, formOf({ title: "   " }));

    expect(state.fieldErrors?.title).toBeTruthy();
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it("refuses an over-long title", async () => {
    const state = await createFlashcardDeckAction(
      {},
      formOf({ title: "x".repeat(MAX_FLASHCARD_DECK_TITLE + 1) }),
    );

    expect(state.fieldErrors?.title).toBeTruthy();
    expect(mocks.create).not.toHaveBeenCalled();
  });
});

describe("renameFlashcardDeckAction", () => {
  it("scopes the write to the caller", async () => {
    const state = await renameFlashcardDeckAction(
      {},
      formOf({ flashcardSetId: "set-1", title: "Renamed" }),
    );

    expect(mocks.updateMany).toHaveBeenCalledWith({
      where: { id: "set-1", userId: "user-1" },
      data: { title: "Renamed" },
    });
    expect(state.saved).toBe(true);
  });

  it("reports a deck that was not the caller's rather than claiming success", async () => {
    mocks.updateMany.mockResolvedValue({ count: 0 });

    const state = await renameFlashcardDeckAction(
      {},
      formOf({ flashcardSetId: "someone-elses", title: "Renamed" }),
    );

    expect(state.saved).toBeUndefined();
    expect(state.message).toBeTruthy();
  });

  it("refuses an empty title", async () => {
    const state = await renameFlashcardDeckAction(
      {},
      formOf({ flashcardSetId: "set-1", title: "" }),
    );

    expect(state.fieldErrors?.title).toBeTruthy();
    expect(mocks.updateMany).not.toHaveBeenCalled();
  });
});

describe("deleteFlashcardDeckAction", () => {
  it("scopes the delete to the caller and leaves the dead query string", async () => {
    await deleteFlashcardDeckAction(formOf({ flashcardSetId: "set-1" }));

    expect(mocks.deleteMany).toHaveBeenCalledWith({
      where: { id: "set-1", userId: "user-1" },
    });
    // The student is standing on `?set=<id>` for a deck that no longer exists,
    // so they go back to the deck library, which now lives on Study.
    expect(mocks.redirect).toHaveBeenCalledWith("/study");
  });

  it("does nothing when the id is missing", async () => {
    await deleteFlashcardDeckAction(formOf({}));

    expect(mocks.deleteMany).not.toHaveBeenCalled();
  });
});

describe("every deck write refreshes the surfaces that show decks", () => {
  it("revalidates the library and the review queue", async () => {
    await renameFlashcardDeckAction(
      {},
      formOf({ flashcardSetId: "set-1", title: "Renamed" }),
    );

    const paths = mocks.revalidatePath.mock.calls.map(([path]) => path);
    expect(paths).toContain("/flashcards");
    expect(paths).toContain("/study");
    expect(paths).toContain("/flashcards/review");
  });
});
