import Link from "next/link";
import { FlashcardsWorkspace } from "@/app/_components/flashcards/flashcards-workspace";
import { PageIntro } from "@/app/_components/app/page-intro";
import { EmptyState } from "@/app/_components/ui/empty-state";
import {
  getFlashcardNotice,
  listFlashcardSetsForCurrentUser,
} from "@/app/_lib/flashcards";

export default async function FlashcardsPage(props: {
  searchParams: Promise<{ notice?: string; set?: string }>;
}) {
  const searchParams = await props.searchParams;
  const flashcardSets = await listFlashcardSetsForCurrentUser();
  const notice = getFlashcardNotice(searchParams.notice);

  return (
    <div className="space-y-8">
      <PageIntro
        eyebrow="Flashcards"
        title="A dedicated review surface for saved study cards."
        description="Flashcards now persist per document and reopen here for active recall without leaving the protected workspace."
      />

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

      {flashcardSets.length === 0 ? (
        <EmptyState
          title="No flashcards yet"
          description="Generate flashcards from a document to start a reusable review deck."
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
        <FlashcardsWorkspace flashcardSets={flashcardSets} />
      )}
    </div>
  );
}
