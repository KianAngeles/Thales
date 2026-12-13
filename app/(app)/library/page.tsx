import { AddDocumentDialog } from "@/src/features/documents/ui/add-document-dialog";
import { DocumentsDropZone } from "@/src/features/documents/ui/documents-drop-zone";
import {
  DocumentsLibrary,
  type DocumentLibraryEntry,
} from "@/src/features/documents/ui/documents-library";
import { NoticeToast } from "@/src/ui/app/notice-toast";
import { listCollectionsForCurrentUser } from "@/src/features/documents/server/collections";
import {
  getDocumentNotice,
  getDocumentStudyState,
  listDocumentPageForCurrentUser,
} from "@/src/features/documents/server/documents";
import {
  getDocumentStudyFacts,
  getResearchUseCounts,
  getLibraryTotalsForCurrentUser,
} from "@/src/features/documents/server/library";
import { formatShortDate } from "@/src/features/dashboard/domain/continue";
import { getOptionalOnboardedAppUser } from "@/src/server/auth/session";
import { resolveTimeZone } from "@/src/lib/time/zone";
import { CursorPagination } from "@/src/ui/app/cursor-pagination";

export default async function LibraryPage(props: {
  searchParams: Promise<{ notice?: string; cursor?: string; collection?: string }>;
}) {
  const searchParams = await props.searchParams;
  const [documentPage, collections, totals, appUser] = await Promise.all([
    listDocumentPageForCurrentUser(searchParams.cursor?.trim() || undefined),
    listCollectionsForCurrentUser(),
    getLibraryTotalsForCurrentUser(),
    getOptionalOnboardedAppUser(),
  ]);
  const documents = documentPage.items;
  const [facts, researchUse] = appUser
    ? await Promise.all([
        getDocumentStudyFacts(appUser.id, documents),
        getResearchUseCounts(
          appUser.id,
          documents.map((document) => document.id),
        ),
      ])
    : [new Map(), new Map<string, number>()];
  const timeZone = resolveTimeZone(appUser?.timeZone);
  const now = new Date();
  const notice = getDocumentNotice(searchParams.notice);

  const entries: DocumentLibraryEntry[] = documents.map((document) => {
    const state = getDocumentStudyState(document);
    const fact = facts.get(document.id);

    return {
      id: document.id,
      title: document.title,
      fileName: document.originalFileName,
      isPdf: Boolean(document.storagePath),
      hasSummary: state.hasSummary,
      flashcardCount: state.flashcardCount,
      quizQuestionCount: state.quizQuestionCount,
      flashcardSetId: document.flashcardSet?.id ?? null,
      quizSetId: document.quizSet?.id ?? null,
      needsGeminiToRead: state.needsGeminiToRead,
      collectionId: document.collectionId,
      collectionName: document.collection?.name ?? null,
      masteredCount: fact?.masteredCount ?? 0,
      bestScorePercent: fact?.bestScorePercent ?? null,
      attemptCount: fact?.attemptCount ?? 0,
      lastStudied: fact?.lastStudiedAt ? formatShortDate(fact.lastStudiedAt, timeZone, now) : null,
      updated: formatShortDate(document.updatedAt, timeZone, now),
      chats: fact?.chats ?? [],
      researchUseCount: researchUse.get(document.id) ?? 0,
    };
  });

  // Only numbers the app actually has. Pages would lead the strip in the
  // design, but no page count is stored, so that cell is left out rather
  // than estimated.
  const strip = [
    {
      label: "Fully set up for study",
      value: `${totals.readyCount} of ${totals.documentCount}`,
    },
    { label: "Flashcards made", value: String(totals.flashcardCount) },
    {
      label: "Last studied",
      value: totals.lastStudiedAt ? formatShortDate(totals.lastStudiedAt, timeZone, now) : "Not yet",
    },
  ];

  return (
    <DocumentsDropZone>
      <NoticeToast notice={notice} />
      <DocumentsLibrary
        documents={entries}
        collections={collections}
        userId={appUser?.id ?? null}
        initialCollection={searchParams.collection?.trim() || "all"}
        header={
          <div className="flex flex-wrap items-center justify-between gap-3 sm:h-8">
            <div className="flex items-baseline gap-2.5">
              <h1 className="text-title font-semibold tracking-[-0.01em] text-foreground">Library</h1>
              <span className="font-mono text-meta text-faint">
                {totals.documentCount} {totals.documentCount === 1 ? "document" : "documents"}
              </span>
            </div>
            <AddDocumentDialog collections={collections} />
          </div>
        }
        strip={
          totals.documentCount > 0 ? (
            <dl className="grid grid-cols-3 rounded-panel border border-border">
              {strip.map((cell, index) => (
                <div
                  key={cell.label}
                  className={[
                    "flex min-w-0 flex-col-reverse gap-0.5 px-3 py-3 sm:px-3.5",
                    index > 0 ? "border-l border-border" : "",
                  ].join(" ")}
                >
                  <dt className="text-label text-faint">{cell.label}</dt>
                  <dd className="font-mono text-[16px] text-foreground sm:text-[18px]">{cell.value}</dd>
                </div>
              ))}
            </dl>
          ) : null
        }
        footer={
          <CursorPagination
            path="/library"
            currentCursor={searchParams.cursor}
            nextCursor={documentPage.nextCursor}
          />
        }
      />
    </DocumentsDropZone>
  );
}
