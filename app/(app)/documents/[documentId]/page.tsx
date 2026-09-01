import { DocumentExtractionStatus, DocumentIngestionStatus } from "@prisma/client";
import Link from "next/link";
import { redirect } from "next/navigation";
import { AskAboutSelection } from "@/src/features/study-partner/ui/widget/ask-about-selection";
import { GenerateFlashcardsForm } from "@/src/features/documents/ui/generate-flashcards-form";
import { GenerateQuizForm } from "@/src/features/documents/ui/generate-quiz-form";
import { GenerateSummaryForm } from "@/src/features/documents/ui/generate-summary-form";
import { GenerationProvenance } from "@/src/features/documents/ui/generation-provenance";
import { SummaryEditor } from "@/src/features/documents/ui/summary-editor";
import { PdfSelectableViewer } from "@/src/features/documents/ui/pdf-selectable-viewer-lazy";
import { UpdateDocumentForm } from "@/src/features/documents/ui/update-document-form";
import { DocumentChatPanel } from "@/src/features/documents/ui/detail/document-chat-panel";
import { DocumentDetailHeader } from "@/src/features/documents/ui/detail/document-detail-header";
import { DocumentDetailsList } from "@/src/features/documents/ui/detail/document-details-list";
import { DocumentWorkspace } from "@/src/features/documents/ui/detail/document-workspace";
import {
  PanelBody,
  PanelEmptyState,
  PanelHeader,
} from "@/src/features/documents/ui/detail/panel-header";
import {
  NotesPreviewCard,
  SourcePreviewCard,
} from "@/src/features/documents/ui/detail/source-preview-card";
import { StudyMaterialCards } from "@/src/features/documents/ui/detail/study-material-cards";
import { StudyStatusCard } from "@/src/features/documents/ui/detail/study-status-card";
import { ViewButton } from "@/src/features/documents/ui/detail/view-link";
import { resolveDocumentView } from "@/src/features/documents/domain/document-view";
import { NoticeToast } from "@/src/ui/app/notice-toast";
import { StudyPartnerMarkdown } from "@/src/features/study-partner/ui/study-partner-message-thread";
import { buttonVariants } from "@/src/ui/button";
import { Card } from "@/src/ui/card";
import { formatDateTime, formatDisplayDate } from "@/src/ui/format/dates";
import { getOptionalOnboardedAppUser } from "@/src/server/auth/session";
import { readPreferencesForCurrentUser } from "@/src/features/settings/server/read";
import { listCollectionsForCurrentUser } from "@/src/features/documents/server/collections";
import {
  getDocumentExcerpt,
  getDocumentIngestionLabel,
  getDocumentNotice,
  getDocumentSourceLabel,
  getDocumentStudyState,
  getDocumentWordCount,
  getOwnedDocumentOrThrow,
} from "@/src/features/documents/server/documents";
import { getLatestDocumentChatSessionForCurrentUser } from "@/src/features/study-partner/server/sessions";
import { formatFileSize } from "@/src/lib/storage/documents";

const extractionLabels: Record<DocumentExtractionStatus, string> = {
  [DocumentExtractionStatus.PENDING]: "Not extracted yet",
  [DocumentExtractionStatus.READY]: "Text extracted",
  [DocumentExtractionStatus.INSUFFICIENT]: "Too little text to read",
  [DocumentExtractionStatus.FAILED]: "Extraction failed",
};

function pluralize(count: number, noun: string) {
  return `${count} ${noun}${count === 1 ? "" : "s"}`;
}

