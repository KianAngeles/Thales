import Link from "next/link";
import { AskAboutSelection } from "@/app/_components/chat-widget/ask-about-selection";
import { DeleteDocumentForm } from "@/app/_components/documents/delete-document-form";
import { GenerateFlashcardsForm } from "@/app/_components/documents/generate-flashcards-form";
import { GenerateQuizForm } from "@/app/_components/documents/generate-quiz-form";
import { GenerateSummaryForm } from "@/app/_components/documents/generate-summary-form";
import { GenerationProvenance } from "@/app/_components/documents/generation-provenance";
import { PdfSelectableViewer } from "@/app/_components/documents/pdf-selectable-viewer-lazy";
import { UpdateDocumentForm } from "@/app/_components/documents/update-document-form";
import { PlaceholderPanel } from "@/app/_components/app/placeholder-panel";
import { PageIntro } from "@/app/_components/app/page-intro";
import { StudyPartnerMarkdown } from "@/app/_components/study-partner/study-partner-message-thread";
import { Badge } from "@/app/_components/ui/badge";
import { Card, CardDescription, CardTitle } from "@/app/_components/ui/card";
import { listCollectionsForCurrentUser } from "@/app/_lib/collections";
import {
  getDocumentIngestionLabel,
  getDocumentNotice,
  getDocumentSourceLabel,
  getDocumentWordCount,
  getOwnedDocumentOrThrow,
} from "@/app/_lib/documents";
import { getLatestDocumentChatSessionForCurrentUser } from "@/app/_lib/study-partner";
import { formatFileSize } from "@/app/_lib/uploads";

const dateFormatter = new Intl.DateTimeFormat("en-US", {
  dateStyle: "medium",
  timeStyle: "short",
});

