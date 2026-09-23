import Link from "next/link";
import { FlashcardsWorkspace } from "@/src/features/flashcards/ui/flashcards-workspace";
import { CreateDeckButton } from "@/src/features/flashcards/ui/create-deck-button";
import { NoticeToast } from "@/src/ui/app/notice-toast";
import { PageIntro } from "@/src/ui/app/page-intro";
import { EmptyState } from "@/src/ui/empty-state";
import { buttonVariants } from "@/src/ui/button";
import { CardsIcon } from "@/src/ui/icons";
import { getStudyStreakForCurrentUser } from "@/src/features/dashboard/server/streak";
import {
  getDueFlashcardCountForCurrentUser,
  getFlashcardNotice,
  listFlashcardSetPageForCurrentUser,
} from "@/src/features/flashcards/server/flashcards";
import { CursorPagination } from "@/src/ui/app/cursor-pagination";

export default async function FlashcardsPage(props: {
  searchParams: Promise<{ notice?: string; set?: string; view?: string; cursor?: string }>;
}) {
  const searchParams = await props.searchParams;
  const [flashcardPage, dueCount, streak] = await Promise.all([
    listFlashcardSetPageForCurrentUser(
      searchParams.cursor?.trim() || undefined,
      searchParams.set?.trim() || undefined,
    ),
    getDueFlashcardCountForCurrentUser(),
    getStudyStreakForCurrentUser(),
  ]);
  const flashcardSets = flashcardPage.items;
  const notice = getFlashcardNotice(searchParams.notice);

  // The empty case keeps its own hero: the library view carries one, but with
  // no decks to list there is no library to head.
  if (flashcardSets.length === 0) {
    return (
      <div className="space-y-8">
        <PageIntro
          eyebrow="Flashcards"
          title="A dedicated review surface for saved study cards."
          description="Decks reopen here for active recall, whether you wrote the cards yourself or generated them from a document."
        />

        <NoticeToast notice={notice} />

        <EmptyState
          icon={<CardsIcon className="size-6" />}
          title="No flashcards yet"
          description="Make a deck and write the cards yourself, or generate one from a document you have already uploaded. Either way, every card is scheduled on its own."
          action={
            // Two ways in, so the AI path stops being presented as the only
            // one. `EmptyState` centres a single node, hence the wrapper.
            <div className="flex flex-wrap items-center justify-center gap-2">
              <CreateDeckButton />
              <Link
                href="/documents"
                className={buttonVariants({ variant: "secondary" })}
              >
                Generate from a document
              </Link>
            </div>
          }
        />
      </div>
    );
  }

  return (
    <div className="space-y-8">
      <NoticeToast notice={notice} />

      <FlashcardsWorkspace
        flashcardSets={flashcardSets}
        dueCount={dueCount}
        currentStreak={streak?.currentStreak ?? null}
      />
      <CursorPagination
        path="/flashcards"
        currentCursor={searchParams.cursor}
        nextCursor={flashcardPage.nextCursor}
      />
    </div>
  );
}
