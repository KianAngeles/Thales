import { DocumentSourceType } from "@prisma/client";
import Link from "next/link";
import { PageIntro } from "@/app/_components/app/page-intro";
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

function getCompletionPercentage(completed: number, total: number) {
  if (total === 0) {
    return 0;
  }

  return Math.round((completed / total) * 100);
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
      description: "Create the first saved summary for this source.",
    };
  }

  if (!document.flashcardSet) {
    return {
      href: `/documents/${document.id}`,
      label: "Generate flashcards",
      description: "Turn the summary into a reusable recall deck.",
    };
  }

  if (!document.quizSet) {
    return {
      href: `/documents/${document.id}`,
      label: "Generate quiz",
      description: "Create a scored self-test from the same material.",
    };
  }

  return {
    href: `/documents/${document.id}`,
    label: "Open document",
    description: "All core study outputs exist on this document.",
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
  const latestDocumentNextStep = latestDocument
    ? getDocumentNextStep(latestDocument)
    : null;

  const hero = latestQuizSet
    ? {
        eyebrow: "Resume quiz review",
        title: latestQuizSet.document.title,
        description: latestQuizSet.attempts[0]
          ? `Latest saved score: ${latestQuizSet.attempts[0].correctAnswers}/${latestQuizSet.attempts[0].totalQuestions}. Reopen the quiz or review the source document from the same workspace.`
          : "A saved quiz is ready for the next study pass from your latest active document.",
        primaryHref: `/quizzes?set=${latestQuizSet.id}`,
        primaryLabel: latestQuizSet.attempts[0] ? "Retake quiz" : "Take quiz",
        secondaryHref: `/documents/${latestQuizSet.document.id}`,
        secondaryLabel: "Open source document",
      }
    : latestFlashcardSet
      ? {
          eyebrow: "Resume flashcard review",
          title: latestFlashcardSet.document.title,
          description:
            "A saved flashcard deck is ready to reopen, and the source document stays one click away for notes and quiz generation.",
          primaryHref: `/flashcards?set=${latestFlashcardSet.id}`,
          primaryLabel: "Review flashcards",
          secondaryHref: `/documents/${latestFlashcardSet.document.id}`,
          secondaryLabel: "Open source document",
        }
      : latestSummary
        ? {
            eyebrow: "Continue from summary",
            title: latestSummary.document.title,
            description:
              "A saved summary exists for this document. Use it to generate flashcards, build a quiz, or refine the source notes.",
            primaryHref: `/documents/${latestSummary.document.id}`,
            primaryLabel: "Open document",
            secondaryHref: "/documents",
            secondaryLabel: "Browse all documents",
          }
        : latestDocument
          ? {
              eyebrow: "Continue from source",
              title: latestDocument.title,
              description:
                "Your latest document is ready for the first AI pass. Open it to generate study outputs from the same source record.",
              primaryHref: `/documents/${latestDocument.id}`,
              primaryLabel: "Open document",
              secondaryHref: "/documents",
              secondaryLabel: "Browse all documents",
            }
          : {
              eyebrow: "Start the workspace",
              title: "No study sources yet",
              description:
                "Create or upload the first document to begin the document-centered study flow.",
              primaryHref: "/documents",
              primaryLabel: "Create or upload",
              secondaryHref: "/settings",
              secondaryLabel: "Review settings",
            };

  const nextActions =
    counts.documentCount === 0
      ? [
          {
            title: "Create the first source",
            description:
              "Start in Documents with manual notes or a PDF upload to begin the study loop.",
            href: "/documents",
            label: "Go to documents",
          },
        ]
      : [
          latestDocument
            ? {
                title: latestDocumentNextStep?.label || "Open latest document",
                description: `${latestDocumentNextStep?.description ?? "Open the latest study source in your workspace."} This is based on your most recently updated document.`,
                href:
                  latestDocumentNextStep?.href || `/documents/${latestDocument.id}`,
                label: latestDocumentNextStep?.label || "Open document",
              }
            : {
                title: "Open documents",
                description:
                  "Review and organize study sources in the document workspace.",
                href: "/documents",
                label: "Go to documents",
              },
          latestFlashcardSet
            ? {
                title: "Resume saved flashcards",
                description:
                  "A reusable review deck already exists and can be reopened without regenerating it.",
                href: `/flashcards?set=${latestFlashcardSet.id}`,
                label: "Review flashcards",
              }
            : {
                title: "Browse documents",
                description:
                  "Keep source materials organized so future study outputs stay grounded and easy to revisit.",
                href: "/documents",
                label: "Open documents",
              },
          latestQuizSet
            ? {
                title: "Return to a saved quiz",
                description:
                  "Reopen a scored self-test or start a fresh attempt from the saved question set.",
                href: `/quizzes?set=${latestQuizSet.id}`,
                label: "Open quizzes",
              }
            : {
                title: "Keep building the study loop",
                description:
                  "Once summaries and flashcards exist, quizzes complete the core MVP study workflow.",
                href: latestDocument ? `/documents/${latestDocument.id}` : "/documents",
                label: "Open latest document",
              },
        ];

  const stats = [
    {
      label: "Documents",
      value: String(counts.documentCount),
      note:
        counts.documentCount === 0
          ? "Create the first source"
          : "Private source materials in scope",
    },
    {
      label: "Summaries",
      value: String(counts.summaryCount),
      note:
        counts.summaryCount === 0
          ? "No saved summaries yet"
          : "Reusable concept overviews",
    },
    {
      label: "Flashcards",
      value: String(counts.flashcardSetCount),
      note:
        counts.flashcardSetCount === 0
          ? "No saved decks yet"
          : "Active-recall decks ready to reopen",
    },
    {
      label: "Quizzes",
      value: String(counts.quizSetCount),
      note:
        counts.quizSetCount === 0
          ? "No saved quizzes yet"
          : "Scored self-tests ready to retake",
    },
  ];

  const progressHighlights = [
    {
      label: "Tracked actions",
      value: String(counts.progressEventCount),
      note:
        counts.progressEventCount === 0
          ? "No study activity recorded yet"
          : "Saved study actions across summaries, flashcards, and quizzes",
    },
    {
      label: "Last 7 days",
      value: String(counts.recentProgressEventCount),
      note:
        counts.recentProgressEventCount === 0
          ? "No recent tracked activity"
          : "Recent study actions recorded this week",
    },
    {
      label: "Completed loops",
      value: String(counts.completedDocumentCount),
      note:
        counts.completedDocumentCount === 0
          ? "No document has the full study loop yet"
          : "Documents with summary, flashcards, and quiz saved",
    },
    {
      label: "Quiz attempts",
      value: String(counts.quizAttemptCount),
      note:
        counts.quizAttemptCount === 0
          ? "No scored quizzes submitted yet"
          : "Saved completion checkpoints across quiz reviews",
    },
  ];

  const outputCoverage = [
    {
      label: "Summaries",
      count: counts.summaryCount,
      total: counts.documentCount,
      tone: "bg-primary",
      description: "Documents with a saved concept summary.",
    },
    {
      label: "Flashcards",
      count: counts.flashcardSetCount,
      total: counts.documentCount,
      tone: "bg-success",
      description: "Documents with a reusable recall deck.",
    },
    {
      label: "Quizzes",
      count: counts.quizSetCount,
      total: counts.documentCount,
      tone: "bg-primary",
      description: "Documents with a scored self-test ready to reopen.",
    },
    {
      label: "Full study loop",
      count: counts.completedDocumentCount,
      total: counts.documentCount,
      tone: "bg-success",
      description: "Documents with summary, flashcards, and quiz all saved.",
    },
  ];

  return (
    <div className="space-y-8">
      <PageIntro
        eyebrow="Dashboard"
        title="A coherent home for repeat study sessions."
        description="The dashboard now organizes source documents, saved study outputs, and the next best actions so the protected app feels like one connected workflow instead of separate screens."
      />

      <section className="grid gap-6 xl:grid-cols-[1.2fr_0.8fr]">
        <Card className="overflow-hidden">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <p className="text-xs font-semibold uppercase tracking-[0.18em] text-primary">
                {hero.eyebrow}
              </p>
              <CardTitle className="mt-3 text-3xl">{hero.title}</CardTitle>
              <CardDescription className="mt-4 max-w-2xl text-base">
                {hero.description}
              </CardDescription>
            </div>
            <Badge tone={counts.documentCount === 0 ? "primary" : "success"}>
              {counts.documentCount === 0 ? "Ready to start" : "Workspace active"}
            </Badge>
          </div>

          <div className="mt-6 flex flex-wrap gap-3">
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

          <div className="mt-6 grid gap-3 sm:grid-cols-3">
            <div className="rounded-[24px] border border-border bg-background/75 px-4 py-4">
              <p className="text-xs font-semibold uppercase tracking-[0.16em] text-muted">
                Study assets
              </p>
              <p className="mt-3 text-2xl text-foreground">
                {counts.summaryCount + counts.flashcardSetCount + counts.quizSetCount}
              </p>
              <p className="mt-2 text-sm leading-7 text-muted">
                Saved outputs attached directly to source documents.
              </p>
            </div>
            <div className="rounded-[24px] border border-border bg-background/75 px-4 py-4">
              <p className="text-xs font-semibold uppercase tracking-[0.16em] text-muted">
                Latest source
              </p>
              <p className="mt-3 text-base font-semibold text-foreground">
                {latestDocument ? latestDocument.title : "No document yet"}
              </p>
              <p className="mt-2 text-sm leading-7 text-muted">
                {latestDocument
                  ? getSourceLabel(latestDocument.sourceType)
                  : "Create or upload a document to begin."}
              </p>
            </div>
            <div className="rounded-[24px] border border-border bg-background/75 px-4 py-4">
              <p className="text-xs font-semibold uppercase tracking-[0.16em] text-muted">
                Recent review
              </p>
              <p className="mt-3 text-base font-semibold text-foreground">
                {latestQuizSet
                  ? latestQuizSet.document.title
                  : latestFlashcardSet
                    ? latestFlashcardSet.document.title
                    : "No review set yet"}
              </p>
              <p className="mt-2 text-sm leading-7 text-muted">
                {latestQuizSet
                  ? "Saved quiz set ready to retake."
                  : latestFlashcardSet
                    ? "Saved flashcards ready to reopen."
                    : "Generate flashcards or quizzes to make review reusable."}
              </p>
            </div>
          </div>
        </Card>

        <Card>
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-muted">
            Next actions
          </p>
          <CardTitle className="mt-3 text-2xl">
            Clear paths back into study work
          </CardTitle>
          <CardDescription className="mt-3 text-base">
            The dashboard should surface one obvious next step without hiding the rest
            of the workspace.
          </CardDescription>

          <div className="mt-6 grid gap-3">
            {nextActions.map((action) => (
              <Link
                key={`${action.title}-${action.href}`}
                href={action.href}
                className="rounded-[24px] border border-border bg-background/75 px-5 py-5 hover:border-primary/20 hover:bg-surface-strong/80"
              >
                <p className="text-sm font-semibold text-foreground">{action.title}</p>
                <p className="mt-2 text-sm leading-7 text-muted">
                  {action.description}
                </p>
                <p className="mt-4 text-sm font-semibold text-primary">
                  {action.label}
                </p>
              </Link>
            ))}
          </div>
        </Card>
      </section>

      <section className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        {stats.map((stat) => (
          <div
            key={stat.label}
            className="rounded-[28px] border border-border bg-surface px-6 py-5"
          >
            <p className="text-xs font-semibold uppercase tracking-[0.18em] text-muted">
              {stat.label}
            </p>
            <p className="mt-4 font-serif text-5xl text-foreground">{stat.value}</p>
            <p className="mt-3 text-sm leading-7 text-muted">{stat.note}</p>
          </div>
        ))}
      </section>

      <section className="grid gap-6 xl:grid-cols-[0.86fr_1.14fr]">
        <Card>
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-muted">
            Progress signals
          </p>
          <CardTitle className="mt-3 text-2xl">
            Study activity is now visible over time
          </CardTitle>
          <CardDescription className="mt-3 text-base">
            Lightweight tracking now records when summaries, flashcards, quizzes,
            and quiz completions happen across the workspace.
          </CardDescription>

          <div className="mt-6 grid gap-3 sm:grid-cols-2">
            {progressHighlights.map((item) => (
              <div
                key={item.label}
                className="rounded-[24px] border border-border bg-background/75 px-5 py-5"
              >
                <p className="text-xs font-semibold uppercase tracking-[0.16em] text-muted">
                  {item.label}
                </p>
                <p className="mt-4 font-serif text-4xl text-foreground">
                  {item.value}
                </p>
                <p className="mt-3 text-sm leading-7 text-muted">{item.note}</p>
              </div>
            ))}
          </div>
        </Card>

        <Card>
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-muted">
            Recent activity
          </p>
          <CardTitle className="mt-3 text-2xl">
            The latest tracked study events
          </CardTitle>
          <CardDescription className="mt-3 text-base">
            Completed actions now surface as a lightweight activity feed instead
            of disappearing after the immediate success state.
          </CardDescription>

          <div className="mt-6 grid gap-3">
            {recentProgressEvents.length === 0 ? (
              <EmptyState
                title="No tracked activity yet"
                description="Generate a summary, save flashcards, or complete a quiz to create the first progress event."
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
              recentProgressEvents.map((event) => (
                <Link
                  key={event.id}
                  href={event.href}
                  className="rounded-[24px] border border-border bg-background/75 px-5 py-5 hover:border-primary/20 hover:bg-surface-strong/80"
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge tone={event.tone}>{event.label}</Badge>
                        <span className="text-xs uppercase tracking-[0.16em] text-muted">
                          {dateFormatter.format(event.createdAt)}
                        </span>
                      </div>
                      <p className="mt-3 text-sm leading-7 text-muted">
                        {event.description}
                      </p>
                    </div>
                    <span className="text-sm font-semibold text-primary">
                      Open
                    </span>
                  </div>
                </Link>
              ))
            )}
          </div>
        </Card>
      </section>

      <section className="grid gap-6 xl:grid-cols-[1.2fr_0.8fr]">
        <Card>
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-muted">
            Recent documents
          </p>
          <CardTitle className="mt-3 text-2xl">
            Pick up from the latest source material
          </CardTitle>
          <CardDescription className="mt-3 text-base">
            Each document shows its current study-output status so the next step is
            obvious before you even open it.
          </CardDescription>

          <div className="mt-6 grid gap-4">
            {recentDocuments.length === 0 ? (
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
            ) : (
              recentDocuments.map((document) => {
                const nextStep = getDocumentNextStep(document);

                return (
                  <div
                    key={document.id}
                    className="rounded-[26px] border border-border bg-background/75 px-5 py-5"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-4">
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <Badge tone="neutral">
                            {getSourceLabel(document.sourceType)}
                          </Badge>
                          <span className="text-xs uppercase tracking-[0.16em] text-muted">
                            Updated {dateFormatter.format(document.updatedAt)}
                          </span>
                        </div>
                        <p className="mt-3 text-xl font-semibold text-foreground">
                          {document.title}
                        </p>
                        <p className="mt-3 max-w-3xl text-sm leading-7 text-muted">
                          {getDocumentPreviewText(document, 140)}
                        </p>
                      </div>
                      <Link
                        href={nextStep.href}
                        className="inline-flex h-11 items-center justify-center rounded-full border border-border bg-surface px-5 text-sm font-semibold text-foreground hover:bg-surface-strong"
                      >
                        {nextStep.label}
                      </Link>
                    </div>

                    <div className="mt-4 flex flex-wrap items-center gap-2">
                      <Badge tone={document.summary ? "success" : "neutral"}>
                        {document.summary ? "Summary saved" : "No summary"}
                      </Badge>
                      <Badge tone={document.flashcardSet ? "success" : "neutral"}>
                        {document.flashcardSet ? "Flashcards saved" : "No flashcards"}
                      </Badge>
                      <Badge tone={document.quizSet ? "success" : "neutral"}>
                        {document.quizSet ? "Quiz saved" : "No quiz"}
                      </Badge>
                    </div>

                    <p className="mt-4 text-sm leading-7 text-muted">
                      {nextStep.description}
                    </p>
                  </div>
                );
              })
            )}
          </div>
        </Card>

        <Card>
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-muted">
            Progress by output
          </p>
          <CardTitle className="mt-3 text-2xl">
            Completion signals across the core study loop
          </CardTitle>
          <CardDescription className="mt-3 text-base">
            Progress tracking stays lightweight here: one view for coverage across
            summaries, flashcards, quizzes, and documents with the full saved loop.
          </CardDescription>

          <div className="mt-6 grid gap-3">
            {outputCoverage.map((item) => {
              const percentage = getCompletionPercentage(item.count, item.total);

              return (
              <div
                key={item.label}
                className="rounded-[22px] border border-border bg-background/75 px-4 py-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <p className="text-sm font-semibold text-foreground">
                    {item.label}
                  </p>
                  <span className="text-xs uppercase tracking-[0.16em] text-muted">
                    {item.count}/{item.total || 0}
                  </span>
                </div>
                <p className="mt-2 text-sm leading-7 text-muted">
                  {item.description}
                </p>
                <div className="mt-4 h-2 overflow-hidden rounded-full bg-surface">
                  <div
                    className={`h-full rounded-full ${item.tone}`}
                    style={{ width: `${percentage}%` }}
                  />
                </div>
                <p className="mt-3 text-xs font-semibold uppercase tracking-[0.16em] text-muted">
                  {percentage}% of current documents
                </p>
              </div>
              );
            })}
          </div>
        </Card>
      </section>

      <section className="grid gap-6 xl:grid-cols-3">
        <Card>
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-muted">
            Latest summary
          </p>
          <CardTitle className="mt-3 text-2xl">
            Saved summary output
          </CardTitle>
          <CardDescription className="mt-3 text-base">
            Summaries stay attached to documents so concept review always points back
            to the source.
          </CardDescription>

          <div className="mt-6">
            {latestSummary ? (
              <div className="space-y-4">
                <div className="rounded-[24px] border border-border bg-background/75 px-5 py-5">
                  <p className="text-lg font-semibold text-foreground">
                    {latestSummary.document.title}
                  </p>
                  <p className="mt-2 text-sm leading-7 text-muted">
                    Runs {latestSummary.generationCount} | Updated{" "}
                    {dateFormatter.format(latestSummary.updatedAt)}
                  </p>
                </div>
                <div className="grid gap-2">
                  {recentSummaries.slice(1).map((summary) => (
                    <Link
                      key={summary.id}
                      href={`/documents/${summary.document.id}`}
                      className="rounded-[20px] border border-border bg-background/70 px-4 py-3 text-sm text-muted hover:border-primary/20 hover:text-foreground"
                    >
                      {summary.document.title}
                    </Link>
                  ))}
                </div>
                <Link
                  href={`/documents/${latestSummary.document.id}`}
                  className="inline-flex h-11 items-center justify-center rounded-full border border-border bg-surface px-5 text-sm font-semibold text-foreground hover:bg-surface-strong"
                >
                  Open document
                </Link>
              </div>
            ) : (
              <EmptyState
                title="No saved summaries yet"
                description="Generate a summary from a document to create the first reusable concept overview."
                action={
                  <Link
                    href="/documents"
                    className="inline-flex h-11 items-center justify-center rounded-full border border-primary bg-primary px-5 text-sm font-semibold text-white hover:bg-primary-strong"
                  >
                    Open documents
                  </Link>
                }
              />
            )}
          </div>
        </Card>

        <Card>
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-muted">
            Latest flashcard deck
          </p>
          <CardTitle className="mt-3 text-2xl">
            Saved recall material
          </CardTitle>
          <CardDescription className="mt-3 text-base">
            Flashcard decks persist as reusable study assets instead of one-off generations.
          </CardDescription>

          <div className="mt-6">
            {latestFlashcardSet ? (
              <div className="space-y-4">
                <div className="rounded-[24px] border border-border bg-background/75 px-5 py-5">
                  <p className="text-lg font-semibold text-foreground">
                    {latestFlashcardSet.document.title}
                  </p>
                  <p className="mt-2 text-sm leading-7 text-muted">
                    {latestFlashcardSet.cards.length} cards | Runs{" "}
                    {latestFlashcardSet.generationCount} | Updated{" "}
                    {dateFormatter.format(latestFlashcardSet.updatedAt)}
                  </p>
                </div>
                <div className="grid gap-2">
                  {recentFlashcardSets.slice(1).map((set) => (
                    <Link
                      key={set.id}
                      href={`/flashcards?set=${set.id}`}
                      className="rounded-[20px] border border-border bg-background/70 px-4 py-3 text-sm text-muted hover:border-primary/20 hover:text-foreground"
                    >
                      {set.document.title}
                    </Link>
                  ))}
                </div>
                <Link
                  href={`/flashcards?set=${latestFlashcardSet.id}`}
                  className="inline-flex h-11 items-center justify-center rounded-full border border-border bg-surface px-5 text-sm font-semibold text-foreground hover:bg-surface-strong"
                >
                  Review flashcards
                </Link>
              </div>
            ) : (
              <EmptyState
                title="No flashcard decks yet"
                description="Generate flashcards from a summarized document to create the first active-recall deck."
                action={
                  <Link
                    href="/documents"
                    className="inline-flex h-11 items-center justify-center rounded-full border border-primary bg-primary px-5 text-sm font-semibold text-white hover:bg-primary-strong"
                  >
                    Open documents
                  </Link>
                }
              />
            )}
          </div>
        </Card>

        <Card>
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-muted">
            Latest quiz set
          </p>
          <CardTitle className="mt-3 text-2xl">
            Saved self-test flow
          </CardTitle>
          <CardDescription className="mt-3 text-base">
            Quiz sets and scored attempts now surface as reusable checkpoints in the study loop.
          </CardDescription>

          <div className="mt-6">
            {latestQuizSet ? (
              <div className="space-y-4">
                <div className="rounded-[24px] border border-border bg-background/75 px-5 py-5">
                  <p className="text-lg font-semibold text-foreground">
                    {latestQuizSet.document.title}
                  </p>
                  <p className="mt-2 text-sm leading-7 text-muted">
                    {latestQuizSet.questions.length} questions | Runs{" "}
                    {latestQuizSet.generationCount} | Updated{" "}
                    {dateFormatter.format(latestQuizSet.updatedAt)}
                  </p>
                  {latestQuizSet.attempts[0] ? (
                    <p className="mt-2 text-sm leading-7 text-success">
                      Latest score:{" "}
                      {getScorePercentage(
                        latestQuizSet.attempts[0].correctAnswers,
                        latestQuizSet.attempts[0].totalQuestions,
                      )}
                      %
                    </p>
                  ) : null}
                </div>
                <div className="grid gap-2">
                  {recentQuizSets.slice(1).map((set) => (
                    <Link
                      key={set.id}
                      href={`/quizzes?set=${set.id}`}
                      className="rounded-[20px] border border-border bg-background/70 px-4 py-3 text-sm text-muted hover:border-primary/20 hover:text-foreground"
                    >
                      {set.document.title}
                    </Link>
                  ))}
                </div>
                <Link
                  href={`/quizzes?set=${latestQuizSet.id}`}
                  className="inline-flex h-11 items-center justify-center rounded-full border border-border bg-surface px-5 text-sm font-semibold text-foreground hover:bg-surface-strong"
                >
                  Open quizzes
                </Link>
              </div>
            ) : (
              <EmptyState
                title="No quizzes yet"
                description="Generate a quiz from a document to create the first saved self-test flow."
                action={
                  <Link
                    href="/documents"
                    className="inline-flex h-11 items-center justify-center rounded-full border border-primary bg-primary px-5 text-sm font-semibold text-white hover:bg-primary-strong"
                  >
                    Open documents
                  </Link>
                }
              />
            )}
          </div>
        </Card>
      </section>
    </div>
  );
}