export default async function DocumentDetailPage(
  props: {
    params: Promise<{ documentId: string }>;
    searchParams: Promise<{ notice?: string }>;
  },
) {
  const { documentId } = await props.params;
  const searchParams = await props.searchParams;
  const [document, collections] = await Promise.all([
    getOwnedDocumentOrThrow(documentId),
    listCollectionsForCurrentUser(),
  ]);
  const studyPartnerSession =
    await getLatestDocumentChatSessionForCurrentUser(document.id);
  const notice = getDocumentNotice(searchParams.notice);

  return (
    <div className="space-y-8">
      <div>
        <Link
          href="/documents"
          className="inline-flex h-11 items-center justify-center rounded-full border border-border bg-surface px-5 text-sm font-semibold text-foreground hover:bg-surface-strong"
        >
          Back to documents
        </Link>
      </div>

      <PageIntro
        eyebrow="Document detail"
        title={document.title}
        description="This route holds editable notes, ownership-aware metadata, optional PDF source attachments, saved AI outputs, and grounded study chat tied directly to one document."
      />

      <div className="flex flex-wrap gap-2">
        <Badge tone="neutral">{getDocumentSourceLabel(document)}</Badge>
        <Badge tone={document.storagePath ? "success" : "primary"}>
          {getDocumentIngestionLabel(document.ingestionStatus)}
        </Badge>
        <Badge tone="neutral">
          {getDocumentWordCount(document.content)} words
        </Badge>
      </div>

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

      {document.storagePath ? (
        <Card>
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-muted">
            Source PDF
          </p>
          <CardTitle className="mt-3 text-2xl">
            {document.originalFileName ?? "Attached PDF"}
          </CardTitle>
          <div className="mt-6 overflow-hidden rounded-[24px] border border-border">
            <PdfSelectableViewer
              fileUrl={`/api/uploads/documents/${document.id}/file`}
              title={document.originalFileName ?? "this PDF"}
            />
          </div>
          <p className="mt-3 text-xs text-muted">
            Select text in the PDF to ask about it, the same as a saved summary.
          </p>
          <p className="mt-3 text-xs text-muted">
            Not loading?{" "}
            <a
              href={`/api/uploads/documents/${document.id}/file`}
              target="_blank"
              rel="noreferrer"
              className="font-semibold text-primary"
            >
              Open it in a new tab
            </a>
            .
          </p>
        </Card>
      ) : null}

      <section className="grid gap-6 xl:grid-cols-[0.9fr_1.1fr]">
        <Card className="h-fit">
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-muted">
            Metadata
          </p>
          <CardTitle className="mt-3 text-2xl">Source status and metadata</CardTitle>
          <CardDescription className="mt-3 text-base">
            Manual notes and uploaded PDFs now share a single document record, so
            the study pipeline can stay grounded in one source of truth.
          </CardDescription>

          <div className="mt-6">
            <dl className="grid gap-3 text-sm text-muted">
              <div className="flex items-center justify-between rounded-2xl border border-border bg-background/75 px-4 py-3">
                <dt>Source type</dt>
                <dd className="font-semibold text-foreground">
                  {getDocumentSourceLabel(document)}
                </dd>
              </div>
              <div className="flex items-center justify-between rounded-2xl border border-border bg-background/75 px-4 py-3">
                <dt>Ingestion</dt>
                <dd
                  className={[
                    "font-semibold",
                    document.storagePath
                      ? "text-warning"
                      : "text-success",
                  ].join(" ")}
                >
                  {getDocumentIngestionLabel(document.ingestionStatus)}
                </dd>
              </div>
              <div className="flex items-center justify-between rounded-2xl border border-border bg-background/75 px-4 py-3">
                <dt>Created</dt>
                <dd className="font-semibold text-foreground">
                  {dateFormatter.format(document.createdAt)}
                </dd>
              </div>
              <div className="flex items-center justify-between rounded-2xl border border-border bg-background/75 px-4 py-3">
                <dt>Updated</dt>
                <dd className="font-semibold text-foreground">
                  {dateFormatter.format(document.updatedAt)}
                </dd>
              </div>
              <div className="flex items-center justify-between rounded-2xl border border-border bg-background/75 px-4 py-3">
                <dt>Word count</dt>
                <dd className="font-semibold text-foreground">
                  {getDocumentWordCount(document.content)}
                </dd>
              </div>
              {document.originalFileName ? (
                <div className="flex items-center justify-between gap-4 rounded-2xl border border-border bg-background/75 px-4 py-3">
                  <dt>Attached file</dt>
                  <dd className="text-right font-semibold text-foreground">
                    {document.originalFileName}
                  </dd>
                </div>
              ) : null}
              {document.fileSizeBytes ? (
                <div className="flex items-center justify-between rounded-2xl border border-border bg-background/75 px-4 py-3">
                  <dt>File size</dt>
                  <dd className="font-semibold text-foreground">
                    {formatFileSize(document.fileSizeBytes)}
                  </dd>
                </div>
              ) : null}
            </dl>

            {document.storagePath ? (
              <div className="mt-6 rounded-[24px] border border-primary/15 bg-primary/10 px-4 py-4 text-sm leading-7 text-primary">
                The uploaded PDF is stored and attached to this document record.
                Summary generation can now read from this same pipeline without
                changing the document surface.
              </div>
            ) : null}

            <div className="mt-6 rounded-[24px] border border-warning/15 bg-warning/10 px-4 py-4 text-sm leading-7 text-warning">
              Deleting a document removes it from this workspace immediately.
              Storage-backed PDFs and saved summaries remain tied to this same
              document record, so later study outputs stay grounded in one source.
            </div>

            {document.storagePath ? (
              <div className="mt-5">
                <a
                  href={`/api/uploads/documents/${document.id}/file`}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex h-12 items-center justify-center rounded-full border border-border bg-surface px-6 text-sm font-semibold tracking-[0.02em] text-foreground hover:-translate-y-0.5 hover:bg-surface-strong"
                >
                  Open attached PDF
                </a>
              </div>
            ) : null}

            <div className="mt-5">
              <DeleteDocumentForm documentId={document.id} />
            </div>
          </div>
        </Card>

        <div className="grid gap-6">
          <Card>
            <p className="text-xs font-semibold uppercase tracking-[0.18em] text-muted">
              Source content
            </p>
            <CardTitle className="mt-3 text-2xl">
              Edit notes and source context
            </CardTitle>
            <CardDescription className="mt-3 text-base">
              This is the canonical study record. Manual documents can hold full
              source text here, while uploaded PDFs can accumulate notes alongside
              the stored file used by the study pipeline.
            </CardDescription>

            <div className="mt-6">
              <UpdateDocumentForm document={document} collections={collections} />
            </div>
          </Card>

          <div className="grid gap-6 md:grid-cols-2">
            <Card>
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <p className="text-xs font-semibold uppercase tracking-[0.18em] text-muted">
                    Summary panel
                  </p>
                  <CardTitle className="mt-3 text-2xl">
                    {document.summary ? "Saved AI summary" : "Generate a summary"}
                  </CardTitle>
                  <CardDescription className="mt-3 text-base">
                    {document.summary
                      ? "This summary is persisted on the document and can be reopened or regenerated later."
                      : "Gemini can turn this document into a focused study summary without leaving the detail view."}
                  </CardDescription>
                </div>
                {document.summary ? (
                  <Badge tone="success">Saved</Badge>
                ) : (
                  <Badge tone="primary">Ready to generate</Badge>
                )}
              </div>

              {document.summary ? (
                <div className="mt-6 space-y-5">
                  <div className="flex flex-wrap gap-3 text-xs uppercase tracking-[0.14em] text-muted">
                    <span>Model {document.summary.model}</span>
                    <span>Runs {document.summary.generationCount}</span>
                    <span>
                      Updated {dateFormatter.format(document.summary.updatedAt)}
                    </span>
                  </div>
                  <GenerationProvenance
                    kind="summary"
                    provider={document.summary.provider}
                    degradedGrounding={document.summary.degradedGrounding}
                  />
                  <AskAboutSelection>
                    <div className="rounded-[24px] border border-border bg-background/70 px-5 py-5 text-sm leading-7 text-foreground">
                      <StudyPartnerMarkdown content={document.summary.content} />
                    </div>
                  </AskAboutSelection>
                  <GenerateSummaryForm
                    documentId={document.id}
                    hasSummary={Boolean(document.summary)}
                  />
                </div>
              ) : (
                <div className="mt-6 space-y-4">
                  <div className="rounded-[24px] border border-dashed border-border bg-background/70 px-5 py-6 text-sm leading-7 text-muted">
                    No summary has been generated yet. Use the current notes, attached
                    PDF, or both to create the first saved summary for this document.
                  </div>
                  <GenerateSummaryForm
                    documentId={document.id}
                    hasSummary={Boolean(document.summary)}
                  />
                </div>
              )}
            </Card>
            <PlaceholderPanel
              meta="Flashcards"
              title={
                document.flashcardSet
                  ? "Saved flashcard set"
                  : "Generate flashcards"
              }
              description={
                document.flashcardSet
                  ? "This document already has a persisted flashcard deck that can be reopened on the dedicated review page."
                  : "Turn this document into reusable prompt-answer cards for active recall."
              }
            >
              {document.flashcardSet ? (
                <div className="space-y-5">
                  <div className="flex flex-wrap gap-3 text-xs uppercase tracking-[0.14em] text-muted">
                    <span>{document.flashcardSet.cards.length} cards</span>
                    <span>Runs {document.flashcardSet.generationCount}</span>
                    <span>Model {document.flashcardSet.model}</span>
                    <span>
                      Updated {dateFormatter.format(document.flashcardSet.updatedAt)}
                    </span>
                  </div>
                  <GenerationProvenance
                    kind="flashcards"
                    provider={document.flashcardSet.provider}
                    degradedGrounding={document.flashcardSet.degradedGrounding}
                  />
                  <div className="grid gap-3">
                    {document.flashcardSet.cards.slice(0, 3).map((card) => (
                      <div
                        key={card.id}
                        className="rounded-[22px] border border-border bg-background/70 px-4 py-4"
                      >
                        <p className="text-xs font-semibold uppercase tracking-[0.16em] text-muted">
                          Card {card.position + 1}
                        </p>
                        <p className="mt-2 text-sm font-semibold text-foreground">
                          {card.prompt}
                        </p>
                        <p className="mt-2 text-sm leading-7 text-muted">
                          {card.answer}
                        </p>
                      </div>
                    ))}
                  </div>
                  <div className="flex flex-wrap gap-3">
                    <Link
                      href={`/flashcards?set=${document.flashcardSet.id}`}
                      className="inline-flex h-12 items-center justify-center rounded-full border border-primary bg-primary px-6 text-sm font-semibold text-white hover:bg-primary-strong"
                    >
                      Review flashcards
                    </Link>
                    <GenerateFlashcardsForm
                      documentId={document.id}
                      hasFlashcards={Boolean(document.flashcardSet)}
                    />
                  </div>
                </div>
              ) : (
                <div className="space-y-4">
                  <div className="rounded-[24px] border border-dashed border-border bg-background/70 px-5 py-6 text-sm leading-7 text-muted">
                    No flashcards have been generated yet. Use the current notes,
                    attached PDF, and saved summary to create the first deck.
                  </div>
                  <GenerateFlashcardsForm
                    documentId={document.id}
                    hasFlashcards={Boolean(document.flashcardSet)}
                  />
                </div>
              )}
            </PlaceholderPanel>
          </div>

          <PlaceholderPanel
            meta="Quizzes"
            title={
              document.quizSet ? "Saved quiz set" : "Generate a self-test quiz"
            }
            description={
              document.quizSet
                ? "This document already has a persisted quiz set with scored attempts that can be reopened on the quizzes route."
                : "Turn this document into a scored multiple-choice review without leaving the source context."
            }
          >
            {document.quizSet ? (
              <div className="space-y-5">
                <div className="flex flex-wrap gap-3 text-xs uppercase tracking-[0.14em] text-muted">
                  <span>{document.quizSet.questions.length} questions</span>
                  <span>Runs {document.quizSet.generationCount}</span>
                  <span>Model {document.quizSet.model}</span>
                  <span>
                    Updated {dateFormatter.format(document.quizSet.updatedAt)}
                  </span>
                </div>

                <GenerationProvenance
                  kind="quiz"
                  provider={document.quizSet.provider}
                  degradedGrounding={document.quizSet.degradedGrounding}
                />

                {document.quizSet.attempts[0] ? (
                  <div className="rounded-[22px] border border-success/15 bg-success/10 px-4 py-4 text-sm leading-7 text-success">
                    Latest result: {document.quizSet.attempts[0].correctAnswers}/
                    {document.quizSet.attempts[0].totalQuestions} correct on{" "}
                    {dateFormatter.format(document.quizSet.attempts[0].createdAt)}.
                  </div>
                ) : (
                  <div className="rounded-[22px] border border-dashed border-border bg-background/70 px-4 py-4 text-sm leading-7 text-muted">
                    No quiz attempts have been submitted yet. Generate the quiz
                    and take it on the dedicated review route.
                  </div>
                )}

                <div className="grid gap-3 md:grid-cols-2">
                  {document.quizSet.questions.slice(0, 2).map((question) => (
                    <div
                      key={question.id}
                      className="rounded-[22px] border border-border bg-background/70 px-4 py-4"
                    >
                      <p className="text-xs font-semibold uppercase tracking-[0.16em] text-muted">
                        Question {question.position + 1}
                      </p>
                      <p className="mt-2 text-sm font-semibold leading-7 text-foreground">
                        {question.prompt}
                      </p>
                    </div>
                  ))}
                </div>

                <div className="flex flex-wrap gap-3">
                  <Link
                    href={`/quizzes?set=${document.quizSet.id}`}
                    className="inline-flex h-12 items-center justify-center rounded-full border border-primary bg-primary px-6 text-sm font-semibold text-white hover:bg-primary-strong"
                  >
                    Take quiz
                  </Link>
                  <GenerateQuizForm
                    documentId={document.id}
                    hasQuiz={Boolean(document.quizSet)}
                  />
                </div>
              </div>
            ) : (
              <div className="space-y-4">
                <div className="rounded-[24px] border border-dashed border-border bg-background/70 px-5 py-6 text-sm leading-7 text-muted">
                  No quiz has been generated yet. Use the current notes, attached
                  PDF, and saved summary to create a scored self-test for this
                  document.
                </div>
                <GenerateQuizForm
                  documentId={document.id}
                  hasQuiz={Boolean(document.quizSet)}
                />
              </div>
            )}
          </PlaceholderPanel>

          {/*
            Asking about a document now happens in the floating helper, which
            is already grounded in whatever page you are on. A second chat
            here would be the same conversation in a worse interface.
          */}
          <Card id="study-partner">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <p className="text-xs font-semibold uppercase tracking-[0.18em] text-muted">
                  Study partner
                </p>
                <CardTitle className="mt-3 text-2xl">
                  Ask questions about this document
                </CardTitle>
                <CardDescription className="mt-3 text-base">
                  Use the helper in the bottom-right corner for quick questions
                  while you read. For a longer session you can keep, open the
                  full Study Partner.
                </CardDescription>
              </div>
              <div className="flex flex-wrap gap-2">
                <Badge tone="success">Document-attached mode</Badge>
                <Link
                  href={
                    studyPartnerSession
                      ? `/study-partner?session=${studyPartnerSession.id}`
                      : `/study-partner?documentId=${document.id}`
                  }
                  className="inline-flex h-11 items-center justify-center rounded-full border border-border bg-surface px-5 text-sm font-semibold text-foreground hover:bg-surface-strong"
                >
                  Open full study partner
                </Link>
              </div>
            </div>
          </Card>
        </div>
      </section>
    </div>
  );
}
