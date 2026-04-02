import Link from "next/link";
import { notFound } from "next/navigation";
import { QuizTakingSurface } from "@/app/_components/quizzes/quiz-taking-surface";
import { PageIntro } from "@/app/_components/app/page-intro";
import { EmptyState } from "@/app/_components/ui/empty-state";
import { Card, CardDescription, CardTitle } from "@/app/_components/ui/card";
import {
  getOwnedQuizSetOrThrow,
  getQuizNotice,
  listQuizSetsForCurrentUser,
} from "@/app/_lib/quizzes";

const dateFormatter = new Intl.DateTimeFormat("en-US", {
  dateStyle: "medium",
});

function getScorePercentage(correctAnswers: number, totalQuestions: number) {
  if (totalQuestions === 0) {
    return 0;
  }

  return Math.round((correctAnswers / totalQuestions) * 100);
}

export default async function QuizzesPage(props: {
  searchParams: Promise<{ notice?: string; set?: string; attempt?: string }>;
}) {
  const searchParams = await props.searchParams;
  const quizSets = await listQuizSetsForCurrentUser();
  const notice = getQuizNotice(searchParams.notice);
  const requestedSetId = searchParams.set?.trim();
  const activeSetSummary = requestedSetId
    ? quizSets.find((set) => set.id === requestedSetId)
    : quizSets[0];

  if (requestedSetId && !activeSetSummary) {
    notFound();
  }

  const activeSet = activeSetSummary
    ? await getOwnedQuizSetOrThrow(activeSetSummary.id)
    : null;

  return (
    <div className="space-y-8">
      <PageIntro
        eyebrow="Quizzes"
        title="A dedicated review surface for scored self-tests."
        description="Quizzes now persist per document, save scored attempts, and reopen here for focused multiple-choice review."
      />

      {notice ? (
        <div
          className={[
            "rounded-[24px] border px-5 py-4 text-sm",
            notice.tone === "success"
              ? "border-success/15 bg-success/10 text-success"
              : "border-warning/15 bg-warning/10 text-warning",
          ].join(" ")}
        >
          {notice.message}
        </div>
      ) : null}

      {quizSets.length === 0 ? (
        <EmptyState
          title="No quizzes yet"
          description="Generate a quiz from a document to start a saved self-test workflow."
          action={
            <Link
              href="/documents"
              className="inline-flex h-11 items-center justify-center rounded-full border border-primary bg-primary px-5 text-sm font-semibold text-white hover:bg-primary-strong"
            >
              Go to documents
            </Link>
          }
        />
      ) : (
        <section className="grid gap-6 xl:grid-cols-[0.82fr_1.18fr]">
          <Card className="h-fit">
            <p className="text-xs font-semibold uppercase tracking-[0.18em] text-muted">
              Saved sets
            </p>
            <CardTitle className="mt-3 text-2xl">Review by document</CardTitle>
            <CardDescription className="mt-3 text-base">
              Each quiz remains attached to the source document that generated it.
            </CardDescription>

            <div className="mt-6 grid gap-3">
              {quizSets.map((set) => {
                const active = activeSet?.id === set.id;
                const latestAttempt = set.attempts[0];

                return (
                  <Link
                    key={set.id}
                    href={`/quizzes?set=${set.id}`}
                    className={[
                      "rounded-[24px] border px-5 py-5",
                      active
                        ? "border-primary/25 bg-primary/10"
                        : "border-border bg-background/70 hover:border-primary/20 hover:bg-surface-strong/70",
                    ].join(" ")}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <p className="text-lg font-semibold text-foreground">
                          {set.document.title}
                        </p>
                        <p className="mt-2 text-sm leading-7 text-muted">
                          {set.questions.length} questions saved in this quiz.
                        </p>
                      </div>
                      <span className="rounded-full border border-border bg-surface px-3 py-1 text-xs font-semibold uppercase tracking-[0.16em] text-muted">
                        {set.generationCount} runs
                      </span>
                    </div>

                    {latestAttempt ? (
                      <div className="mt-4 rounded-[20px] border border-success/15 bg-success/10 px-4 py-3 text-sm text-success">
                        Latest score:{" "}
                        {getScorePercentage(
                          latestAttempt.correctAnswers,
                          latestAttempt.totalQuestions,
                        )}
                        % ({latestAttempt.correctAnswers}/
                        {latestAttempt.totalQuestions})
                      </div>
                    ) : null}

                    <div className="mt-4 flex flex-wrap gap-x-4 gap-y-2 text-xs uppercase tracking-[0.14em] text-muted">
                      <span>Updated {dateFormatter.format(set.updatedAt)}</span>
                      <span>Model {set.model}</span>
                    </div>
                  </Link>
                );
              })}
            </div>
          </Card>

          {activeSet ? (
            <Card>
              <p className="text-xs font-semibold uppercase tracking-[0.18em] text-muted">
                Quiz surface
              </p>
              <CardTitle className="mt-3 text-2xl">{activeSet.title}</CardTitle>
              <CardDescription className="mt-3 text-base">
                Self-test flow for{" "}
                <Link
                  href={`/documents/${activeSet.documentId}`}
                  className="font-semibold text-primary"
                >
                  {activeSet.document.title}
                </Link>
                .
              </CardDescription>

              <div className="mt-6">
                <QuizTakingSurface
                  quizSet={activeSet}
                  activeAttemptId={searchParams.attempt}
                />
              </div>
            </Card>
          ) : null}
        </section>
      )}
    </div>
  );
}
