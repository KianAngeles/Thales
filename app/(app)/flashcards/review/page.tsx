import Link from "next/link";
import { FlashcardReviewSession } from "@/app/_components/flashcards/flashcard-review-session";
import { PageIntro } from "@/app/_components/app/page-intro";
import { EmptyState } from "@/app/_components/ui/empty-state";
import { listDueFlashcardsForCurrentUser } from "@/app/_lib/flashcards";

export default async function FlashcardReviewPage() {
  const dueCards = await listDueFlashcardsForCurrentUser();

  return (
    <div className="space-y-8">
      <div>
        <Link
          href="/flashcards"
          className="inline-flex h-11 items-center justify-center rounded-full border border-border bg-surface px-5 text-sm font-semibold text-foreground hover:bg-surface-strong"
        >
          Back to flashcards
        </Link>
      </div>

      <PageIntro
        eyebrow="Due for review"
        title="Today's spaced-repetition queue."
        description="Cards from every document, mixed into one queue and ordered by how overdue they are. Rate each one honestly — the schedule only works if the rating does."
      />

      {dueCards.length === 0 ? (
        <EmptyState
          title="Nothing due right now"
          description="Every card you've reviewed is scheduled for later. Check back after generating new flashcards or when today's schedule catches up."
          action={
            <Link
              href="/flashcards"
              className="inline-flex h-11 items-center justify-center rounded-full border border-primary bg-primary px-5 text-sm font-semibold text-white hover:bg-primary-strong"
            >
              Back to flashcards
            </Link>
          }
        />
      ) : (
        <FlashcardReviewSession cards={dueCards} />
      )}
    </div>
  );
}
