"use client";

import { useSearchParams } from "next/navigation";
import {
  QuizSetScreens,
  type QuizSetView,
} from "@/src/features/quizzes/ui/quiz-set-screens";
import { getQuizSetSource } from "@/src/features/quizzes/domain/source";
import type { MissedCardsOffer } from "@/src/features/flashcards/domain/missed-cards";
import type { QuizDefaults } from "@/src/features/settings/domain/defaults";
import type { QuizSetSnapshot } from "@/src/features/quizzes/domain/types";

type QuizzesWorkspaceProps = {
  quizSets: QuizSetSnapshot[];
  /** The open quiz's flashcard offers, by attempt id. */
  missedCards: Record<string, MissedCardsOffer>;
  /** Passed straight through to setup and to a direct start. */
  quizDefaults: QuizDefaults;
};

function isQuizSetView(value: string | null): value is QuizSetView {
  return value === "history" || value === "edit";
}

/**
 * The router for one quiz on /quizzes: setup, a run, a scored attempt
 * (`&attempt=`), its history or the editor (`&view=`). `&start=1` skips setup
 * and starts a run on the student's saved defaults; Retake links use it.
 *
 * The quiz library lives on /study. Navigation inside a quiz is
 * `window.history.pushState` rather than `router.push`: every screen here is
 * rendered from data the page already fetched, so a server round-trip would
 * buy nothing and cost a flash of loading.
 */
export function QuizzesWorkspace({ quizSets, missedCards, quizDefaults }: QuizzesWorkspaceProps) {
  const searchParams = useSearchParams();
  const requestedSetId = searchParams.get("set")?.trim() || null;
  const requestedAttemptId = searchParams.get("attempt")?.trim() || null;
  const requestedView = searchParams.get("view");
  const view = isQuizSetView(requestedView) ? requestedView : "setup";
  const autoStart = searchParams.get("start") === "1" && !requestedAttemptId && view === "setup";
  const activeSet = requestedSetId ? (quizSets.find((set) => set.id === requestedSetId) ?? null) : null;

  if (!activeSet) {
    // The page only renders this workspace for a set it found, so this is a
    // set deleted from another tab between the fetch and a navigation.
    return null;
  }

  function navigate(params: { attempt?: string; view?: QuizSetView; start?: boolean }) {
    const next = new URLSearchParams({ set: activeSet!.id });

    if (params.attempt) {
      next.set("attempt", params.attempt);
    }

    if (params.view && params.view !== "setup") {
      next.set("view", params.view);
    }

    if (params.start) {
      next.set("start", "1");
    }

    window.history.pushState(null, "", `/quizzes?${next.toString()}`);
  }

  return (
    <QuizSetScreens
      // Remounting on a change of attempt or a direct start is what resets the
      // run state on a retake, with no manual teardown.
      key={`${activeSet.id}:${requestedAttemptId ?? "fresh"}:${autoStart ? "start" : "setup"}`}
      quizSet={activeSet}
      missedCards={missedCards}
      source={getQuizSetSource(activeSet)}
      quizDefaults={quizDefaults}
      view={view}
      autoStart={autoStart}
      activeAttemptId={requestedAttemptId ?? undefined}
      onOpenAttempt={(attemptId) => navigate({ attempt: attemptId })}
      onRetake={() => navigate({ start: true })}
      onOpenView={(nextView) => navigate({ view: nextView })}
    />
  );
}
