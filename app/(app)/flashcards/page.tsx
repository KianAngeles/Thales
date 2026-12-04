import { permanentRedirect, redirect } from "next/navigation";
import { FlashcardsWorkspace } from "@/src/features/flashcards/ui/flashcards-workspace";
import { NoticeToast } from "@/src/ui/app/notice-toast";
import {
  getFlashcardNotice,
  listFlashcardSetPageForCurrentUser,
} from "@/src/features/flashcards/server/flashcards";

/**
 * One deck, opened by `?set=` (study, or `&view=edit`).
 *
 * The deck library itself moved to /study. A bare /flashcards is redirected
 * there by next.config.ts before it reaches this page; the guard below only
 * covers an empty `?set=`, which the config's `missing` check lets through.
 */
export default async function FlashcardsPage(props: {
  searchParams: Promise<{ notice?: string; set?: string; view?: string }>;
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

  const flashcardPage = await listFlashcardSetPageForCurrentUser(undefined, requestedSetId);
  const notice = getFlashcardNotice(searchParams.notice);

  // A deck that is not there (deleted, someone else's, or signed out — the
  // list is empty then) goes to the deck library rather than showing it here
  // under an address that no longer names a library.
  if (!flashcardPage.items.some((set) => set.id === requestedSetId)) {
    redirect("/study");
  }

  return (
    <>
      <NoticeToast notice={notice} />
      <FlashcardsWorkspace flashcardSets={flashcardPage.items} />
    </>
  );
}
