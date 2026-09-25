import type { SVGProps } from "react";
import { DocumentSourceType } from "@prisma/client";
import Link from "next/link";
import { PageIntro } from "@/src/ui/app/page-intro";
import { StudyStreakCard } from "@/src/features/dashboard/ui/study-streak-card";
import { Badge } from "@/src/ui/badge";
import { Card, CardDescription, CardTitle } from "@/src/ui/card";
import { EmptyState } from "@/src/ui/empty-state";
import { getDashboardSnapshotForCurrentUser } from "@/src/features/dashboard/server/snapshot";
import { getDocumentPreviewText } from "@/src/features/documents/server/documents";
import { getQuizSetSource } from "@/src/features/quizzes/domain/source";
import { getPhase } from "@/src/features/research/domain/phases";
import { getOptionalOnboardedAppUser } from "@/src/server/auth/session";

const dateFormatter = new Intl.DateTimeFormat("en-US", {
  dateStyle: "medium",
});

const primaryLinkClass =
  "inline-flex h-12 items-center justify-center rounded-full border border-primary bg-primary px-6 text-sm font-semibold text-white transition hover:-translate-y-0.5 hover:bg-primary-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

const secondaryLinkClass =
  "inline-flex h-12 items-center justify-center rounded-full border border-border bg-surface px-6 text-sm font-semibold text-foreground transition hover:-translate-y-0.5 hover:bg-surface-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

function ClockIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" {...props}>
      <circle cx="12" cy="12" r="8.5" stroke="currentColor" strokeWidth="1.6" />
      <path
        d="M12 7.5V12l3 2"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function TargetIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" {...props}>
      <circle cx="12" cy="12" r="8.5" stroke="currentColor" strokeWidth="1.6" />
      <circle cx="12" cy="12" r="4.5" stroke="currentColor" strokeWidth="1.6" />
      <circle cx="12" cy="12" r="1.2" fill="currentColor" />
    </svg>
  );
}

function getSourceLabel(sourceType: DocumentSourceType) {
  return sourceType === DocumentSourceType.PDF ? "PDF source" : "Manual notes";
}

function getScorePercentage(correctAnswers: number, totalQuestions: number) {
  if (totalQuestions === 0) {
    return 0;
  }

  return Math.round((correctAnswers / totalQuestions) * 100);
}

function getDocumentNextStep(document: {
  id: string;
  summary: { id: string } | null;
  flashcardSet: { id: string } | null;
  quizSet: { id: string } | null;
}) {
  if (!document.summary) {
    return {
      href: `/documents/${document.id}`,
      label: "Generate summary",
      description: "Create the first summary",
    };
  }

  if (!document.flashcardSet) {
    return {
      href: `/documents/${document.id}`,
      label: "Generate flashcards",
      description: "Build the recall deck",
    };
  }

  if (!document.quizSet) {
    return {
      href: `/documents/${document.id}`,
      label: "Generate quiz",
      description: "Finish the study loop",
    };
  }

  return {
    href: `/documents/${document.id}`,
    label: "Open document",
    description: "Everything is saved",
  };
}

