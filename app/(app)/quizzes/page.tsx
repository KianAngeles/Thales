import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { getOptionalOnboardedAppUser } from "@/src/server/auth/session";
import { QuizzesWorkspace } from "@/src/features/quizzes/ui/quizzes-workspace";
import { NoticeToast } from "@/src/ui/app/notice-toast";
import { PageIntro } from "@/src/ui/app/page-intro";
import { EmptyState } from "@/src/ui/empty-state";
import { buttonVariants } from "@/src/ui/button";
import { ChecklistIcon } from "@/src/ui/icons";
import { readPreferencesForCurrentUser } from "@/src/features/settings/server/read";
import {
  getQuizNotice,
  listQuizSetPageForCurrentUser,
} from "@/src/features/quizzes/server/quizzes";
import { CursorPagination } from "@/src/ui/app/cursor-pagination";
import { getWeakSpotCountForCurrentUser } from "@/src/features/quizzes/server/weak-spots";

export default async function QuizzesPage(props: {
  searchParams: Promise<{
    notice?: string;
    set?: string;
    attempt?: string;
    view?: string;
    cursor?: string;
  }>;
}) {
  const searchParams = await props.searchParams;
  const [quizPage, weakSpotCount, preferences] = await Promise.all([
    listQuizSetPageForCurrentUser(
      searchParams.cursor?.trim() || undefined,
      searchParams.set?.trim() || undefined,
    ),
    getWeakSpotCountForCurrentUser(),
    readPreferencesForCurrentUser(),
  ]);
  const quizSets = quizPage.items;
  const notice = getQuizNotice(searchParams.notice);
  const requestedSetId = searchParams.set?.trim();
  if (requestedSetId && !quizSets.some((set) => set.id === requestedSetId)) {
    // Signed out the list is always empty, so a shared link would 404 for
    // everyone rather than asking them to sign in. Only a signed-in user
    // asking for a set they do not own is genuinely not found.
    if (!(await getOptionalOnboardedAppUser())) {
      redirect(`/login?next=/quizzes?set=${encodeURIComponent(requestedSetId)}`);
    }

    notFound();
  }

  // The empty case keeps its own hero: the workspace's library view carries
  // one, but with nothing to list there is no library to head.
  if (quizSets.length === 0) {
    return (
      <div className="space-y-8">
        <PageIntro
          eyebrow="Quizzes"
          title="A dedicated review surface for scored self-tests."
          description="Quizzes persist per document or across a whole collection, save scored attempts, and reopen here for focused multiple-choice review."
        />

        <NoticeToast notice={notice} />

        <EmptyState
          icon={<ChecklistIcon className="size-6" />}
          title="No quizzes yet"
          description="Open a document and generate a quiz, or build one across a whole collection. It will be saved here with every attempt."
          action={
            <Link href="/documents" className={buttonVariants()}>
              Go to documents
            </Link>
          }
        />
      </div>
    );
  }

  return (
    <div className="space-y-8">
      <NoticeToast notice={notice} />

      <QuizzesWorkspace
        quizSets={quizSets}
        weakSpotCount={weakSpotCount}
        quizDefaults={{
          mode: preferences.defaultQuizMode,
          length: preferences.defaultQuizLength,
          shuffle: preferences.shuffleQuestions,
          revealAnswers: preferences.revealAnswers,
        }}
      />
      <CursorPagination
        path="/quizzes"
        currentCursor={searchParams.cursor}
        nextCursor={quizPage.nextCursor}
      />
    </div>
  );
}
