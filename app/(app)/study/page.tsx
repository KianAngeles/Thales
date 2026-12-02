import { NoticeToast } from "@/src/ui/app/notice-toast";
import { getFlashcardNotice } from "@/src/features/flashcards/server/flashcards";
import { getQuizNotice } from "@/src/features/quizzes/server/quizzes";
import { FlashcardsLibrarySection } from "@/src/features/flashcards/ui/flashcards-library-section";
import { QuizzesLibrarySection } from "@/src/features/quizzes/ui/quizzes-library-section";

/**
 * Study: flashcards and quizzes on one page.
 *
 * Interim layout for the Graphite navigation — the two existing libraries one
 * above the other under a plain title. The real Study layout replaces this in
 * a later stage. Opening a deck, quiz or attempt still goes to its own page
 * (`/flashcards?set=…`, `/quizzes?set=…`), which is why the old addresses only
 * redirect here when they carry no `set`.
 */
export default async function StudyPage(props: {
  searchParams: Promise<{ notice?: string; deckCursor?: string; quizCursor?: string }>;
}) {
  const searchParams = await props.searchParams;
  // A notice comes from whichever side redirected here; the two sets of keys
  // do not overlap, so asking both is enough to find it.
  const notice =
    getFlashcardNotice(searchParams.notice) ?? getQuizNotice(searchParams.notice);

  return (
    <div className="space-y-10">
      <h1 className="text-title font-semibold text-foreground">Study</h1>
      <NoticeToast notice={notice} />
      <FlashcardsLibrarySection cursor={searchParams.deckCursor?.trim() || undefined} />
      <div className="h-px bg-border" aria-hidden="true" />
      <QuizzesLibrarySection cursor={searchParams.quizCursor?.trim() || undefined} />
    </div>
  );
}
