import Link from "next/link";
import { QuizzesWorkspace } from "@/src/features/quizzes/ui/quizzes-workspace";
import { EmptyState } from "@/src/ui/empty-state";
import { buttonVariants } from "@/src/ui/button";
import { ChecklistIcon } from "@/src/ui/icons";
import { CursorPagination } from "@/src/ui/app/cursor-pagination";
import { readPreferencesForCurrentUser } from "@/src/features/settings/server/read";
import { listQuizSetPageForCurrentUser } from "@/src/features/quizzes/server/quizzes";
import { getWeakSpotCountForCurrentUser } from "@/src/features/quizzes/server/weak-spots";

/** The quiz library as one section of Study; see FlashcardsLibrarySection. */
export async function QuizzesLibrarySection({ cursor }: { cursor?: string }) {
  const [quizPage, weakSpotCount, preferences] = await Promise.all([
    listQuizSetPageForCurrentUser(cursor),
    getWeakSpotCountForCurrentUser(),
    readPreferencesForCurrentUser(),
  ]);
  const quizSets = quizPage.items;

  if (quizSets.length === 0) {
    return (
      <section aria-labelledby="study-quizzes" className="space-y-4">
        <h2 id="study-quizzes" className="text-title font-semibold text-foreground">
          Quizzes
        </h2>
        <EmptyState
          icon={<ChecklistIcon className="size-6" />}
          title="No quizzes yet"
          description="Open a document and generate a quiz, or build one across a whole collection. It will be saved here with every attempt."
          action={
            <Link href="/library" className={buttonVariants()}>
              Go to Library
            </Link>
          }
        />
      </section>
    );
  }

  return (
    <section className="space-y-8">
      <QuizzesWorkspace
        libraryOnly
        quizSets={quizSets}
        weakSpotCount={weakSpotCount}
        quizDefaults={{
          mode: preferences.defaultQuizMode,
          length: preferences.defaultQuizLength,
          shuffle: preferences.shuffleQuestions,
          revealAnswers: preferences.revealAnswers,
        }}
      />
      <CursorPagination
        path="/study"
        param="quizCursor"
        label="Quiz pages"
        currentCursor={cursor}
        nextCursor={quizPage.nextCursor}
      />
    </section>
  );
}
