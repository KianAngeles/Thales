import { DocumentExtractionStatus } from "@prisma/client";
import Link from "next/link";
import { redirect } from "next/navigation";
import { AskAboutSelection } from "@/src/features/study-partner/ui/widget/ask-about-selection";
import { ChatWidget } from "@/src/features/study-partner/ui/widget/chat-widget";
import { GenerateFlashcardsForm } from "@/src/features/documents/ui/generate-flashcards-form";
import { GenerateQuizForm } from "@/src/features/documents/ui/generate-quiz-form";
import { GenerateSummaryForm } from "@/src/features/documents/ui/generate-summary-form";
import { GenerationProvenance } from "@/src/features/documents/ui/generation-provenance";
import { SummaryEditor } from "@/src/features/documents/ui/summary-editor";
import { PdfSelectableViewer } from "@/src/features/documents/ui/pdf-selectable-viewer-lazy";
import { UpdateDocumentForm } from "@/src/features/documents/ui/update-document-form";
import {
  DocumentDetailHeader,
  type HeaderMetaItem,
} from "@/src/features/documents/ui/detail/document-detail-header";
import { DocumentProgress } from "@/src/features/documents/ui/detail/document-progress";
import { DocumentTabs, DocumentWorkspace } from "@/src/features/documents/ui/detail/document-workspace";
import { OriginalSource } from "@/src/features/documents/ui/detail/original-source";
import { PanelEmptyState, PanelHeader } from "@/src/features/documents/ui/detail/panel-header";
import { ViewButton } from "@/src/features/documents/ui/detail/view-link";
import { withShortSetLine } from "@/src/features/documents/domain/study-set-size";
import {
  estimateSummary,
  regeneratePrices,
  storedChatDocumentSize,
  storedSourceSize,
  studySetPrices,
} from "@/src/features/usage/domain/estimates";
import { resolveDocumentView } from "@/src/features/documents/domain/document-view";
import { choosePrimaryAction } from "@/src/features/documents/domain/library";
import { formatSummaryForDisplay } from "@/src/features/documents/domain/summary-format";
import { formatShortDate } from "@/src/features/dashboard/domain/continue";
import { getCardMaturity } from "@/src/features/flashcards/domain/maturity";
import { NoticeToast } from "@/src/ui/app/notice-toast";
import { StudyPartnerMarkdown } from "@/src/features/study-partner/ui/study-partner-message-thread";
import { buttonVariants } from "@/src/ui/button";
import { formatDateTime } from "@/src/ui/format/dates";
import { getOptionalOnboardedAppUser } from "@/src/server/auth/session";
import { readPreferencesForCurrentUser } from "@/src/features/settings/server/read";
import { listCollectionsForCurrentUser } from "@/src/features/documents/server/collections";
import { getResearchUseCounts } from "@/src/features/documents/server/library";
import {
  getDocumentNotice,
  getDocumentStudyState,
  getDocumentWordCount,
  getOwnedDocumentOrThrow,
} from "@/src/features/documents/server/documents";
import { getLatestDocumentChatSessionForCurrentUser } from "@/src/features/study-partner/server/sessions";
import { formatFileSize } from "@/src/lib/storage/documents";
import { resolveTimeZone } from "@/src/lib/time/zone";

/**
 * How much extracted text the Original tab carries. Every tab is rendered on
 * the server and sent with the page, and a long PDF can extract to hundreds
 * of thousands of characters; past this the tab says so and points at the PDF.
 */
const ORIGINAL_TEXT_LIMIT = 60_000;

/** How many attempts the Quiz tab lists, and the score line draws. */
const ATTEMPTS_SHOWN = 10;

function pluralize(count: number, noun: string) {
  return `${count} ${noun}${count === 1 ? "" : "s"}`;
}

function percent(correct: number, total: number) {
  return Math.round((correct / total) * 100);
}

