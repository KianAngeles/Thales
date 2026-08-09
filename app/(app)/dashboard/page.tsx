import { DocumentSourceType } from "@prisma/client";
import Link from "next/link";
import { Badge } from "@/app/_components/ui/badge";
import { Card, CardDescription, CardTitle } from "@/app/_components/ui/card";
import { EmptyState } from "@/app/_components/ui/empty-state";
import { getDashboardSnapshotForCurrentUser } from "@/app/_lib/dashboard";
import { getDocumentPreviewText } from "@/app/_lib/documents";

const dateFormatter = new Intl.DateTimeFormat("en-US", {
  dateStyle: "medium",
});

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
  const snapshot = await getDashboardSnapshotForCurrentUser();
  const {
    counts,
    recentDocuments,
    recentSummaries,
    recentFlashcardSets,
    recentQuizSets,
    recentProgressEvents,
  } = snapshot;

  const latestDocument = recentDocuments[0];
  const latestSummary = recentSummaries[0];
  const latestFlashcardSet = recentFlashcardSets[0];
  const latestQuizSet = recentQuizSets[0];
  const savedOutputCount =
    counts.summaryCount + counts.flashcardSetCount + counts.quizSetCount;

  const hero = latestQuizSet
    ? {
        eyebrow: "Resume quiz review",
        title: latestQuizSet.document.title,
        description:
          "A saved quiz is ready to reopen, with the source document one click away if you want to refine the material first.",
        primaryHref: `/quizzes?set=${latestQuizSet.id}`,
        primaryLabel: latestQuizSet.attempts[0] ? "Retake quiz" : "Take quiz",
        secondaryHref: `/documents/${latestQuizSet.document.id}`,
        secondaryLabel: "Open source",
      }
    : latestFlashcardSet
      ? {
          eyebrow: "Resume flashcards",
          title: latestFlashcardSet.document.title,
          description:
            "The latest saved deck is ready for another active-recall pass.",
          primaryHref: `/flashcards?set=${latestFlashcardSet.id}`,
          primaryLabel: "Review flashcards",
          secondaryHref: `/documents/${latestFlashcardSet.document.id}`,
          secondaryLabel: "Open source",
        }
      : latestSummary
        ? {
            eyebrow: "Continue from summary",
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
              eyebrow: "Continue from source",
              title: latestDocument.title,
              description:
                "Your latest document is ready for the next study pass.",
              primaryHref: `/documents/${latestDocument.id}`,
              primaryLabel: "Open document",
              secondaryHref: "/documents",
              secondaryLabel: "Browse documents",
            }
          : {
              eyebrow: "Start the workspace",
              title: "No study sources yet",
              description:
                "Create or upload the first document to begin the study flow.",
              primaryHref: "/documents",
              primaryLabel: "Create or upload",
              secondaryHref: "/settings",
              secondaryLabel: "Open settings",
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
      label: "Recent actions",
      value: String(counts.recentProgressEventCount),
      note:
        counts.recentProgressEventCount === 0
          ? "Quiet this week"
          : "Tracked in the last 7 days",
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

  if (counts.dueFlashcardCount > 0) {
    spotlightCards.push({
      href: "/flashcards/review",
      label: "Due for review",
      title: `${counts.dueFlashcardCount} card${counts.dueFlashcardCount === 1 ? "" : "s"} due`,
      meta: "Spaced-repetition queue",
    });
  }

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
      title: latestFlashcardSet.document.title,
      meta: `${latestFlashcardSet.cards.length} cards`,
    });
  }

  if (latestQuizSet) {
    spotlightCards.push({
      href: `/quizzes?set=${latestQuizSet.id}`,
      label: "Quiz set",
      title: latestQuizSet.document.title,
      meta: latestQuizSet.attempts[0]
        ? `${getScorePercentage(
            latestQuizSet.attempts[0].correctAnswers,
            latestQuizSet.attempts[0].totalQuestions,
          )}% latest score`
        : `${latestQuizSet.questions.length} questions`,
    });
  }

  return (
    <div className="space-y-6">
      <section className="grid gap-6 xl:grid-cols-[minmax(0,1.2fr)_22rem]">
        <Card className="relative overflow-hidden p-0">
          <div className="relative overflow-hidden px-6 py-7 sm:px-8 sm:py-8 lg:px-10 lg:py-10">
            <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_top_right,rgba(29,79,134,0.16),transparent_32%),radial-gradient(circle_at_bottom_left,rgba(94,127,143,0.14),transparent_34%)]" />
            <div className="pointer-events-none absolute -right-16 top-4 h-40 w-40 rounded-full bg-primary/10 blur-3xl" />
            <div className="relative">
              <div className="flex flex-wrap items-center gap-2">
                <Badge tone="primary">Dashboard</Badge>
                <Badge tone={counts.documentCount === 0 ? "primary" : "success"}>
                  {counts.documentCount === 0 ? "Ready to start" : "Workspace active"}
                </Badge>
                {counts.recentProgressEventCount > 0 ? (
                  <Badge tone="neutral">
                    {counts.recentProgressEventCount} recent actions
                  </Badge>
                ) : null}
              </div>

              <div className="mt-8 max-w-3xl">
                <p className="text-xs font-semibold uppercase tracking-[0.18em] text-primary">
                  {hero.eyebrow}
                </p>
                <h1 className="mt-4 text-wrap-balance font-serif text-4xl leading-tight text-foreground sm:text-5xl">
                  {hero.title}
                </h1>
                <p className="mt-4 max-w-2xl text-base leading-8 text-muted sm:text-lg">
                  {hero.description}
                </p>
              </div>

              <div className="mt-7 flex flex-wrap gap-3">
                <Link
                  href={hero.primaryHref}
                  className="inline-flex h-12 items-center justify-center rounded-full border border-primary bg-primary px-6 text-sm font-semibold text-white hover:bg-primary-strong"
                >
                  {hero.primaryLabel}
                </Link>
                <Link
                  href={hero.secondaryHref}
                  className="inline-flex h-12 items-center justify-center rounded-full border border-border bg-surface px-6 text-sm font-semibold text-foreground hover:bg-surface-strong"
                >
                  {hero.secondaryLabel}
                </Link>
              </div>

              <div className="mt-8 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                {statTiles.map((tile) => (
                  <div
                    key={tile.label}
                    className="rounded-[24px] border border-border/70 bg-background/68 px-4 py-4 backdrop-blur-xl"
                  >
                    <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-muted">
                      {tile.label}
                    </p>
                    <p className="mt-3 font-serif text-4xl text-foreground">
                      {tile.value}
                    </p>
                    <p className="mt-2 text-sm leading-6 text-muted">{tile.note}</p>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </Card>

        <div className="grid gap-4">
          {spotlightCards.length === 0 ? (
            <Card className="flex h-full flex-col justify-between">
              <div>
                <p className="text-xs font-semibold uppercase tracking-[0.18em] text-muted">
                  Quick access
                </p>
                <CardTitle className="mt-3 text-2xl">
                  Build the first saved output
                </CardTitle>
                <CardDescription className="mt-3 text-base">
                  Once summaries, flashcards, or quizzes exist, the latest ones will
                  surface here.
                </CardDescription>
              </div>
              <Link
                href="/documents"
                className="mt-6 inline-flex h-11 items-center justify-center rounded-full border border-primary bg-primary px-5 text-sm font-semibold text-white hover:bg-primary-strong"
              >
                Open documents
              </Link>
            </Card>
          ) : (
            spotlightCards.map((item) => (
              <Link
                key={`${item.label}-${item.href}`}
                href={item.href}
                className="group rounded-[28px] border border-border bg-surface px-5 py-5 hover:border-primary/20 hover:bg-surface-strong/80"
              >
                <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-muted">
                  {item.label}
                </p>
                <p className="mt-3 text-lg font-semibold text-foreground">
                  {item.title}
                </p>
                <p className="mt-2 text-sm leading-7 text-muted">{item.meta}</p>
                <p className="mt-4 text-sm font-semibold text-primary">
                  Open
                </p>
              </Link>
            ))
          )}
        </div>
      </section>

      <section className="grid gap-6 xl:grid-cols-[minmax(0,1.2fr)_22rem]">
        <Card>
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div>
              <p className="text-xs font-semibold uppercase tracking-[0.18em] text-muted">
                Recent documents
              </p>
              <CardTitle className="mt-3 text-2xl">
                Continue from the latest sources
              </CardTitle>
            </div>
            <Link
              href="/documents"
              className="inline-flex h-11 items-center justify-center rounded-full border border-border bg-surface px-5 text-sm font-semibold text-foreground hover:bg-surface-strong"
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
                    <Link
                      href="/documents"
                      className="inline-flex h-11 items-center justify-center rounded-full border border-primary bg-primary px-5 text-sm font-semibold text-white hover:bg-primary-strong"
                    >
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
                    className="group rounded-[28px] border border-border bg-background/72 p-5 hover:border-primary/20 hover:bg-surface-strong/70"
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

                    <div className="mt-5 flex items-center justify-between gap-3">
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

        <Card>
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-muted">
            Recent activity
          </p>
          <CardTitle className="mt-3 text-2xl">Short activity feed</CardTitle>
          <CardDescription className="mt-3 text-base">
            Just the latest saved actions, nothing more.
          </CardDescription>

          <div className="mt-6 grid gap-3">
            {recentProgressEvents.length === 0 ? (
              <EmptyState
                title="No activity yet"
                description="Generate a summary, save flashcards, or complete a quiz to create the first event."
                action={
                  <Link
                    href="/documents"
                    className="inline-flex h-11 items-center justify-center rounded-full border border-primary bg-primary px-5 text-sm font-semibold text-white hover:bg-primary-strong"
                  >
                    Open documents
                  </Link>
                }
              />
            ) : (
              recentProgressEvents.slice(0, 3).map((event) => (
                <Link
                  key={event.id}
                  href={event.href}
                  className="rounded-[22px] border border-border bg-background/72 px-4 py-4 hover:border-primary/20 hover:bg-surface-strong/70"
                >
                  <div className="flex items-start gap-3">
                    <span
                      className={[
                        "mt-2 h-2.5 w-2.5 rounded-full",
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
                      <p className="mt-3 text-sm leading-7 text-muted">
                        {event.description}
                      </p>
                    </div>
                  </div>
                </Link>
              ))
            )}
          </div>
        </Card>
      </section>
    </div>
  );
}
