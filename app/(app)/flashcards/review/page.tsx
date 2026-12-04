import Link from "next/link";
import { FlashcardReviewSession } from "@/src/features/flashcards/ui/flashcard-review-session";
import { buttonVariants } from "@/src/ui/button";
import {
  getHeldBackFlashcardCountForCurrentUser,
  listDueFlashcardsForCurrentUser,
} from "@/src/features/flashcards/server/flashcards";

export default async function FlashcardReviewPage() {
  const [dueCards, heldBack] = await Promise.all([
    listDueFlashcardsForCurrentUser(),
    getHeldBackFlashcardCountForCurrentUser(),
  ]);

  if (dueCards.length > 0) {
    return <FlashcardReviewSession cards={dueCards} />;
  }

  // Two different empty queues. "Finished" and "finished for today" look
  // identical from here, and telling someone with sixty waiting cards that
  // everything is scheduled for later would be simply untrue.
  return (
    <div className="mx-auto flex max-w-[520px] flex-col items-center gap-3 rounded-card border border-border px-8 py-12 text-center">
      <h1 className="text-title font-semibold text-foreground">
        {heldBack > 0 ? "That's today's limit" : "Nothing due right now"}
      </h1>
      <p className="text-muted">
        {heldBack > 0
          ? `${heldBack} more ${heldBack === 1 ? "card is" : "cards are"} waiting, held back by your daily review target and new-card limit. They will be here tomorrow, or raise the limits in Settings to keep going now.`
          : "Every card you have reviewed is scheduled for later. Check back when today's schedule catches up, or make new flashcards."}
      </p>
      <div className="mt-2 flex gap-2">
        {heldBack > 0 ? (
          <Link href="/settings#study-review" className={buttonVariants()}>
            Open Settings
          </Link>
        ) : null}
        <Link href="/study" className={buttonVariants({ variant: heldBack > 0 ? "secondary" : "primary" })}>
          Back to Study
        </Link>
      </div>
    </div>
  );
}