export default async function DashboardPage() {
  // getOptionalOnboardedAppUser rather than the shell viewer: this decides
  // copy, and must never redirect on its own.
  const [snapshot, appUser] = await Promise.all([
    getDashboardSnapshotForCurrentUser(),
    getOptionalOnboardedAppUser(),
  ]);
  const signedIn = Boolean(appUser);
  const {
    counts,
    streak,
    weekStartsOn,
    weeklyGoalDays,
    recentDocuments,
    recentSummaries,
    recentFlashcardSets,
    recentQuizSets,
    recentProgressEvents,
    researchProject,
  } = snapshot;

  const latestDocument = recentDocuments[0];
  const latestSummary = recentSummaries[0];
  const latestFlashcardSet = recentFlashcardSets[0];
  const latestQuizSet = recentQuizSets[0];
  // A quiz is written from one document or from a whole collection, so what
  // to call it and where to link back to is resolved in one place.
  const latestQuizSource = latestQuizSet ? getQuizSetSource(latestQuizSet) : null;
  const savedOutputCount =
    counts.summaryCount + counts.flashcardSetCount + counts.quizSetCount;
  const dueFlashcardCount = counts.dueFlashcardCount;
  const weakSpotCount = counts.weakSpotCount;

  const hero = latestQuizSet && latestQuizSource
    ? {
        title: latestQuizSource.label,
        description:
          latestQuizSource.kind === "collection"
            ? "A saved quiz spanning every document in this collection is ready to reopen."
            : "A saved quiz is ready to reopen, with the source document one click away if you want to refine the material first.",
        primaryHref: `/quizzes?set=${latestQuizSet.id}`,
        primaryLabel: latestQuizSet.attempts[0] ? "Retake quiz" : "Take quiz",
        secondaryHref: latestQuizSource.href,
        secondaryLabel:
          latestQuizSource.kind === "collection"
            ? "Browse documents"
            : "Open source",
      }
    : latestFlashcardSet
      ? {
          // The deck's own title, not its document's: a hand-written deck has
          // no document, and the deck is what the student is being sent to.
          title: latestFlashcardSet.title,
          description:
            "The latest saved deck is ready for another active-recall pass.",
          primaryHref: `/flashcards?set=${latestFlashcardSet.id}`,
          primaryLabel: "Review flashcards",
          ...(latestFlashcardSet.document
            ? {
                secondaryHref: `/documents/${latestFlashcardSet.document.id}`,
                secondaryLabel: "Open source",
              }
            : {}),
        }
      : latestSummary
        ? {
            title: latestSummary.document.title,
            description:
              "A saved summary already exists, so you can keep building from the same source.",
            primaryHref: `/documents/${latestSummary.document.id}`,
            primaryLabel: "Open document",
            secondaryHref: "/documents",
            secondaryLabel: "Browse documents",
          }
        : latestDocument
          ? {
              title: latestDocument.title,
              description:
                "Your latest document is ready for the next study pass.",
              primaryHref: `/documents/${latestDocument.id}`,
              primaryLabel: "Open document",
              secondaryHref: "/documents",
              secondaryLabel: "Browse documents",
            }
          : signedIn
            ? {
                title: "No study sources yet",
                description:
                  "Create or upload the first document to begin the study flow.",
                primaryHref: "/documents",
                primaryLabel: "Create or upload",
                secondaryHref: "/settings",
                secondaryLabel: "Open settings",
              }
            : {
                // Signed out this is the most common branch, and it is the
                // first thing a new visitor reads — so it explains the product
                // rather than implying they already have an empty account.
                // "Open settings" would be a bounce to /login from here.
                title: "Turn what you're studying into recall practice.",
                description:
                  "Upload a PDF or paste your notes, and Thales writes the summary, the flashcards and the quiz from it. Have a look around — you only need an account to save anything.",
                primaryHref: "/signup",
                primaryLabel: "Create an account",
                secondaryHref: "/about",
                secondaryLabel: "How it works",
              };

  const statTiles = [
    {
      label: "Documents",
      value: String(counts.documentCount),
      note: counts.documentCount === 0 ? "No sources yet" : "Private sources",
    },
    {
      label: "Saved outputs",
      value: String(savedOutputCount),
      note: savedOutputCount === 0 ? "Nothing saved yet" : "Reusable study assets",
    },
    {
      label: "Active days",
      value: String(streak.activeDays),
      note:
        streak.activeDays === 0
          ? "No study days logged yet"
          : "Days studied in the last year",
    },
    {
      label: "Completed loops",
      value: String(counts.completedDocumentCount),
      note:
        counts.completedDocumentCount === 0
          ? "No full loops yet"
          : "Docs with summary, flashcards, and quiz",
    },
  ];

  const spotlightCards: Array<{
    href: string;
    label: string;
    title: string;
    meta: string;
  }> = [];

  if (latestSummary) {
    spotlightCards.push({
      href: `/documents/${latestSummary.document.id}`,
      label: "Latest summary",
      title: latestSummary.document.title,
      meta: `${latestSummary.generationCount} runs`,
    });
  }

  if (latestFlashcardSet) {
    spotlightCards.push({
      href: `/flashcards?set=${latestFlashcardSet.id}`,
      label: "Flashcards",
      title: latestFlashcardSet.title,
      meta: `${latestFlashcardSet.cards.length} cards`,
    });
  }

  if (latestQuizSet && latestQuizSource) {
    spotlightCards.push({
      href: `/quizzes?set=${latestQuizSet.id}`,
      label:
        latestQuizSource.kind === "collection" ? "Collection quiz" : "Quiz set",
      title: latestQuizSource.label,
      meta: latestQuizSet.attempts[0]
        ? `${getScorePercentage(
            latestQuizSet.attempts[0].correctAnswers,
            latestQuizSet.attempts[0].totalQuestions,
          )}% latest score`
        : `${latestQuizSet.questions.length} questions`,
    });
  }

  return (
    <div className="space-y-10 sm:space-y-12">
      <PageIntro
        eyebrow="Dashboard"
        title="Your study workspace, all in one place."
        description="Resume your last study session, catch up on anything due, and see what's been saved across your documents."
      />

      <Card className="relative overflow-hidden p-0">
        <div className="relative overflow-hidden px-6 py-9 sm:px-9 sm:py-11 lg:px-12 lg:py-12">
          <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_top_right,rgba(29,79,134,0.16),transparent_36%),radial-gradient(circle_at_bottom_left,rgba(94,127,143,0.14),transparent_38%)]" />
          <div className="pointer-events-none absolute -right-20 top-0 h-48 w-48 rounded-full bg-primary/10 blur-3xl" />

          <div className="relative flex flex-col gap-8 lg:flex-row lg:items-end lg:justify-between">
            <div className="max-w-2xl">
              <h1 className="text-wrap-balance font-serif text-4xl leading-tight text-foreground sm:text-5xl">
                {hero.title}
              </h1>
              <p className="mt-5 max-w-xl text-base leading-8 text-muted sm:text-lg">
                {hero.description}
              </p>
            </div>

            <div className="flex shrink-0 flex-wrap gap-3">
              <Link href={hero.primaryHref} className={primaryLinkClass}>
                {hero.primaryLabel}
              </Link>
              {/* A hand-written deck has no source to open, so the hero shows
                  one action rather than a second that goes nowhere. */}
              {hero.secondaryHref ? (
                <Link href={hero.secondaryHref} className={secondaryLinkClass}>
                  {hero.secondaryLabel}
                </Link>
              ) : null}
            </div>
          </div>
        </div>
      </Card>

      {dueFlashcardCount > 0 ? (
        <div className="flex flex-col gap-5 rounded-[28px] border border-warning/30 bg-warning/10 px-6 py-6 sm:flex-row sm:items-center sm:justify-between sm:px-8 sm:py-7">
          <div className="flex items-start gap-4">
            <span className="mt-0.5 flex size-11 shrink-0 items-center justify-center rounded-full border border-warning/30 bg-warning/15 text-warning">
              <ClockIcon className="size-5" />
            </span>
            <div>
              <p className="text-wrap-balance font-serif text-3xl leading-tight text-foreground sm:text-4xl">
                {dueFlashcardCount}{" "}
                {dueFlashcardCount === 1 ? "flashcard" : "flashcards"} due for
                review
              </p>
              <p className="mt-2 text-sm leading-6 text-muted">
                Pulled from every document into one spaced-repetition queue.
              </p>
            </div>
          </div>
          <Link
            href="/flashcards/review"
            className={`${primaryLinkClass} shrink-0`}
          >
            Review now
          </Link>
        </div>
      ) : null}

      {/*
        Second to the due queue on purpose: spaced repetition is time-sensitive
        and decays if skipped, while a weak spot waits.
      */}
      {weakSpotCount > 0 ? (
        <div className="flex flex-col gap-5 rounded-[28px] border border-error/25 bg-error/10 px-6 py-6 sm:flex-row sm:items-center sm:justify-between sm:px-8 sm:py-7">
          <div className="flex items-start gap-4">
            <span className="mt-0.5 flex size-11 shrink-0 items-center justify-center rounded-full border border-error/25 bg-error/15 text-error">
              <TargetIcon className="size-5" />
            </span>
            <div>
              <p className="text-wrap-balance font-serif text-3xl leading-tight text-foreground sm:text-4xl">
                {weakSpotCount} {weakSpotCount === 1 ? "question" : "questions"} you
                keep getting wrong
              </p>
              <p className="mt-2 text-sm leading-6 text-muted">
                Missed on your most recent attempt of each quiz.
              </p>
            </div>
          </div>
          <Link
            href="/quizzes/weak-spots"
            className={`${primaryLinkClass} shrink-0`}
          >
            Review weak spots
          </Link>
        </div>
      ) : null}

      <section className="grid grid-cols-2 gap-4 sm:grid-cols-4">
        {statTiles.map((tile) => (
          <div
            key={tile.label}
            className="rounded-[24px] border border-border bg-surface px-5 py-5"
          >
            <p className="text-xs font-semibold uppercase tracking-[0.14em] text-muted">
              {tile.label}
            </p>
            <p className="mt-3 font-serif text-4xl text-foreground">
              {tile.value}
            </p>
            <p className="mt-1.5 text-sm leading-6 text-muted">{tile.note}</p>
          </div>
        ))}
      </section>

      {streak.totalActions > 0 ? (
          <StudyStreakCard
            streak={streak}
            weekStartsOn={weekStartsOn}
            weeklyGoalDays={weeklyGoalDays}
          />
        ) : null}

      <section className="grid gap-6 xl:grid-cols-[minmax(0,1.6fr)_24rem]">
        <Card>
          <div className="flex flex-wrap items-center justify-between gap-4">
            <CardTitle>Recent documents</CardTitle>
            <Link
              href="/documents"
              className="text-sm font-semibold text-primary transition hover:text-primary-strong"
            >
              View all documents
            </Link>
          </div>

          <div className="mt-6 grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {recentDocuments.length === 0 ? (
              <div className="md:col-span-2 xl:col-span-3">
                <EmptyState
                  title="No documents yet"
                  description="Create or upload a source in Documents to start building a reusable study workspace."
                  action={
                    <Link href="/documents" className={primaryLinkClass}>
                      Go to documents
                    </Link>
                  }
                />
              </div>
            ) : (
              recentDocuments.slice(0, 3).map((document) => {
                const nextStep = getDocumentNextStep(document);

                return (
                  <Link
                    key={document.id}
                    href={nextStep.href}
                    className="group flex flex-col rounded-[20px] border border-border bg-background/72 p-5 transition hover:-translate-y-0.5 hover:border-primary/25 hover:bg-surface-strong/70"
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge tone="neutral">
                        {getSourceLabel(document.sourceType)}
                      </Badge>
                      <span className="text-[11px] uppercase tracking-[0.16em] text-muted">
                        {dateFormatter.format(document.updatedAt)}
                      </span>
                    </div>
                    <p className="mt-4 text-xl font-semibold text-foreground">
                      {document.title}
                    </p>
                    <p className="mt-3 text-sm leading-7 text-muted">
                      {getDocumentPreviewText(document, 92)}
                    </p>

                    <div className="mt-4 flex flex-wrap gap-2">
                      <Badge tone={document.summary ? "success" : "neutral"}>
                        {document.summary ? "Summary" : "No summary"}
                      </Badge>
                      <Badge tone={document.flashcardSet ? "success" : "neutral"}>
                        {document.flashcardSet ? "Flashcards" : "No cards"}
                      </Badge>
                      <Badge tone={document.quizSet ? "success" : "neutral"}>
                        {document.quizSet ? "Quiz" : "No quiz"}
                      </Badge>
                    </div>

                    <div className="mt-5 flex items-center justify-between gap-3 border-t border-border/60 pt-4">
                      <span className="text-sm font-semibold text-primary">
                        {nextStep.label}
                      </span>
                      <span className="text-[11px] uppercase tracking-[0.16em] text-muted">
                        {nextStep.description}
                      </span>
                    </div>
                  </Link>
                );
              })
            )}
          </div>
        </Card>

        <div className="flex flex-col gap-6">
        {/* Only when there is a project to show. An empty research card on
            every dashboard would advertise a surface most students have not
            opened, and the sidebar entry already handles discovery — the same
            reason the due-queue and weak-spot banners stay hidden at zero. */}
        {researchProject ? (
          <Card>
            <div className="flex flex-wrap items-center justify-between gap-4">
              <CardTitle>Research</CardTitle>
              <Link
                href="/research"
                className="text-sm font-semibold text-primary transition hover:text-primary-strong"
              >
                All projects
              </Link>
            </div>

            <Link
              href={`/research/${researchProject.id}`}
              className="group mt-5 block rounded-[20px] border border-border bg-surface px-5 py-4 transition hover:-translate-y-0.5 hover:border-primary/25 hover:bg-surface-strong/80"
            >
              <Badge size="sm" tone="primary">
                {getPhase(researchProject.phase).label}
              </Badge>
              <p className="mt-3 line-clamp-2 text-lg font-semibold text-foreground">
                {researchProject.title}
              </p>
              {/* Resolved by the query from the project phase, so the card and
                  the library row can never name different next steps. */}
              <p className="mt-2 text-sm leading-6 text-muted">
                {researchProject.nextStep}
              </p>
              <div className="mt-4 flex items-center justify-between gap-3 border-t border-border/60 pt-4">
                <span className="text-sm font-semibold text-primary">
                  Open project
                </span>
                <span className="text-[11px] uppercase tracking-[0.16em] text-muted">
                  {dateFormatter.format(researchProject.updatedAt)}
                </span>
              </div>
            </Link>
          </Card>
        ) : null}

          <Card>
            <CardTitle>Continue from recent output</CardTitle>

            {spotlightCards.length === 0 ? (
              <>
                <CardDescription className="mt-3">
                  Once summaries, flashcards, or quizzes exist, the latest ones
                  will surface here.
                </CardDescription>
                <Link href="/documents" className={`${primaryLinkClass} mt-6`}>
                  Open documents
                </Link>
              </>
            ) : (
              <div className="mt-5 grid gap-3">
                {spotlightCards.map((item) => (
                  <Link
                    key={`${item.label}-${item.href}`}
                    href={item.href}
                    className="group rounded-[20px] border border-border bg-surface px-5 py-4 transition hover:-translate-y-0.5 hover:border-primary/25 hover:bg-surface-strong/80"
                  >
                    <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-muted">
                      {item.label}
                    </p>
                    <p className="mt-2 text-lg font-semibold text-foreground">
                      {item.title}
                    </p>
                    <div className="mt-2 flex items-center justify-between gap-3">
                      <span className="text-sm text-muted">{item.meta}</span>
                      <span className="text-sm font-semibold text-primary">
                        Open
                      </span>
                    </div>
                  </Link>
                ))}
              </div>
            )}
          </Card>

          <Card>
            <CardTitle>Recent activity</CardTitle>

            {recentProgressEvents.length === 0 ? (
              <div className="mt-5">
                <EmptyState
                  title="No activity yet"
                  description="Generate a summary, save flashcards, or complete a quiz to create the first event."
                  action={
                    <Link href="/documents" className={primaryLinkClass}>
                      Open documents
                    </Link>
                  }
                />
              </div>
            ) : (
              <div className="mt-4 flex flex-col">
                {recentProgressEvents.slice(0, 3).map((event, index) => (
                  <Link
                    key={event.id}
                    href={event.href}
                    className={[
                      "-mx-3 flex items-start gap-3 rounded-[16px] px-3 py-4 transition hover:bg-surface-strong/60",
                      index === 0 ? "" : "border-t border-border/60",
                    ].join(" ")}
                  >
                    <span
                      className={[
                        "mt-2 h-2.5 w-2.5 shrink-0 rounded-full",
                        event.tone === "success" ? "bg-success" : "bg-primary",
                      ].join(" ")}
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge tone={event.tone}>{event.label}</Badge>
                        <span className="text-[11px] uppercase tracking-[0.16em] text-muted">
                          {dateFormatter.format(event.createdAt)}
                        </span>
                      </div>
                      <p className="mt-2 text-sm leading-7 text-muted">
                        {event.description}
                      </p>
                    </div>
                  </Link>
                ))}
              </div>
            )}
          </Card>
        </div>
      </section>
    </div>
  );
}
