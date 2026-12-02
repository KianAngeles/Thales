import Link from "next/link";
import { NoticeToast } from "@/src/ui/app/notice-toast";
import { CursorPagination } from "@/src/ui/app/cursor-pagination";
import { buttonVariants } from "@/src/ui/button";
import { TrendChart } from "@/src/features/dashboard/ui/trend-chart";
import { CreateDeckButton } from "@/src/features/flashcards/ui/create-deck-button";
import { StudyLists, type StudyDeckRow, type StudyQuizRow } from "@/src/features/flashcards/ui/study-lists";
import { summarizeDeck, summarizeDecks } from "@/src/features/flashcards/domain/maturity";
import { DUE_CHART_DAYS, REVIEW_CHART_DAYS } from "@/src/features/flashcards/domain/study-charts";
import { getQuizSetSource } from "@/src/features/quizzes/domain/source";
import { getFlashcardNotice, listFlashcardSetPageForCurrentUser } from "@/src/features/flashcards/server/flashcards";
import { getStudyOverviewForCurrentUser } from "@/src/features/flashcards/server/study-overview";
import { getQuizNotice, listQuizSetPageForCurrentUser } from "@/src/features/quizzes/server/quizzes";
import { getWeakSpotCountForCurrentUser } from "@/src/features/quizzes/server/weak-spots";

function plural(count: number, one: string, many = `${one}s`) {
  return `${count} ${count === 1 ? one : many}`;
}

export default async function StudyPage(props: {
  searchParams: Promise<{ notice?: string; deckCursor?: string; quizCursor?: string }>;
}) {
  const searchParams = await props.searchParams;
  const deckCursor = searchParams.deckCursor?.trim() || undefined;
  const quizCursor = searchParams.quizCursor?.trim() || undefined;
  const [overview, weakSpotCount, deckPage, quizPage] = await Promise.all([
    getStudyOverviewForCurrentUser(),
    getWeakSpotCountForCurrentUser(),
    listFlashcardSetPageForCurrentUser(deckCursor),
    listQuizSetPageForCurrentUser(quizCursor),
  ]);
  // A notice comes from whichever side redirected here; the two sets of keys
  // do not overlap, so asking both is enough to find it.
  const notice = getFlashcardNotice(searchParams.notice) ?? getQuizNotice(searchParams.notice);
  const now = new Date();

  const decks: StudyDeckRow[] = deckPage.items.map((deck) => {
    const summary = summarizeDeck(deck.cards, now);

    return { id: deck.id, title: deck.title, total: summary.total, mastered: summary.mastered, due: summary.due };
  });
  const totals = summarizeDecks(deckPage.items, now);

  const quizzes: StudyQuizRow[] = quizPage.items.map((quiz) => {
    const source = getQuizSetSource(quiz);
    const scored = quiz.attempts.filter((attempt) => attempt.totalQuestions > 0);
    const best = scored.length
      ? Math.max(...scored.map((attempt) => Math.round((attempt.correctAnswers / attempt.totalQuestions) * 100)))
      : null;

    return {
      id: quiz.id,
      title: source?.label ?? quiz.title,
      meta:
        source?.kind === "collection"
          ? `Collection quiz · ${plural(quiz.sourceDocumentIds.length, "document")}`
          : `${plural(quiz.questions.length, "question")}`,
      bestScore: best,
      taken: quiz.attempts.length > 0,
    };
  });

  const { reviews, forecast } = overview;

  return (
    <div className="mx-auto flex w-full max-w-[1200px] flex-col gap-5">
      <NoticeToast notice={notice} />
      <header className="flex flex-wrap items-center justify-between gap-3 sm:h-8">
        <h1 className="text-title font-semibold tracking-[-0.01em] text-foreground">Study</h1>
        <div className="flex gap-2">
          {/* A quiz is written from a document or a whole collection, both of
              which start in the Library. */}
          <Link href="/library" className={buttonVariants({ variant: "secondary", size: "sm" })}>
            New quiz
          </Link>
          <CreateDeckButton variant="secondary" size="sm" />
        </div>
      </header>

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
        <section
          aria-labelledby="study-today"
          className="flex flex-col gap-4 rounded-panel border border-border p-[18px] sm:flex-row sm:items-center sm:justify-between"
        >
          <div className="flex min-w-0 flex-col gap-0.5">
            <h2 id="study-today" className="text-meta font-medium text-faint">
              Today&apos;s review
            </h2>
            <p className="text-figure font-medium tracking-[-0.01em] text-foreground">
              {overview.queueCount > 0 ? plural(overview.queueCount, "flashcard") : "Nothing due"}
            </p>
            <p className="text-faint">
              {overview.queueCount > 0
                ? `${overview.totalDue} due across ${plural(overview.queueDeckCount, "deck")}`
                : overview.deckCount > 0
                  ? "Every card is scheduled for later"
                  : "Make a deck to start reviewing"}
            </p>
          </div>
          {overview.queueCount > 0 ? (
            <Link href="/flashcards/review" className={buttonVariants({ className: "shrink-0 self-start sm:self-auto" })}>
              Start review
            </Link>
          ) : null}
        </section>

        <section
          aria-labelledby="study-missed"
          className="flex flex-col gap-4 rounded-panel border border-border p-[18px] sm:flex-row sm:items-center sm:justify-between"
        >
          <div className="flex min-w-0 flex-col gap-0.5">
            <h2 id="study-missed" className="text-meta font-medium text-faint">
              Questions you keep missing
            </h2>
            <p className="font-mono text-figure font-medium text-foreground">{weakSpotCount}</p>
            <p className="text-faint">
              {weakSpotCount > 0 ? "Missed on your latest try at each quiz" : "Nothing missed on your latest tries"}
            </p>
          </div>
          {weakSpotCount > 0 ? (
            <Link
              href="/quizzes/weak-spots"
              className={buttonVariants({ variant: "secondary", className: "shrink-0 self-start sm:self-auto" })}
            >
              Practice
            </Link>
          ) : null}
        </section>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <TrendChart
          title="Cards reviewed per day"
          headline={String(reviews.total)}
          caption={`in the last ${REVIEW_CHART_DAYS} days`}
          points={reviews.points}
          scale="count"
          description={`Line chart of flashcards reviewed per day over ${reviews.points.length} days, ${reviews.total} in total.`}
          columns={["Day", "Cards"]}
          emptyText="Review on two different days to see a trend here."
          tableMaxHeight={150}
        />
        <TrendChart
          kind="bar"
          title="Cards coming due"
          headline={String(forecast.total)}
          caption={`in the next ${DUE_CHART_DAYS} days`}
          points={forecast.points}
          scale="count"
          empty={forecast.total === 0}
          description={`Bar chart of flashcards coming due each day for the next ${DUE_CHART_DAYS} days, ${forecast.points[0]?.value ?? 0} today.`}
          columns={["Day", "Due"]}
          emptyText={overview.deckCount > 0 ? "Nothing comes due in the next week." : "Make a deck to see what comes due."}
        />
      </div>

      <StudyLists
        decks={decks}
        quizzes={quizzes}
        deckCount={overview.deckCount}
        quizCount={overview.quizCount}
        masteredLabel={`${totals.mastered} of ${plural(totals.total, "card")} mastered`}
        deckFooter={
          <CursorPagination path="/study" param="deckCursor" label="Deck pages" currentCursor={deckCursor} nextCursor={deckPage.nextCursor} />
        }
        quizFooter={
          <CursorPagination path="/study" param="quizCursor" label="Quiz pages" currentCursor={quizCursor} nextCursor={quizPage.nextCursor} />
        }
      />
    </div>
  );
}