export default async function DocumentDetailPage(props: {
  params: Promise<{ documentId: string }>;
  searchParams: Promise<{ notice?: string; asked?: string; view?: string }>;
}) {
  const { documentId } = await props.params;
  const searchParams = await props.searchParams;

  // This page cannot render without a real owned document, so unlike the rest
  // of the shell it stays gated. Redirecting here rather than in the proxy
  // keeps the routing knowledge next to the route, and preserves the deep link
  // so signing in returns the visitor to the document they asked for.
  const appUser = await getOptionalOnboardedAppUser();

  if (!appUser) {
    redirect(`/login?next=/documents/${documentId}`);
  }

  const [document, collections] = await Promise.all([
    getOwnedDocumentOrThrow(documentId),
    listCollectionsForCurrentUser(),
  ]);
  const [preferences, studyPartnerSession, researchUse] = await Promise.all([
    readPreferencesForCurrentUser(),
    getLatestDocumentChatSessionForCurrentUser(document.id),
    getResearchUseCounts(appUser.id, [document.id]),
  ]);
  const timeZone = resolveTimeZone(appUser.timeZone);
  const now = new Date();

  const { summary, flashcardSet, quizSet } = document;
  const cards = flashcardSet?.cards ?? [];
  const cardCount = cards.length;
  const questionCount = quizSet?.questions.length ?? 0;
  const notice = withShortSetLine(getDocumentNotice(searchParams.notice), searchParams, {
    flashcards: cardCount,
    quiz: questionCount,
  });
  const attempts = quizSet?.attempts ?? [];
  const scored = attempts.filter((attempt) => attempt.totalQuestions > 0);
  const lastAttempt = attempts[0] ?? null;
  const hasSource = Boolean(document.storagePath);
  // Priced from the row, so the page doesn't have to download the PDF. Both
  // parts of the file's address are needed, as when the server fetches it.
  const sourceSize = storedSourceSize({
    title: document.title,
    content: document.content,
    summary: summary?.content ?? null,
    extractedText: document.extractedText,
    extractionStatus: document.extractionStatus,
    pageCount: document.pageCount,
    fileSizeBytes: document.fileSizeBytes,
    hasPdf: Boolean(document.storageBucket && document.storagePath),
  });
  // What the document adds to a message in the chat beside it.
  const chatSize = storedChatDocumentSize({
    title: document.title.length,
    notes: document.content.length,
    summary: summary?.content.length ?? 0,
    extractedText: document.extractedText?.length ?? 0,
    extractionStatus: document.extractionStatus,
    pageCount: document.pageCount,
    fileSizeBytes: document.fileSizeBytes,
    hasPdf: Boolean(document.storageBucket && document.storagePath),
  });
  const summaryPrice = estimateSummary(sourceSize).credits;
  const flashcardPrices = studySetPrices(sourceSize, "flashcards");
  const quizPrices = studySetPrices(sourceSize, "quiz");
  const fileUrl = hasSource ? `/api/uploads/documents/${document.id}/file` : null;

  const studyPartnerHref = studyPartnerSession
    ? `/study-partner?session=${studyPartnerSession.id}`
    : `/study-partner?documentId=${document.id}`;

  // The same study state the Library reads for this row.
  const studyState = getDocumentStudyState({
    storagePath: document.storagePath,
    extractionStatus: document.extractionStatus,
    summary: summary ? { id: summary.id } : null,
    flashcardSet: flashcardSet ? { _count: { cards: cardCount } } : null,
    quizSet: quizSet ? { _count: { questions: questionCount }, attempts } : null,
  });

  const dueCount = cards.filter((card) => card.dueAt <= now).length;
  const masteredCount = cards.filter((card) => getCardMaturity(card) === "mastered").length;
  const bestScore = scored.length > 0 ? Math.max(...scored.map((attempt) => percent(attempt.correctAnswers, attempt.totalQuestions))) : null;
  const scoreLine = scored
    .slice(0, ATTEMPTS_SHOWN)
    .reverse()
    .map((attempt) => percent(attempt.correctAnswers, attempt.totalQuestions));
  const lastReview = cards.reduce<Date | null>(
    (latest, card) => (card.lastReviewedAt && (!latest || card.lastReviewedAt > latest) ? card.lastReviewedAt : latest),
    null,
  );
  const lastStudied =
    lastReview && lastAttempt ? (lastReview > lastAttempt.createdAt ? lastReview : lastAttempt.createdAt) : (lastReview ?? lastAttempt?.createdAt ?? null);

  const primary = choosePrimaryAction({
    hasSummary: Boolean(summary),
    flashcardCount: cardCount,
    quizQuestionCount: questionCount,
    flashcardSetId: flashcardSet?.id ?? null,
    quizSetId: quizSet?.id ?? null,
    dueCardCount: dueCount,
    lastScorePercent: studyState.lastScorePercent,
  });
  const primaryIsQuiz = primary.kind === "link" && primary.href.startsWith("/quizzes");
  const secondary =
    quizSet && questionCount > 0 && !primaryIsQuiz
      ? { label: lastAttempt ? "Retake quiz" : "Take quiz", href: `/quizzes?set=${quizSet.id}` }
      : null;

  const unreadable =
    hasSource &&
    (document.extractionStatus === DocumentExtractionStatus.INSUFFICIENT ||
      document.extractionStatus === DocumentExtractionStatus.FAILED);

  const meta: HeaderMetaItem[] = [
    { text: hasSource ? "PDF" : "Written notes", mono: true },
    ...(hasSource
      ? [
          unreadable
            ? { text: "No readable text · only Gemini can read it", tone: "warning" as const }
            : document.extractionStatus === DocumentExtractionStatus.READY
              ? { text: "Text extracted from PDF" }
              : { text: "Text not extracted yet" },
        ]
      : []),
    { text: `Updated ${formatShortDate(document.updatedAt, timeZone, now)}` },
    { text: lastStudied ? `Studied ${formatShortDate(lastStudied, timeZone, now)}` : "Not studied yet" },
  ];

  const regenerateTargets = [
    summary ? "the summary" : null,
    cardCount > 0 ? pluralize(cardCount, "flashcard") : null,
    questionCount > 0 ? pluralize(questionCount, "quiz question") : null,
  ].filter((target): target is string => target !== null);

  const tabs = [
    { value: "summary" as const, label: "Summary" },
    { value: "original" as const, label: "Original" },
    { value: "flashcards" as const, label: "Flashcards", ...(cardCount > 0 ? { count: cardCount } : {}) },
    {
      value: "quiz" as const,
      label: "Quiz",
      ...(bestScore !== null ? { meta: `${bestScore}%` } : questionCount > 0 ? { count: questionCount } : {}),
    },
  ];

  const words = getDocumentWordCount(document.content).toLocaleString("en-US");
  const addedLabel = `added ${formatShortDate(document.createdAt, timeZone, now)}`;
  const extracted = document.extractionStatus === DocumentExtractionStatus.READY ? (document.extractedText ?? "").trim() : "";
  const extractedShown = extracted.slice(0, ORIGINAL_TEXT_LIMIT);

  const notesSection = (
    <section aria-labelledby="document-notes" className="flex flex-col gap-3 border-t border-border pt-5">
      <h2 id="document-notes" className="text-meta font-medium text-faint">
        {hasSource ? "Your notes and details" : "Notes and details"}
      </h2>
      <p className="text-meta text-faint">
        Generation reads {hasSource ? "the PDF and anything you add here" : "these notes"}.
      </p>
      {/* Named fields only: the row also holds the PDF's text, the summary and the cards. */}
      <UpdateDocumentForm
        document={{
          id: document.id,
          title: document.title,
          content: document.content,
          storagePath: document.storagePath,
          originalFileName: document.originalFileName,
          collectionId: document.collectionId,
        }}
        collections={collections}
      />
    </section>
  );

  return (
    <div className="pb-8">
      <NoticeToast notice={notice} />

      <DocumentWorkspace
        initialView={resolveDocumentView(searchParams.view)}
        tabs={tabs}
        header={
          <DocumentDetailHeader
            documentId={document.id}
            title={document.title}
            meta={meta}
            collection={document.collection}
            primary={primary}
            secondary={secondary}
            studyPartnerHref={studyPartnerHref}
            fileUrl={fileUrl}
            exportHref={`/api/documents/${document.id}/export`}
            regenerateTargets={regenerateTargets}
            regeneratePrices={regeneratePrices(sourceSize, {
              summary: Boolean(summary),
              flashcards: cardCount,
              quiz: questionCount,
            })}
            summaryEdited={Boolean(summary?.editedAt)}
            summaryCount={summary ? 1 : 0}
            flashcardCount={cardCount}
            quizQuestionCount={questionCount}
            researchUseCount={researchUse.get(document.id) ?? 0}
            tabs={<DocumentTabs items={tabs} />}
          />
        }
        aside={
          <>
            <DocumentProgress
              masteredCount={masteredCount}
              cardCount={cardCount}
              bestScorePercent={bestScore}
              attemptCount={scored.length}
              scores={scoreLine}
            />
            <ChatWidget
              variant="inline"
              document={{ id: document.id, title: document.title, chatSize }}
              preferredProvider={preferences.preferredProvider}
            />
          </>
        }
        panels={{
          summary: summary ? (
            <section className="flex flex-col gap-4">
              <PanelHeader
                meta={`Summary · ${summary.model} · run ${summary.generationCount} · updated ${formatDateTime(summary.updatedAt)}`}
                actions={<GenerateSummaryForm documentId={document.id} hasSummary price={summaryPrice} />}
              />
              <GenerationProvenance kind="summary" provider={summary.provider} degradedGrounding={summary.degradedGrounding} />
              <SummaryEditor documentId={document.id} content={summary.content} editedAt={summary.editedAt}>
                <AskAboutSelection enabled={preferences.askAboutSelection}>
                  <div className="text-reading leading-[1.7] text-body [text-wrap:pretty]">
                    <StudyPartnerMarkdown content={formatSummaryForDisplay(summary.content)} />
                  </div>
                </AskAboutSelection>
              </SummaryEditor>
            </section>
          ) : (
            <PanelEmptyState description="No summary yet. Thales reads the attached file and your notes, then writes a study summary you can edit, quote and ask questions about.">
              <GenerateSummaryForm documentId={document.id} hasSummary={false} price={summaryPrice} />
              <ViewButton view="original" size="lg">
                Add notes first
              </ViewButton>
            </PanelEmptyState>
          ),

          original: (
            <section className="flex flex-col gap-5">
              {hasSource && fileUrl ? (
                <>
                  {unreadable ? (
                    <p className="rounded-control border border-warning/45 px-3 py-2 text-meta text-warning">
                      No text could be extracted from this PDF, so only Gemini can read it. Backup models will refuse
                      rather than guess.
                    </p>
                  ) : null}
                  <OriginalSource
                    label={[
                      document.originalFileName ?? "Attached PDF",
                      document.fileSizeBytes ? formatFileSize(document.fileSizeBytes) : null,
                      addedLabel,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                    fileUrl={fileUrl}
                    initialMode="text"
                    text={
                      extractedShown ? (
                        <div className="flex flex-col gap-3 rounded-panel border border-border bg-surface px-6 py-6 sm:px-8">
                          <span className="font-mono text-label text-faint">Extracted text</span>
                          <AskAboutSelection enabled={preferences.askAboutSelection}>
                            <p className="text-[13.5px] leading-[1.75] whitespace-pre-wrap text-body">{extractedShown}</p>
                          </AskAboutSelection>
                          {extracted.length > extractedShown.length ? (
                            <p className="text-meta text-faint">
                              Showing the first {ORIGINAL_TEXT_LIMIT.toLocaleString("en-US")} characters. Open the PDF for
                              the rest.
                            </p>
                          ) : null}
                        </div>
                      ) : null
                    }
                    pdf={
                      <div className="flex flex-col gap-3">
                        <div className="overflow-hidden rounded-panel border border-border">
                          <PdfSelectableViewer
                            fileUrl={fileUrl}
                            title={document.originalFileName ?? "this PDF"}
                            askAboutSelection={preferences.askAboutSelection}
                          />
                        </div>
                        {/* Dropped rather than left standing when the shortcut
                            is off: it describes an affordance that is no
                            longer there. */}
                        {preferences.askAboutSelection ? (
                          <p className="text-meta text-faint">Select text in the PDF to ask Thales about it.</p>
                        ) : null}
                      </div>
                    }
                  />
                </>
              ) : (
                <PanelHeader meta={`Written notes · ${words} words · ${addedLabel}`} />
              )}
              {notesSection}
            </section>
          ),

          flashcards: flashcardSet ? (
            <section className="flex flex-col gap-4">
              <PanelHeader
                meta={`${pluralize(cardCount, "card")} · ${dueCount} due · ${masteredCount} mastered · ${flashcardSet.model} · run ${flashcardSet.generationCount}`}
                actions={
                  <>
                    <Link href={`/flashcards?set=${flashcardSet.id}`} className={buttonVariants({ size: "sm" })}>
                      Study these cards
                    </Link>
                    <GenerateFlashcardsForm
                      documentId={document.id}
                      prices={flashcardPrices}
                      existing={{ cards: cardCount }}
                    />
                  </>
                }
              />
              <GenerationProvenance kind="flashcards" provider={flashcardSet.provider} degradedGrounding={flashcardSet.degradedGrounding} />
              <ul className="overflow-hidden rounded-panel border border-border">
                {cards.map((card, index) => (
                  <li
                    key={card.id}
                    className={[
                      "grid gap-1 px-3.5 py-3 leading-normal sm:grid-cols-2 sm:gap-4",
                      index === 0 ? "" : "border-t border-border",
                    ].join(" ")}
                  >
                    <span className="font-medium text-foreground">{card.prompt}</span>
                    <span className="text-muted">{card.answer}</span>
                  </li>
                ))}
              </ul>
              <p className="text-meta text-faint">
                Editing cards and the review schedule live on the{" "}
                <Link href={`/flashcards?set=${flashcardSet.id}`} className="text-muted underline underline-offset-2 hover:text-foreground">
                  deck page
                </Link>
                .
              </p>
            </section>
          ) : (
            <PanelEmptyState description="No flashcards yet. Thales can turn this document into prompt-and-answer cards, scheduled for review as you go.">
              <GenerateFlashcardsForm documentId={document.id} prices={flashcardPrices} existing={null} />
            </PanelEmptyState>
          ),

          quiz: quizSet ? (
            <section className="flex flex-col gap-4">
              <PanelHeader
                meta={`${pluralize(questionCount, "question")} · ${pluralize(scored.length, "attempt")} · ${quizSet.model} · run ${quizSet.generationCount}`}
                actions={
                  <>
                    <Link href={`/quizzes?set=${quizSet.id}`} className={buttonVariants({ size: "sm" })}>
                      {lastAttempt ? "Retake quiz" : "Take quiz"}
                    </Link>
                    <GenerateQuizForm
                      documentId={document.id}
                      prices={quizPrices}
                      existing={{ questions: questionCount, attempts: quizSet._count.attempts }}
                    />
                  </>
                }
              />
              <GenerationProvenance
                kind="quiz"
                provider={quizSet.provider}
                degradedGrounding={quizSet.degradedGrounding}
                // Same rule as the quiz surface, so the two pages cannot
                // disagree about whether the key still needs checking.
                checkedByUser={questionCount > 0 && quizSet.questions.every((question) => question.editedAt)}
              />
              {scored.length > 0 ? (
                <ul className="overflow-hidden rounded-panel border border-border" aria-label="Your attempts, newest first">
                  {scored.slice(0, ATTEMPTS_SHOWN).map((attempt, index) => {
                    const score = percent(attempt.correctAnswers, attempt.totalQuestions);

                    return (
                      <li
                        key={attempt.id}
                        className={["flex items-center gap-3.5 px-3.5 py-3", index === 0 ? "" : "border-t border-border"].join(" ")}
                      >
                        <span className="w-[60px] shrink-0 font-mono text-faint">
                          {formatShortDate(attempt.createdAt, timeZone, now)}
                        </span>
                        <span className="block h-1 flex-1 overflow-hidden rounded-[2px] bg-border-strong" aria-hidden="true">
                          <span
                            className={["block h-full", index === 0 ? "bg-foreground" : "bg-disabled"].join(" ")}
                            style={{ width: `${score}%` }}
                          />
                        </span>
                        <span className="w-[72px] shrink-0 text-right font-mono text-foreground">
                          {score}%<span className="sr-only">, {attempt.correctAnswers} of {attempt.totalQuestions} correct</span>
                        </span>
                      </li>
                    );
                  })}
                </ul>
              ) : (
                <p className="rounded-panel border border-dashed border-border-stronger px-4 py-4 text-muted">
                  No attempts yet. Take the quiz to start tracking a score for this document.
                </p>
              )}
              <Link href={`/quizzes?set=${quizSet.id}`} className="self-start rounded-row text-meta text-muted underline underline-offset-2 hover:text-foreground">
                See all {pluralize(questionCount, "question")} and past attempts
              </Link>
            </section>
          ) : (
            <PanelEmptyState description="No quiz yet. Thales can write a scored multiple-choice self-test from this document, then track each attempt.">
              <GenerateQuizForm documentId={document.id} prices={quizPrices} existing={null} />
            </PanelEmptyState>
          ),
        }}
      />
    </div>
  );
}
