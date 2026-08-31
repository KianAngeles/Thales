import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { getOptionalOnboardedAppUser } from "@/src/server/auth/session";
import { QuizzesWorkspace } from "@/src/features/quizzes/ui/quizzes-workspace";
import { NoticeToast } from "@/src/ui/app/notice-toast";
import { PageIntro } from "@/src/ui/app/page-intro";
import { EmptyState } from "@/src/ui/empty-state";
import { readPreferencesForCurrentUser } from "@/src/features/settings/server/read";
import {
  getQuizNotice,
  listQuizSetSnapshotsForCurrentUser,
} from "@/src/features/quizzes/server/quizzes";
import { getWeakSpotCountForCurrentUser } from "@/src/features/quizzes/server/weak-spots";

export default async function QuizzesPage(props: {
  searchParams: Promise<{ notice?: string; set?: string; attempt?: string }>;
}) {
  const searchParams = await props.searchParams;
  const [quizSets, weakSpotCount, preferences] = await Promise.all([
    listQuizSetSnapshotsForCurrentUser(),
    getWeakSpotCountForCurrentUser(),
    readPreferencesForCurrentUser(),
  ]);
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

  return (
    <div className="space-y-8">
      <PageIntro
        eyebrow="Quizzes"
        title="A dedicated review surface for scored self-tests."
        description="Quizzes persist per document or across a whole collection, save scored attempts, and reopen here for focused multiple-choice review."
      />

      <NoticeToast notice={notice} />

      {/*
        The dashboard banner disappears once the count hits zero, so this is
        the durable way back into the page.
      */}
      {weakSpotCount > 0 ? (
        <div className="flex flex-wrap items-center justify-between gap-4 rounded-[24px] border border-warning/30 bg-warning/10 px-5 py-4">
          <p className="text-sm leading-7 text-foreground">
            <span className="font-semibold">
              {weakSpotCount} {weakSpotCount === 1 ? "question" : "questions"}
            </span>{" "}
            you missed on your latest attempts.
          </p>
          <Link
            href="/quizzes/weak-spots"
            className="inline-flex h-10 shrink-0 items-center justify-center rounded-full border border-primary bg-primary px-4 text-sm font-semibold text-white hover:bg-primary-strong"
          >
            Review weak spots
          </Link>
        </div>
      ) : null}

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
        <QuizzesWorkspace
          quizSets={quizSets}
          quizDefaults={{
            mode: preferences.defaultQuizMode,
            length: preferences.defaultQuizLength,
            shuffle: preferences.shuffleQuestions,
            revealAnswers: preferences.revealAnswers,
          }}
        />
      )}
    </div>
  );
}
