import { notFound, permanentRedirect, redirect } from "next/navigation";
import { getOptionalOnboardedAppUser } from "@/src/server/auth/session";
import { missedCardsOffers } from "@/src/features/flashcards/server/missed-questions";
import { QuizzesWorkspace } from "@/src/features/quizzes/ui/quizzes-workspace";
import { withShortSetLine } from "@/src/features/documents/domain/study-set-size";
import { NoticeToast } from "@/src/ui/app/notice-toast";
import { readPreferencesForCurrentUser } from "@/src/features/settings/server/read";
import {
  getQuizNotice,
  listQuizSetPageForCurrentUser,
} from "@/src/features/quizzes/server/quizzes";

/**
 * One quiz, opened by `?set=` — setup, a direct start (`&start=1`), a scored
 * attempt (`&attempt=`), its history or the editor (`&view=`).
 *
 * The quiz library moved to /study. A bare /quizzes is redirected there by
 * next.config.ts; the guard below only covers an empty `?set=`.
 */
export default async function QuizzesPage(props: {
  searchParams: Promise<{
    notice?: string;
    asked?: string;
    set?: string;
    attempt?: string;
    view?: string;
  }>;
}) {
  const searchParams = await props.searchParams;
  const requestedSetId = searchParams.set?.trim();

  if (!requestedSetId) {
    permanentRedirect(
      searchParams.notice
        ? `/study?notice=${encodeURIComponent(searchParams.notice)}`
        : "/study",
    );
  }

  const [quizPage, preferences] = await Promise.all([
    listQuizSetPageForCurrentUser(undefined, requestedSetId),
    readPreferencesForCurrentUser(),
  ]);
  const quizSets = quizPage.items;
  const requestedSet = quizSets.find((set) => set.id === requestedSetId);
  const notice = withShortSetLine(getQuizNotice(searchParams.notice), searchParams, {
    quiz: requestedSet?.questions.length ?? 0,
  });

  if (!requestedSet) {
    // Signed out the list is always empty, so a shared link would 404 for
    // everyone rather than asking them to sign in. Only a signed-in user
    // asking for a set they do not own is genuinely not found.
    if (!(await getOptionalOnboardedAppUser())) {
      redirect(`/login?next=/quizzes?set=${encodeURIComponent(requestedSetId)}`);
    }

    notFound();
  }

  return (
    <>
      <NoticeToast notice={notice} />

      <QuizzesWorkspace
        quizSets={quizSets}
        missedCards={missedCardsOffers(requestedSet)}
        quizDefaults={{
          mode: preferences.defaultQuizMode,
          length: preferences.defaultQuizLength,
          shuffle: preferences.shuffleQuestions,
          revealAnswers: preferences.revealAnswers,
        }}
      />
    </>
  );
}
