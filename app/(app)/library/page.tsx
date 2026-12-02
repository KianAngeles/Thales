import { AddDocumentDialog } from "@/src/features/documents/ui/add-document-dialog";
import { DocumentsDropZone } from "@/src/features/documents/ui/documents-drop-zone";
import {
  DocumentsLibrary,
  type DocumentLibraryEntry,
} from "@/src/features/documents/ui/documents-library";
import { NoticeToast } from "@/src/ui/app/notice-toast";
import { PageIntro } from "@/src/ui/app/page-intro";
import { listCollectionsForCurrentUser } from "@/src/features/documents/server/collections";
import {
  getDocumentNotice,
  getDocumentPreviewText,
  getDocumentSourceLabel,
  getDocumentStudyState,
  listDocumentPageForCurrentUser,
} from "@/src/features/documents/server/documents";
import { CursorPagination } from "@/src/ui/app/cursor-pagination";

const dateFormatter = new Intl.DateTimeFormat("en-US", {
  dateStyle: "medium",
});

export default async function DocumentsPage(props: {
  searchParams: Promise<{ notice?: string; cursor?: string }>;
}) {
  const searchParams = await props.searchParams;
  const [documentPage, collections] = await Promise.all([
    listDocumentPageForCurrentUser(searchParams.cursor?.trim() || undefined),
    listCollectionsForCurrentUser(),
  ]);
  const documents = documentPage.items;
  const notice = getDocumentNotice(searchParams.notice);

  const entries: DocumentLibraryEntry[] = documents.map((document) => {
    const state = getDocumentStudyState(document);

    return {
      id: document.id,
      title: document.title,
      preview: getDocumentPreviewText(document, 90),
      sourceLabel: getDocumentSourceLabel(document),
      fileName: document.originalFileName,
      isPdf: Boolean(document.storagePath),
      updatedAt: dateFormatter.format(document.updatedAt),
      hasSummary: state.hasSummary,
      flashcardCount: state.flashcardCount,
      quizQuestionCount: state.quizQuestionCount,
      lastScorePercent: state.lastScorePercent,
      needsGeminiToRead: state.needsGeminiToRead,
      completedSteps: state.completedSteps,
      totalSteps: state.totalSteps,
      nextAction: state.nextAction,
      collectionId: document.collectionId,
      collectionName: document.collection?.name ?? null,
    };
  });

  // Counts a student can act on, rather than counts that only describe the
  // shape of the data.
  const needsSummary = entries.filter((entry) => !entry.hasSummary).length;
  const needsCards = entries.filter((entry) => entry.flashcardCount === 0).length;
  const neverQuizzed = entries.filter(
    (entry) => entry.quizQuestionCount > 0 && entry.lastScorePercent === null,
  ).length;
  const needsReview = entries.filter(
    (entry) => entry.lastScorePercent !== null && entry.lastScorePercent < 80,
  ).length;
  const totalFlashcards = entries.reduce(
    (sum, entry) => sum + entry.flashcardCount,
    0,
  );
  const docCountLabel = `${entries.length} doc${entries.length === 1 ? "" : "s"}`;

  // Each tile only turns urgent (stronger label, dot on the note) once there
  // is something to act on — a zero here is a caught-up state, not a metric.
  const highlights: Array<{
    label: string;
    value: number;
    note: string;
    attention: boolean;
  }> = [
    {
      label: "Waiting on a summary",
      value: needsSummary,
      note:
        needsSummary === 0
          ? "All caught up"
          : `${needsSummary} of ${docCountLabel} still need one`,
      attention: needsSummary > 0,
    },
    {
      label: "No flashcards yet",
      value: needsCards,
      note:
        needsCards === 0
          ? `${totalFlashcards} card${totalFlashcards === 1 ? "" : "s"} across ${docCountLabel}`
          : `${needsCards} of ${docCountLabel} still need cards`,
      attention: needsCards > 0,
    },
    neverQuizzed > 0
      ? {
          label: "Quiz ready, not taken",
          value: neverQuizzed,
          note: "waiting on a first attempt",
          attention: true,
        }
      : {
          label: "Scored under 80%",
          value: needsReview,
          note: needsReview === 0 ? "Nothing to review" : "needs review",
          attention: needsReview > 0,
        },
  ];

  return (
    <DocumentsDropZone>
      <div className="space-y-8">
        <div className="flex flex-col gap-5 lg:flex-row lg:items-start lg:justify-between">
          <PageIntro
            eyebrow="Documents"
            title="Everything you're studying, in one place."
            description="Add your lecture notes, readings, and slides here. Each one becomes a summary, a set of flashcards, and a quiz you can practise against."
          />
          <div className="shrink-0 lg:pt-8">
            <AddDocumentDialog collections={collections} />
          </div>
        </div>

        <NoticeToast notice={notice} />

        {entries.length > 0 ? (
          <section className="grid gap-4 sm:grid-cols-3">
            {highlights.map((highlight) => (
              <div
                key={highlight.label}
                className="rounded-[24px] border border-border bg-surface px-5 py-5"
              >
                <p
                  className={[
                    "text-xs font-semibold uppercase tracking-[0.14em]",
                    highlight.attention ? "text-foreground" : "text-muted",
                  ].join(" ")}
                >
                  {highlight.label}
                </p>
                <p className="mt-3 font-serif text-4xl text-foreground">
                  {highlight.value}
                </p>
                <p className="mt-1.5 flex items-center gap-1.5 text-sm leading-6 text-muted">
                  {highlight.attention ? (
                    <span className="size-1.5 shrink-0 rounded-full bg-foreground" />
                  ) : null}
                  {highlight.note}
                </p>
              </div>
            ))}
          </section>
        ) : null}

        <DocumentsLibrary documents={entries} collections={collections} />
        <CursorPagination
          path="/library"
          currentCursor={searchParams.cursor}
          nextCursor={documentPage.nextCursor}
        />
      </div>
    </DocumentsDropZone>
  );
}