export default async function DocumentDetailPage(props: {
  params: Promise<{ documentId: string }>;
  searchParams: Promise<{ notice?: string; view?: string }>;
}) {
  const { documentId } = await props.params;
  const searchParams = await props.searchParams;

  // This page cannot render without a real owned document, so unlike the rest
  // of the shell it stays gated. Redirecting here rather than in the proxy
  // keeps the routing knowledge next to the route, and preserves the deep link
  // so signing in returns the visitor to the document they asked for —
  // getOwnedDocumentOrThrow would otherwise redirect without it.
  if (!(await getOptionalOnboardedAppUser())) {
    redirect(`/login?next=/documents/${documentId}`);
  }

  const [document, collections] = await Promise.all([
    getOwnedDocumentOrThrow(documentId),
    listCollectionsForCurrentUser(),
  ]);
  const preferences = await readPreferencesForCurrentUser();
  const studyPartnerSession =
    await getLatestDocumentChatSessionForCurrentUser(document.id);
  const notice = getDocumentNotice(searchParams.notice);

  const { summary, flashcardSet, quizSet } = document;
  const cardCount = flashcardSet?.cards.length ?? 0;
  const questionCount = quizSet?.questions.length ?? 0;
  const lastAttempt = quizSet?.attempts[0] ?? null;
  const hasSource = Boolean(document.storagePath);
  const fileUrl = hasSource ? `/api/uploads/documents/${document.id}/file` : null;

  const studyPartnerHref = studyPartnerSession
    ? `/study-partner?session=${studyPartnerSession.id}`
    : `/study-partner?documentId=${document.id}`;

  // The same "what next" the library list shows for this row, rather than a
  // second opinion computed here.
  const studyState = getDocumentStudyState({
    storagePath: document.storagePath,
    extractionStatus: document.extractionStatus,
    summary: summary ? { id: summary.id } : null,
    flashcardSet: flashcardSet ? { _count: { cards: cardCount } } : null,
    quizSet: quizSet
      ? { _count: { questions: questionCount }, attempts: quizSet.attempts }
      : null,
  });

  const view = resolveDocumentView(searchParams.view, { hasSource });

  const facts = [
    getDocumentSourceLabel(document),
    document.fileSizeBytes ? formatFileSize(document.fileSizeBytes) : null,
    `${getDocumentWordCount(document.content).toLocaleString("en-US")} words`,
    `Uploaded ${formatDisplayDate(document.createdAt)}`,
  ].filter((fact): fact is string => Boolean(fact));

  const regenerateTargets = [
    summary ? "the summary" : null,
    cardCount > 0 ? pluralize(cardCount, "flashcard") : null,
    questionCount > 0 ? pluralize(questionCount, "quiz question") : null,
  ].filter((target): target is string => target !== null);

  const scorePercent = studyState.lastScorePercent;

  return (
    <div className="mx-auto max-w-[1400px] pb-8">
      <NoticeToast notice={notice} />

      <DocumentWorkspace
        initialView={view}
        tabs={[
          { value: "overview", label: "Overview" },
          { value: "summary", label: "Summary" },
          { value: "flashcards", label: "Flashcards", count: cardCount },
          { value: "quiz", label: "Quiz", count: questionCount },
          { value: "notes", label: "Notes" },
          ...(hasSource ? ([{ value: "source", label: "Source" }] as const) : []),
        ]}
        header={
          <DocumentDetailHeader
            documentId={document.id}
            title={document.title}
            facts={facts}
            collection={document.collection}
            isPending={
              document.ingestionStatus === DocumentIngestionStatus.PENDING
            }
            studyPartnerHref={studyPartnerHref}
            fileUrl={fileUrl}
            exportHref={`/api/documents/${document.id}/export`}
            regenerateTargets={regenerateTargets}
            summaryEdited={Boolean(summary?.editedAt)}
            summaryCount={summary ? 1 : 0}
            flashcardCount={cardCount}
            quizQuestionCount={questionCount}
          />
        }
        sidebar={
          <>
            <StudyStatusCard
              insight={
                studyState.completedSteps === 0
                  ? "Nothing generated yet. A summary first gives the flashcards and quiz something to build on."
                  : scorePercent !== null
                    ? `Your latest quiz score was ${scorePercent}%. ${
                        scorePercent < 80
                          ? "Review the material before trying again."
                          : "Keep it warm with another pass."
                      }`
                    : `${studyState.completedSteps} of ${studyState.totalSteps} study outputs saved. ${studyState.nextAction} to keep going.`
              }
              nextAction={studyState.nextAction}
              nextView={
                !studyState.hasSummary
                  ? "summary"
                  : studyState.flashcardCount === 0
                    ? "flashcards"
                    : "quiz"
              }
              rows={[
                {
                  label: "Summary",
                  done: studyState.hasSummary,
                  value: studyState.hasSummary ? "Saved" : "Not generated",
                },
                {
                  label: "Flashcards",
                  done: cardCount > 0,
                  value: cardCount > 0 ? pluralize(cardCount, "card") : "Not generated",
                },
                {
                  label: "Quiz",
                  done: questionCount > 0,
                  attention: scorePercent !== null && scorePercent < 80,
                  value:
                    questionCount === 0
                      ? "Not generated"
                      : scorePercent === null
                        ? "Never attempted"
                        : `Last ${scorePercent}%`,
                },
              ]}
            />

            <DocumentChatPanel
              documentTitle={document.title}
              studyPartnerHref={studyPartnerHref}
              widgetAvailable={preferences.floatingAskWidget}
            />

            <DocumentDetailsList
              rows={[
                {
                  label: "Source",
                  value: getDocumentSourceLabel(document),
                },
                ...(document.fileSizeBytes
                  ? [
                      {
                        label: "File size",
                        value: formatFileSize(document.fileSizeBytes),
                      },
                    ]
                  : []),
                {
                  label: "Words",
                  value: getDocumentWordCount(document.content).toLocaleString(
                    "en-US",
                  ),
                },
                {
                  label: "Ingestion",
                  value: getDocumentIngestionLabel(document.ingestionStatus),
                  tone:
                    document.ingestionStatus === DocumentIngestionStatus.PENDING
                      ? ("warning" as const)
                      : ("success" as const),
                },
                ...(hasSource
                  ? [
                      {
                        label: "Grounding",
                        value: extractionLabels[document.extractionStatus],
                        tone: studyState.needsGeminiToRead
                          ? ("warning" as const)
                          : ("default" as const),
                      },
                    ]
                  : []),
                { label: "Added", value: formatDisplayDate(document.createdAt) },
                {
                  label: "Last updated",
                  value: formatDisplayDate(document.updatedAt),
                },
                {
                  label: "Collection",
                  value: document.collection?.name ?? "None",
                },
              ]}
            />
          </>
        }
        panels={{
          overview: (
            <section className="flex flex-col gap-10">
              {hasSource && fileUrl ? (
                <SourcePreviewCard
                  fileName={document.originalFileName ?? "Attached PDF"}
                  fileUrl={fileUrl}
                  facts={[
                    document.fileSizeBytes
                      ? formatFileSize(document.fileSizeBytes)
                      : null,
                    extractionLabels[document.extractionStatus].toLowerCase(),
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                  selectionHint={preferences.askAboutSelection}
                />
              ) : (
                <NotesPreviewCard
                  excerpt={
                    document.content.trim()
                      ? getDocumentExcerpt(document.content, 320)
                      : "No notes added yet. Paste lecture notes or textbook excerpts to give generation something to read."
                  }
                />
              )}

              <StudyMaterialCards
                progressLabel={`${studyState.completedSteps} of ${studyState.totalSteps} generated`}
                summary={{
                  generated: Boolean(summary),
                  excerpt: summary ? getDocumentExcerpt(summary.content, 200) : null,
                }}
                flashcards={{
                  generated: cardCount > 0,
                  cardCount,
                  updatedLabel: flashcardSet
                    ? `Updated ${formatDisplayDate(flashcardSet.updatedAt)}`
                    : null,
                }}
                quiz={{
                  generated: questionCount > 0,
                  questionCount,
                  scoreLabel:
                    scorePercent !== null ? `Last score ${scorePercent}%` : null,
                  attemptLabel: lastAttempt
                    ? `Last attempt ${formatDisplayDate(lastAttempt.createdAt)}`
                    : null,
                }}
              />
            </section>
          ),

          summary: (
            <section className="flex flex-col gap-6">
              <PanelHeader
                title="Summary"
                meta={
                  summary
                    ? `${summary.model} · run ${summary.generationCount} · updated ${formatDateTime(summary.updatedAt)}`
                    : undefined
                }
                actions={
                  summary ? (
                    <GenerateSummaryForm documentId={document.id} hasSummary />
                  ) : null
                }
              />

              {summary ? (
                <PanelBody className="max-w-[760px]">
                  <div className="space-y-4">
                    <GenerationProvenance
                      kind="summary"
                      provider={summary.provider}
                      degradedGrounding={summary.degradedGrounding}
                    />
                    <SummaryEditor
                      documentId={document.id}
                      content={summary.content}
                      editedAt={summary.editedAt}
                    >
                      <AskAboutSelection enabled={preferences.askAboutSelection}>
                        <div className="text-[17px] leading-8 text-foreground [text-wrap:pretty]">
                          <StudyPartnerMarkdown content={summary.content} />
                        </div>
                      </AskAboutSelection>
                    </SummaryEditor>
                  </div>
                </PanelBody>
              ) : (
                <PanelEmptyState description="No summary yet. Thales reads the attached file and your notes, then writes a study summary you can edit, quote, and ask questions about.">
                  <GenerateSummaryForm
                    documentId={document.id}
                    hasSummary={false}
                  />
                  <ViewButton view="notes" size="lg">
                    Add notes first
                  </ViewButton>
                </PanelEmptyState>
              )}
            </section>
          ),

          flashcards: (
            <section className="flex flex-col gap-6">
              <PanelHeader
                title="Flashcards"
                meta={
                  flashcardSet
                    ? `${pluralize(cardCount, "card")} · ${flashcardSet.model} · run ${flashcardSet.generationCount} · updated ${formatDateTime(flashcardSet.updatedAt)}`
                    : undefined
                }
                actions={
                  flashcardSet ? (
                    <>
                      <Link
                        href={`/flashcards?set=${flashcardSet.id}`}
                        className={buttonVariants({ variant: "primary", size: "lg" })}
                      >
                        Review flashcards
                      </Link>
                      <GenerateFlashcardsForm
                        documentId={document.id}
                        hasFlashcards
                      />
                    </>
                  ) : null
                }
              />

              {flashcardSet ? (
                <PanelBody className="space-y-5">
                  <GenerationProvenance
                    kind="flashcards"
                    provider={flashcardSet.provider}
                    degradedGrounding={flashcardSet.degradedGrounding}
                  />

                  <div className="grid gap-4 md:grid-cols-3">
                    {flashcardSet.cards.slice(0, 3).map((card) => (
                      <Card key={card.id} tone="quiet">
                        <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-muted">
                          Card {card.position + 1}
                        </p>
                        <p className="mt-2.5 text-[15px] font-semibold leading-6 text-foreground">
                          {card.prompt}
                        </p>
                        <p className="mt-2.5 text-[13px] leading-6 text-muted">
                          {card.answer}
                        </p>
                      </Card>
                    ))}
                  </div>

                  {cardCount > 3 ? (
                    <div className="flex flex-wrap items-center gap-4">
                      <Link
                        href={`/flashcards?set=${flashcardSet.id}`}
                        className="rounded-sm text-[13px] font-semibold text-primary transition-colors hover:text-primary-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        View all {cardCount} flashcards →
                      </Link>
                      <p className="text-[13px] text-muted">
                        Review scheduling and card editing live on the flashcards
                        page.
                      </p>
                    </div>
                  ) : null}
                </PanelBody>
              ) : (
                <PanelEmptyState description="No flashcards yet. Thales can turn this document into prompt-and-answer cards, scheduled for review as you go.">
                  <GenerateFlashcardsForm
                    documentId={document.id}
                    hasFlashcards={false}
                  />
                </PanelEmptyState>
              )}
            </section>
          ),

          quiz: (
            <section className="flex flex-col gap-6">
              <PanelHeader
                title="Quiz"
                meta={
                  quizSet
                    ? `${pluralize(questionCount, "question")} · ${quizSet.model} · run ${quizSet.generationCount} · updated ${formatDateTime(quizSet.updatedAt)}`
                    : undefined
                }
                actions={
                  quizSet ? (
                    <>
                      <Link
                        href={`/quizzes?set=${quizSet.id}`}
                        className={buttonVariants({ variant: "primary", size: "lg" })}
                      >
                        Take quiz
                      </Link>
                      <GenerateQuizForm documentId={document.id} hasQuiz />
                    </>
                  ) : null
                }
              />

              {quizSet ? (
                <PanelBody className="space-y-6">
                  <GenerationProvenance
                    kind="quiz"
                    provider={quizSet.provider}
                    degradedGrounding={quizSet.degradedGrounding}
                    // Same rule as the quiz surface, so the two pages cannot
                    // disagree about whether the key still needs checking.
                    checkedByUser={
                      questionCount > 0 &&
                      quizSet.questions.every((question) => question.editedAt)
                    }
                  />

                  {lastAttempt && scorePercent !== null ? (
                    <div className="flex flex-wrap items-center gap-7">
                      <div>
                        <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-muted">
                          Last attempt
                        </p>
                        <p className="mt-2 text-[15px] font-semibold text-foreground">
                          {lastAttempt.correctAnswers} of{" "}
                          {lastAttempt.totalQuestions} correct{" "}
                          <span className="text-accent">· {scorePercent}%</span>
                        </p>
                      </div>
                      <div className="min-w-[200px] max-w-[320px] flex-1">
                        <div
                          role="img"
                          aria-label={`${scorePercent}% correct`}
                          className="h-1.5 overflow-hidden rounded-full bg-foreground/10"
                        >
                          <div
                            className="h-full rounded-full bg-accent"
                            style={{ width: `${scorePercent}%` }}
                          />
                        </div>
                        <p className="mt-2 text-xs text-muted">
                          Taken {formatDateTime(lastAttempt.createdAt)}
                        </p>
                      </div>
                    </div>
                  ) : (
                    <p className="rounded-2xl border border-dashed border-border bg-background/70 px-4 py-4 text-sm leading-7 text-muted">
                      No attempts yet. Take the quiz to start tracking a score for
                      this document.
                    </p>
                  )}

                  <div className="grid gap-3">
                    {quizSet.questions.slice(0, 2).map((question) => (
                      <Card key={question.id} tone="quiet">
                        <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-muted">
                          Question {question.position + 1} · multiple choice
                        </p>
                        <p className="mt-2.5 text-[15px] font-semibold leading-[26px] text-foreground">
                          {question.prompt}
                        </p>
                      </Card>
                    ))}
                  </div>

                  {questionCount > 2 ? (
                    <Link
                      href={`/quizzes?set=${quizSet.id}`}
                      className="inline-block rounded-sm text-[13px] font-semibold text-primary transition-colors hover:text-primary-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      See all {questionCount} questions and past attempts →
                    </Link>
                  ) : null}
                </PanelBody>
              ) : (
                <PanelEmptyState description="No quiz yet. Thales can write a scored multiple-choice self-test from this document, then track each attempt.">
                  <GenerateQuizForm documentId={document.id} hasQuiz={false} />
                </PanelEmptyState>
              )}
            </section>
          ),

          notes: (
            <section className="flex max-w-[760px] flex-col gap-6">
              <PanelHeader
                title="Notes and source context"
                meta="The canonical study record for this document. Generation reads the attached file and anything you add here."
              />
              <PanelBody>
                <UpdateDocumentForm document={document} collections={collections} />
              </PanelBody>
            </section>
          ),

          ...(hasSource && fileUrl
            ? {
                source: (
                  <section className="flex flex-col gap-5">
                    <PanelHeader
                      title="Source document"
                      meta={[
                        document.originalFileName ?? "Attached PDF",
                        document.fileSizeBytes
                          ? formatFileSize(document.fileSizeBytes)
                          : null,
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                      actions={
                        <a
                          href={fileUrl}
                          target="_blank"
                          rel="noreferrer"
                          className={buttonVariants({
                            variant: "secondary",
                            size: "sm",
                          })}
                        >
                          Open in new tab
                        </a>
                      }
                    />
                    <PanelBody>
                      <div className="overflow-hidden rounded-2xl border border-border">
                        <PdfSelectableViewer
                          fileUrl={fileUrl}
                          title={document.originalFileName ?? "this PDF"}
                          askAboutSelection={preferences.askAboutSelection}
                        />
                      </div>
                      {/* Dropped rather than left standing when the shortcut is
                          off: it describes an affordance that is no longer
                          there. */}
                      {preferences.askAboutSelection ? (
                        <p className="mt-3.5 text-xs text-muted">
                          Select text in the PDF to ask Thales about it, the same
                          as a saved summary.
                        </p>
                      ) : null}
                    </PanelBody>
                  </section>
                ),
              }
            : {}),
        }}
      />
    </div>
  );
}
