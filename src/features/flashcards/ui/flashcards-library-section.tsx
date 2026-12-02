import Link from "next/link";
import { FlashcardsWorkspace } from "@/src/features/flashcards/ui/flashcards-workspace";
import { CreateDeckButton } from "@/src/features/flashcards/ui/create-deck-button";
import { EmptyState } from "@/src/ui/empty-state";
import { buttonVariants } from "@/src/ui/button";
import { CardsIcon } from "@/src/ui/icons";
import { CursorPagination } from "@/src/ui/app/cursor-pagination";
import { getStudyStreakForCurrentUser } from "@/src/features/dashboard/server/streak";
import {
  getDueFlashcardCountForCurrentUser,
  listFlashcardSetPageForCurrentUser,
} from "@/src/features/flashcards/server/flashcards";

/**
 * The deck library as one section of Study. What used to be the /flashcards
 * index page, minus its notice toast (Study shows one for the whole page) and
 * with its own pagination key so it does not page the quiz list too.
 */
export async function FlashcardsLibrarySection({ cursor }: { cursor?: string }) {
  const [flashcardPage, dueCount, streak] = await Promise.all([
    listFlashcardSetPageForCurrentUser(cursor),
    getDueFlashcardCountForCurrentUser(),
    getStudyStreakForCurrentUser(),
  ]);
  const flashcardSets = flashcardPage.items;

  if (flashcardSets.length === 0) {
    return (
      <section aria-labelledby="study-flashcards" className="space-y-4">
        <h2 id="study-flashcards" className="text-title font-semibold text-foreground">
          Flashcards
        </h2>
        <EmptyState
          icon={<CardsIcon className="size-6" />}
          title="No flashcards yet"
          description="Make a deck and write the cards yourself, or generate one from a document you have already uploaded. Either way, every card is scheduled on its own."
          action={
            <div className="flex flex-wrap items-center justify-center gap-2">
              <CreateDeckButton />
              <Link href="/library" className={buttonVariants({ variant: "secondary" })}>
                Generate from a document
              </Link>
            </div>
          }
        />
      </section>
    );
  }

  return (
    <section className="space-y-8">
      <FlashcardsWorkspace
        libraryOnly
        flashcardSets={flashcardSets}
        dueCount={dueCount}
        currentStreak={streak?.currentStreak ?? null}
      />
      <CursorPagination
        path="/study"
        param="deckCursor"
        label="Deck pages"
        currentCursor={cursor}
        nextCursor={flashcardPage.nextCursor}
      />
    </section>
  );
}
