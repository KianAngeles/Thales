import type { SVGProps } from "react";
import { DocumentIngestionStatus } from "@prisma/client";
import Link from "next/link";
import { redirect } from "next/navigation";
import { AskAboutSelection } from "@/src/features/study-partner/ui/widget/ask-about-selection";
import { DeleteDocumentForm } from "@/src/features/documents/ui/delete-document-form";
import { GenerateFlashcardsForm } from "@/src/features/documents/ui/generate-flashcards-form";
import { GenerateQuizForm } from "@/src/features/documents/ui/generate-quiz-form";
import { GenerateSummaryForm } from "@/src/features/documents/ui/generate-summary-form";
import { GenerationProvenance } from "@/src/features/documents/ui/generation-provenance";
import { SummaryEditor } from "@/src/features/documents/ui/summary-editor";
import { PdfSelectableViewer } from "@/src/features/documents/ui/pdf-selectable-viewer-lazy";
import { UpdateDocumentForm } from "@/src/features/documents/ui/update-document-form";
import { NoticeToast } from "@/src/ui/app/notice-toast";
import { PageIntro } from "@/src/ui/app/page-intro";
import { StudyPartnerMarkdown } from "@/src/features/study-partner/ui/study-partner-message-thread";
import { Badge } from "@/src/ui/badge";
import { buttonVariants } from "@/src/ui/button";
import { Card, CardDescription, CardTitle } from "@/src/ui/card";
import { getOptionalOnboardedAppUser } from "@/src/server/auth/session";
import { readPreferencesForCurrentUser } from "@/src/features/settings/server/read";
import { listCollectionsForCurrentUser } from "@/src/features/documents/server/collections";
import {
  getDocumentIngestionLabel,
  getDocumentNotice,
  getDocumentSourceLabel,
  getDocumentWordCount,
  getOwnedDocumentOrThrow,
} from "@/src/features/documents/server/documents";
import { getLatestDocumentChatSessionForCurrentUser } from "@/src/features/study-partner/server/sessions";
import { formatFileSize } from "@/src/lib/storage/documents";

const dateFormatter = new Intl.DateTimeFormat("en-US", {
  dateStyle: "medium",
  timeStyle: "short",
});

function ArrowLeftIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" {...props}>
      <path
        d="M19 12H5m0 0 6-6m-6 6 6 6"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function StatTile({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-[20px] border border-border bg-background/75 px-4 py-3.5">
      <p className="text-xs font-semibold uppercase tracking-[0.16em] text-muted">
        {label}
      </p>
      <p className="mt-2 truncate text-sm font-semibold text-foreground">
        {value}
      </p>
    </div>
  );
}

function SectionDivider({ label }: { label: string }) {
  return (
    <div className="flex items-center gap-3">
      <Badge tone="primary">{label}</Badge>
      <span className="h-px flex-1 bg-border" />
    </div>
  );
}

