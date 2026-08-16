import Link from "next/link";
import { notFound } from "next/navigation";
import { QuizzesWorkspace } from "@/app/_components/quizzes/quizzes-workspace";
import { NoticeToast } from "@/app/_components/app/notice-toast";
import { PageIntro } from "@/app/_components/app/page-intro";
import { EmptyState } from "@/app/_components/ui/empty-state";
import {
  getQuizNotice,
  listQuizSetSnapshotsForCurrentUser,
} from "@/app/_lib/quizzes";

export default async function QuizzesPage(props: {
  searchParams: Promise<{ notice?: string; set?: string; attempt?: string }>;
}) {
  const searchParams = await props.searchParams;
  const quizSets = await listQuizSetSnapshotsForCurrentUser();
  const notice = getQuizNotice(searchParams.notice);
  const requestedSetId = searchParams.set?.trim();
  if (requestedSetId && !quizSets.some((set) => set.id === requestedSetId)) {
    notFound();
  }

  return (
    <div className="space-y-8">
      <PageIntro
        eyebrow="Quizzes"
        title="A dedicated review surface for scored self-tests."
        description="Quizzes persist per document or across a whole collection, save scored attempts, and reopen here for focused multiple-choice review."
      />

      <NoticeToast notice={notice} />

      {quizSets.length === 0 ? (
        <EmptyState
          title="No quizzes yet"
          description="Generate a quiz from a document to start a saved self-test workflow."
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
        <QuizzesWorkspace quizSets={quizSets} />
      )}
    </div>
  );
}
