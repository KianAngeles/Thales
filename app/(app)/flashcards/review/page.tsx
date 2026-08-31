import Link from "next/link";
import { FlashcardReviewSession } from "@/src/features/flashcards/ui/flashcard-review-session";
import { PageIntro } from "@/src/ui/app/page-intro";
import { ScreenHeader } from "@/src/ui/app/screen-header";
import { EmptyState } from "@/src/ui/empty-state";
import { buttonVariants } from "@/src/ui/button";
import { CheckIcon, ClockIcon } from "@/src/ui/icons";
import {
  getHeldBackFlashcardCountForCurrentUser,
  listDueFlashcardsForCurrentUser,
} from "@/src/features/flashcards/server/flashcards";

export default async function FlashcardReviewPage() {
  const [dueCards, heldBack] = await Promise.all([
    listDueFlashcardsForCurrentUser(),
    getHeldBackFlashcardCountForCurrentUser(),
  ]);

  return (
    <div className="space-y-8">
      <ScreenHeader
        backLabel="All decks"
        backHref="/flashcards"
        meta={
          dueCards.length > 0
            ? [`${dueCards.length} in this queue`, "Mixed across documents"]
            : undefined
        }
      />

      <PageIntro
        eyebrow="Due for review"
        title="Today's spaced-repetition queue."
        description="Cards from every document, mixed into one queue. What the schedule has asked for comes first, ordered by how overdue it is, and cards you have never seen fill whatever room is left under your daily limits. Rate each one honestly — the schedule only works if the rating does."
      />

      {dueCards.length === 0 ? (
        // Two different empty queues. "Finished" and "finished for today" look
        // identical from here, and telling someone with sixty waiting cards
        // that everything is scheduled for later would be simply untrue.
        heldBack > 0 ? (
          <EmptyState
            icon={<ClockIcon className="size-6" />}
            title="That's today's limit"
            description={`${heldBack} more ${heldBack === 1 ? "card is" : "cards are"} waiting, held back by your daily review target and new-card limit. They will be here tomorrow — or raise the limits in settings to keep going now.`}
            action={
              <Link href="/settings" className={buttonVariants()}>
                Open settings
              </Link>
            }
          />
        ) : (
          <EmptyState
            icon={<CheckIcon className="size-6" />}
            title="Nothing due right now"
            description="Every card you've reviewed is scheduled for later. Check back after generating new flashcards or when today's schedule catches up."
            action={
              <Link href="/flashcards" className={buttonVariants()}>
                Back to flashcards
              </Link>
            }
          />
        )
      ) : (
        <FlashcardReviewSession cards={dueCards} />
      )}
    </div>
  );
}