export default async function DocumentDetailPage(
  props: {
    params: Promise<{ documentId: string }>;
    searchParams: Promise<{ notice?: string }>;
  },
) {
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
  const isIngestionReady =
    document.ingestionStatus !== DocumentIngestionStatus.PENDING;
  const studyPartnerHref = studyPartnerSession
    ? `/study-partner?session=${studyPartnerSession.id}`
    : `/study-partner?documentId=${document.id}`;

  return (
    <div className="space-y-8 sm:space-y-10">
      <Link
        href="/documents"
        className="inline-flex items-center gap-2 text-sm font-semibold text-muted transition hover:text-foreground"
      >
        <ArrowLeftIcon className="size-4" />
        Back to documents
      </Link>

      <div className="flex flex-col gap-6 lg:flex-row lg:items-start lg:justify-between">
        <div className="space-y-5">
          <PageIntro
            eyebrow="Document detail"
            title={document.title}
            description="Editable notes, saved AI outputs, and grounded study chat, all tied to this one source."
          />
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone="neutral">{getDocumentSourceLabel(document)}</Badge>
            <Badge tone={isIngestionReady ? "success" : "warning"}>
              {getDocumentIngestionLabel(document.ingestionStatus)}
            </Badge>
            <Badge tone="neutral">
              {getDocumentWordCount(document.content)} words
            </Badge>
            <span className="text-xs uppercase tracking-[0.16em] text-muted">
              Updated {dateFormatter.format(document.updatedAt)}
            </span>
          </div>
        </div>

        <div className="flex shrink-0 flex-wrap gap-3 lg:pt-8">
          {document.storagePath ? (
            <a
              href={`/api/uploads/documents/${document.id}/file`}
              target="_blank"
              rel="noreferrer"
              className={buttonVariants({ variant: "secondary", size: "lg" })}
            >
              Open attached PDF
            </a>
          ) : null}
          <Link
            href={studyPartnerHref}
            className={buttonVariants({ variant: "primary", size: "lg" })}
          >
            Ask about this document
          </Link>
        </div>
      </div>

      <NoticeToast notice={notice} />

      <section
        className={[
          "grid gap-6",
          document.storagePath ? "xl:grid-cols-[1.15fr_0.85fr]" : "",
        ].join(" ")}
      >
        {document.storagePath ? (
          <Card className="h-fit p-0 overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-3 px-6 pt-6">
              <div>
                <p className="text-xs font-semibold uppercase tracking-[0.18em] text-muted">
                  Source PDF
                </p>
                <CardTitle className="mt-2 text-xl">
                  {document.originalFileName ?? "Attached PDF"}
                </CardTitle>
              </div>
              <a
                href={`/api/uploads/documents/${document.id}/file`}
                target="_blank"
                rel="noreferrer"
                className="text-sm font-semibold text-primary transition hover:text-primary-strong"
              >
                Open in new tab
              </a>
            </div>
            <div className="mt-5 overflow-hidden border-y border-border">
              <PdfSelectableViewer
                fileUrl={`/api/uploads/documents/${document.id}/file`}
                title={document.originalFileName ?? "this PDF"}
                askAboutSelection={preferences.askAboutSelection}
              />
            </div>
            {/* Dropped rather than left standing when the shortcut is off:
                it describes an affordance that is no longer there. */}
            {preferences.askAboutSelection ? (
              <p className="px-6 py-4 text-xs text-muted">
                Select text in the PDF to ask about it, the same as a saved
                summary.
              </p>
            ) : null}
          </Card>
        ) : null}

        <Card className="h-fit">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <p className="text-xs font-semibold uppercase tracking-[0.18em] text-muted">
                Details
              </p>
              <CardTitle className="mt-2 text-xl">
                Source status and metadata
              </CardTitle>
            </div>
          </div>
          <CardDescription className="mt-3">
            Manual notes and uploaded PDFs share a single document record, so
            the study pipeline stays grounded in one source of truth.
          </CardDescription>

          <div className="mt-5 grid grid-cols-2 gap-3">
            <StatTile
              label="Source type"
              value={getDocumentSourceLabel(document)}
            />
            <StatTile
              label="Ingestion"
              value={getDocumentIngestionLabel(document.ingestionStatus)}
            />
            <StatTile label="Created" value={dateFormatter.format(document.createdAt)} />
            <StatTile label="Updated" value={dateFormatter.format(document.updatedAt)} />
            <StatTile
              label="Word count"
              value={String(getDocumentWordCount(document.content))}
            />
            {document.fileSizeBytes ? (
              <StatTile
                label="File size"
                value={formatFileSize(document.fileSizeBytes)}
              />
            ) : null}
            {document.originalFileName ? (
              <div className="col-span-2 rounded-[20px] border border-border bg-background/75 px-4 py-3.5">
                <p className="text-xs font-semibold uppercase tracking-[0.16em] text-muted">
                  Attached file
                </p>
                <p className="mt-2 truncate text-sm font-semibold text-foreground">
                  {document.originalFileName}
                </p>
              </div>
            ) : null}
          </div>

          {document.storagePath ? (
            <div className="mt-5 rounded-[20px] border border-primary/15 bg-primary/10 px-4 py-3.5 text-sm leading-6 text-primary">
              The uploaded PDF is stored and attached to this document, so
              generation can read from it directly.
            </div>
          ) : null}
        </Card>
      </section>

      <Card>
        <p className="text-xs font-semibold uppercase tracking-[0.18em] text-muted">
          Source content
        </p>
        <CardTitle className="mt-2 text-2xl">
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

      <SectionDivider label="Study outputs" />

      <div className="grid gap-6 md:grid-cols-2">
        <Card>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <p className="text-xs font-semibold uppercase tracking-[0.18em] text-muted">
                Summary
              </p>
              <CardTitle className="mt-2 text-xl">
                {document.summary ? "Saved AI summary" : "Generate a summary"}
              </CardTitle>
              <CardDescription className="mt-2">
                {document.summary
                  ? "Persisted on the document. Reopen or regenerate any time."
                  : "Gemini can turn this document into a focused study summary."}
              </CardDescription>
            </div>
            {document.summary ? (
              <Badge tone="success">Saved</Badge>
            ) : (
              <Badge tone="primary">Ready</Badge>
            )}
          </div>

          {document.summary ? (
            <div className="mt-5 space-y-4">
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
              <SummaryEditor
                documentId={document.id}
                content={document.summary.content}
                editedAt={document.summary.editedAt}
              >
                <AskAboutSelection enabled={preferences.askAboutSelection}>
                  <div className="rounded-[22px] border border-border bg-background/70 px-5 py-5 text-sm leading-7 text-foreground">
                    <StudyPartnerMarkdown content={document.summary.content} />
                  </div>
                </AskAboutSelection>
              </SummaryEditor>
              <GenerateSummaryForm
                documentId={document.id}
                hasSummary={Boolean(document.summary)}
              />
            </div>
          ) : (
            <div className="mt-5 space-y-4">
              <div className="rounded-[22px] border border-dashed border-border bg-background/70 px-5 py-6 text-sm leading-7 text-muted">
                No summary has been generated yet. Use the current notes,
                attached PDF, or both to create the first saved summary.
              </div>
              <GenerateSummaryForm
                documentId={document.id}
                hasSummary={Boolean(document.summary)}
              />
            </div>
          )}
        </Card>

        <Card>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <p className="text-xs font-semibold uppercase tracking-[0.18em] text-muted">
                Flashcards
              </p>
              <CardTitle className="mt-2 text-xl">
                {document.flashcardSet
                  ? "Saved flashcard set"
                  : "Generate flashcards"}
              </CardTitle>
              <CardDescription className="mt-2">
                {document.flashcardSet
                  ? "Reopen the full deck on the dedicated review page."
                  : "Turn this document into prompt-answer cards for recall."}
              </CardDescription>
            </div>
            {document.flashcardSet ? (
              <Badge tone="success">Saved</Badge>
            ) : (
              <Badge tone="primary">Ready</Badge>
            )}
          </div>

          {document.flashcardSet ? (
            <div className="mt-5 space-y-4">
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
                    className="rounded-[18px] border border-border bg-background/70 px-4 py-4"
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
                  className={buttonVariants({ variant: "primary", size: "md" })}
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
            <div className="mt-5 space-y-4">
              <div className="rounded-[22px] border border-dashed border-border bg-background/70 px-5 py-6 text-sm leading-7 text-muted">
                No flashcards have been generated yet. Use the current notes,
                attached PDF, and saved summary to create the first deck.
              </div>
              <GenerateFlashcardsForm
                documentId={document.id}
                hasFlashcards={Boolean(document.flashcardSet)}
              />
            </div>
          )}
        </Card>
      </div>

      <Card>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.18em] text-muted">
              Quizzes
            </p>
            <CardTitle className="mt-2 text-xl">
              {document.quizSet ? "Saved quiz set" : "Generate a self-test quiz"}
            </CardTitle>
            <CardDescription className="mt-2">
              {document.quizSet
                ? "Reopen this scored quiz set on the quizzes route."
                : "Turn this document into a scored multiple-choice review."}
            </CardDescription>
          </div>
          {document.quizSet ? (
            <Badge tone="success">Saved</Badge>
          ) : (
            <Badge tone="primary">Ready</Badge>
          )}
        </div>

        {document.quizSet ? (
          <div className="mt-5 space-y-4">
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
              // Same rule as the quiz surface, so the two pages cannot
              // disagree about whether the key still needs checking.
              checkedByUser={
                document.quizSet.questions.length > 0 &&
                document.quizSet.questions.every((question) => question.editedAt)
              }
            />

            {document.quizSet.attempts[0] ? (
              <div className="rounded-[18px] border border-success/15 bg-success/10 px-4 py-4 text-sm leading-7 text-success">
                Latest result: {document.quizSet.attempts[0].correctAnswers}/
                {document.quizSet.attempts[0].totalQuestions} correct on{" "}
                {dateFormatter.format(document.quizSet.attempts[0].createdAt)}.
              </div>
            ) : (
              <div className="rounded-[18px] border border-dashed border-border bg-background/70 px-4 py-4 text-sm leading-7 text-muted">
                No quiz attempts have been submitted yet. Generate the quiz
                and take it on the dedicated review route.
              </div>
            )}

            <div className="grid gap-3 md:grid-cols-2">
              {document.quizSet.questions.slice(0, 2).map((question) => (
                <div
                  key={question.id}
                  className="rounded-[18px] border border-border bg-background/70 px-4 py-4"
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
                className={buttonVariants({ variant: "primary", size: "md" })}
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
          <div className="mt-5 space-y-4">
            <div className="rounded-[22px] border border-dashed border-border bg-background/70 px-5 py-6 text-sm leading-7 text-muted">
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
      </Card>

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
            <CardTitle className="mt-2 text-xl">
              Ask questions about this document
            </CardTitle>
            <CardDescription className="mt-2">
              Use the helper in the bottom-right corner for quick questions
              while you read. For a longer session you can keep, open the
              full Study Partner.
            </CardDescription>
          </div>
          <div className="flex flex-wrap items-start gap-2">
            <Badge tone="success">Document-attached mode</Badge>
            <Link
              href={studyPartnerHref}
              className={buttonVariants({ variant: "secondary", size: "md" })}
            >
              Open full study partner
            </Link>
          </div>
        </div>
      </Card>

      <div className="rounded-[28px] border border-error/20 bg-error/[0.04] px-6 py-6 sm:px-8 sm:py-7">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <p className="text-sm font-semibold text-error">Danger zone</p>
            <p className="mt-1.5 max-w-xl text-sm leading-6 text-muted">
              Deleting a document removes it from this workspace immediately.
              Storage-backed PDFs and saved summaries stay tied to this same
              record, so this action can&apos;t be undone.
            </p>
          </div>
          <DeleteDocumentForm documentId={document.id} />
        </div>
      </div>
    </div>
  );
}
