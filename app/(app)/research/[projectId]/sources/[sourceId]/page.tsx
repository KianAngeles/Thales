import Link from "next/link";
import { notFound } from "next/navigation";
import { DocumentExtractionStatus } from "@prisma/client";
import { requireOnboardedAppUser } from "@/src/server/auth/session";
import { readPreferencesForCurrentUser } from "@/src/features/settings/server/read";
import { SCHOLAR_PROVIDER_LABELS } from "@/src/features/research/domain/scholar";
import { isEligibleForAiDetails } from "@/src/features/research/domain/ai-details-eligibility";
import { readCredibility } from "@/src/features/research/domain/credibility";
import {
  cardPredatesEmptyFields,
  cardVersion,
  offersPageLinkReread,
  readSourceCard,
  shownCard,
} from "@/src/features/research/domain/source-card";
import {
  formatAuthorList,
  readAuthors,
} from "@/src/features/research/domain/source-fields";
import { readOwnedProject } from "@/src/features/research/server/projects";
import {
  getSourceCardBlocker,
  readOwnedSource,
} from "@/src/features/research/server/sources";
import { listNotesForSource } from "@/src/features/research/server/notes";
import {
  AccessBadge,
  UnverifiedMetadataBadge,
} from "@/src/features/research/ui/access-badge";
import { CredibilityNotes } from "@/src/features/research/ui/credibility-notes";
import { SourceCardView } from "@/src/features/research/ui/source-card";
import { SourceCardPanel } from "@/src/features/research/ui/source-card-editor";
import { DeleteSourceButton } from "@/src/features/research/ui/delete-source-button";
import { NoteList } from "@/src/features/research/ui/note-list";
import { SourceMetadataForm } from "@/src/features/research/ui/source-metadata-form";
import { TriageControls } from "@/src/features/research/ui/triage-controls";
import { AttachScholarPdf } from "@/src/features/research/ui/attach-scholar-pdf";
import { SourceReader } from "@/src/features/research/ui/source-reader";
import { SourceTextReader } from "@/src/features/research/ui/source-text-reader";
import { sourceCardEstimate } from "@/src/features/research/server/source-card-cost";
import { Card } from "@/src/ui/card";

// One source: the PDF on the left, what we know about it on the right.
//
// The viewer is the same `pdf-selectable-viewer` the document detail page
// uses, so selecting a phrase offers the gesture students already know — and
// here it offers "Save as note" alongside "Ask about this", which is the whole
// reason that widget grew a second action.

function BackIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" className="size-3.5 shrink-0">
      <path
        d="M15 5l-7 7 7 7"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export default async function ResearchSourcePage(props: {
  params: Promise<{ projectId: string; sourceId: string }>;
  searchParams?: Promise<{ upload?: string; note?: string }>;
}) {
  const [{ projectId, sourceId }, appUser, preferences] = await Promise.all([
    props.params,
    requireOnboardedAppUser(),
    readPreferencesForCurrentUser(),
  ]);

  const [project, source] = await Promise.all([
    readOwnedProject(appUser.id, projectId),
    readOwnedSource(appUser.id, sourceId),
  ]);

  // Both checks, and the same answer for either miss: a 403 on the second
  // would confirm the source id exists.
  if (!project || !source || source.projectId !== projectId) {
    notFound();
  }

  const [notes, search] = await Promise.all([listNotesForSource(appUser.id, sourceId), props.searchParams]);
  const card = readSourceCard(source.sourceCard);
  // Named fields only: the editor is a client component.
  const pageSource = {
    metadataVerified: source.metadataVerified,
    pages: source.pages,
    cardEditedAt: source.cardEditedAt,
  };
  const authors = formatAuthorList(readAuthors(source.authors));
  const blocker = getSourceCardBlocker(source);
  const extraction = source.document?.extractionStatus ?? null;
  const canReadPdfDirectly =
    Boolean(source.documentId) &&
    (extraction === DocumentExtractionStatus.INSUFFICIENT ||
      extraction === DocumentExtractionStatus.FAILED);

  // Cards from before page links: offered a deliberate, quoted re-read.
  const offersReread = offersPageLinkReread(card && source.sourceCard, {
    extractionReady: extraction === DocumentExtractionStatus.READY,
    hasText: Boolean(source.document?.extractedText),
  });

  // Europe PMC full text is stored as text with no file: show it as text.
  const hasFile = Boolean(source.document?.storagePath);
  const fileUrl = source.documentId && hasFile
    ? `/api/uploads/documents/${source.documentId}/file`
    : null;
  const readableText = source.documentId && !hasFile && extraction === DocumentExtractionStatus.READY
    ? source.document?.extractedText ?? null
    : null;

  const observations = readCredibility({
    year: source.year,
    publication: source.publication,
    publisher: source.publisher,
    doi: source.doi,
    url: source.url,
    origin: source.origin,
    sample: card ? shownCard(card, source.cardEditedAt).method.sample : null,
  });

  return (
    <div className="mx-auto w-full max-w-[1200px] space-y-6">
      <div className="space-y-3">
        <Link
          href={`/research/${projectId}?panel=sources`}
          className="inline-flex items-center gap-1 text-meta text-faint transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <BackIcon />
          {project.title}
        </Link>

        <div className="space-y-2">
          <h1 className="text-wrap-balance text-title font-semibold text-foreground">
            {source.title}
          </h1>

          <p className="text-ui text-muted">
            {[authors, source.year ? String(source.year) : null, source.publication]
              .filter((entry): entry is string => Boolean(entry))
              .join(" · ") || "No citation details yet"}
          </p>

          {!source.metadataVerified ? <UnverifiedMetadataBadge /> : null}
          {source.externalSource && source.externalFetchedAt ? (
            <p className="text-meta text-faint">Imported from {SCHOLAR_PROVIDER_LABELS[source.externalSource] ?? source.externalSource}
              {" on " + source.externalFetchedAt.toISOString().slice(0, 10)}.</p>
          ) : null}

        </div>
      </div>

      <div className="grid grid-cols-[minmax(0,1fr)] gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,26rem)]">
        <div className="space-y-6">
          {!project.archivedAt && source.access !== "FULL_TEXT" ? (
            <Card tone="quiet"><AttachScholarPdf projectId={projectId} sourceId={sourceId} expanded={search?.upload === "1"} /></Card>
          ) : null}
          {fileUrl ? (
            <Card id="source-reader" tone="quiet" className="scroll-mt-6 overflow-hidden p-0">
              <SourceReader
                projectId={projectId}
                sourceId={sourceId}
                fileUrl={fileUrl}
                title={source.title}
                askAboutSelection={preferences.askAboutSelection}
              />
            </Card>
          ) : readableText ? (
            <Card id="source-reader" tone="quiet" className="scroll-mt-6 overflow-hidden p-0">
              <SourceTextReader projectId={projectId} sourceId={sourceId} text={readableText} />
            </Card>
          ) : (
            <Card tone="quiet">
              <p className="text-ui leading-7 text-muted">
                You can cite this source and keep notes against it. Attach a readable PDF to use it in synthesis.
              </p>
            </Card>
          )}
        </div>

        <div className="space-y-6">
          {/* The citation first: it is the thing the badge in the header
              says nobody has checked, and until this form existed there was
              nowhere to go and check it. */}
          <Card id="source-metadata" tone="quiet" className="scroll-mt-6">
            <SourceMetadataForm
              projectId={projectId}
              sourceId={source.id}
              canFillWithAi={
                !project.archivedAt &&
                isEligibleForAiDetails({
                  metadataVerified: source.metadataVerified,
                  year: source.year,
                  doi: source.doi,
                  authors: source.authors,
                  hasReadableText:
                    extraction === DocumentExtractionStatus.READY &&
                    Boolean(source.document?.extractedText?.trim()),
                })
              }
              metadata={{
                title: source.title,
                authors: readAuthors(source.authors),
                year: source.year,
                publication: source.publication,
                doi: source.doi,
                url: source.url,
                publisher: source.publisher,
                volume: source.volume,
                issue: source.issue,
                pages: source.pages,
                abstract: source.abstract,
                metadataVerified: source.metadataVerified,
              }}
            />
          </Card>

          <Card tone="quiet" className="space-y-5">
            <AccessBadge tier={source.access} withMeaning />
            <CredibilityNotes observations={observations} />
          </Card>

          <Card id="source-triage" tone="quiet" className="scroll-mt-6">
            <TriageControls
              sourceId={source.id}
              state={source.state}
              relevance={source.relevance}
              exclusionReason={source.exclusionReason}
            />
          </Card>

          <Card id="source-card" tone="quiet" className="scroll-mt-6">
            <SourceCardPanel
              sourceId={source.id}
              card={card}
              cardVersion={cardVersion(source)}
              pageSource={pageSource}
              blocker={blocker}
              canReadPdfDirectly={canReadPdfDirectly}
              cardCredits={sourceCardEstimate().credits}
              offersReread={offersReread}
              cardEdited={source.cardEditedAt !== null}
            >
              {card ? (
                <SourceCardView
                  card={card}
                  pageSource={pageSource}
                  provider={source.cardProvider}
                  degradedGrounding={source.cardDegradedGrounding}
                  partialRead={source.cardPartialRead}
                  generatedAt={source.cardGeneratedAt}
                  editedAt={source.cardEditedAt}
                  predatesEmptyFields={cardPredatesEmptyFields(
                    source.sourceCard,
                    source.cardEditedAt,
                  )}
                />
              ) : (
                <p className="text-ui leading-7 text-muted">
                  No card yet. A card is one structured read of this paper —
                  objective, method, findings with page anchors, and what it
                  does for your question — and it is what a synthesis later
                  reasons over instead of the PDF.
                </p>
              )}
            </SourceCardPanel>
          </Card>

          <Card id="source-notes" tone="quiet" className="scroll-mt-6">
            <NoteList
              addOnOpen={search?.note === "1"}
              projectId={projectId}
              sourceId={source.id}
              notes={notes}
              emptyMessage="Nothing yet. Select text in the PDF and choose “Save as note”, or write one here."
            />
          </Card>

          <Card tone="quiet" className="space-y-3">
            <h3 className="text-label font-medium text-faint">
              Remove
            </h3>
            <DeleteSourceButton
              projectId={projectId}
              sourceId={source.id}
              title={source.title}
              noteCount={notes.length}
            />
          </Card>
        </div>
      </div>
    </div>
  );
}
