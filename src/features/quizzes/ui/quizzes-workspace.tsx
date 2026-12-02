"use client";

import { useMemo, useSyncExternalStore } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { QuizLibrary } from "@/src/features/quizzes/ui/quiz-library";
import {
  QuizSetScreens,
  type QuizSetView,
} from "@/src/features/quizzes/ui/quiz-set-screens";
import { getQuizSetSource } from "@/src/features/quizzes/domain/source";
import {
  parseQuizProgressBundle,
  readRawQuizProgressBundle,
  subscribeToQuizProgress,
} from "@/src/features/quizzes/domain/progress";
import type { QuizDefaults } from "@/src/features/settings/domain/defaults";
import type { QuizSetSnapshot } from "@/src/features/quizzes/domain/types";

type QuizzesWorkspaceProps = {
  quizSets: QuizSetSnapshot[];
  /** Passed straight through to the chooser; nothing here reads it. */
  quizDefaults: QuizDefaults;
  weakSpotCount: number;
  /** See FlashcardsWorkspace: Study lists, the set opens on /quizzes. */
  libraryOnly?: boolean;
};

function isQuizSetView(value: string | null): value is QuizSetView {
  return value === "history" || value === "edit";
}

/**
 * The router for /quizzes. No `?set=` is the library; a set opens into the
 * screens for that set.
 *
 * Navigation is `window.history.pushState` rather than `router.push`: every
 * screen here is rendered from data the page already fetched, so a server
 * round-trip would buy nothing and cost a flash of loading.
 */
export function QuizzesWorkspace({
  quizSets,
  quizDefaults,
  weakSpotCount,
  libraryOnly = false,
}: QuizzesWorkspaceProps) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const requestedSetId = searchParams.get("set")?.trim() || null;
  const requestedAttemptId = searchParams.get("attempt")?.trim() || null;
  const requestedView = searchParams.get("view");

  const setMap = useMemo(
    () => new Map(quizSets.map((set) => [set.id, set])),
    [quizSets],
  );
  // No fallback to the first set: the library is its own screen, and
  // auto-selecting something is what used to make the library impossible.
  const activeSet =
    !libraryOnly && requestedSetId ? (setMap.get(requestedSetId) ?? null) : null;

  // Every card needs to know whether that set has an unfinished run, which
  // means asking storage about all of them at once. Read as one string so the
  // snapshot compares by value — see the note in domain/progress.ts.
  const progressSets = useMemo(
    () =>
      quizSets.map((set) => ({
        id: set.id,
        questionIds: set.questions.map((question) => question.id),
      })),
    [quizSets],
  );
  const quizSetIds = useMemo(() => quizSets.map((set) => set.id), [quizSets]);
  const rawProgressBundle = useSyncExternalStore(
    subscribeToQuizProgress,
    () => readRawQuizProgressBundle(quizSetIds),
    () => "[]",
  );
  const progressById = useMemo(
    () => parseQuizProgressBundle(rawProgressBundle, progressSets),
    [rawProgressBundle, progressSets],
  );

  function navigate(params: {
    set?: string;
    attempt?: string;
    view?: QuizSetView;
  }) {
    const next = new URLSearchParams();

    if (params.set) {
      next.set("set", params.set);
    }

    if (params.attempt) {
      next.set("attempt", params.attempt);
    }

    if (params.view && params.view !== "setup") {
      next.set("view", params.view);
    }

    const query = next.toString();

    // Back to the library is a real navigation to Study, where it lives now.
    if (!query) {
      router.push("/study");
      return;
    }

    if (libraryOnly) {
      router.push(`/quizzes?${query}`);
      return;
    }

    window.history.pushState(null, "", `/quizzes?${query}`);
  }

  if (!activeSet) {
    return (
      <QuizLibrary
        headingLevel={libraryOnly ? 2 : 1}
        quizSets={quizSets}
        progressById={progressById}
        weakSpotCount={weakSpotCount}
        onOpenSet={(setId) => {
          const set = setMap.get(setId);
          const latestAttempt = set?.attempts[0];
          const hasUnfinishedRun = Boolean(progressById[setId]);

          // A finished quiz opens on its last result, which is what "Review
          // results" promises — unless there is a half-finished run waiting,
          // in which case setup is where the resume offer lives.
          navigate({
            set: setId,
            attempt:
              !hasUnfinishedRun && latestAttempt ? latestAttempt.id : undefined,
          });
        }}
        onOpenHistory={(setId) => navigate({ set: setId, view: "history" })}
        onEditSet={(setId) => navigate({ set: setId, view: "edit" })}
      />
    );
  }

  return (
    <QuizSetScreens
      // Remounting on a change of set or attempt is what resets the chooser
      // and the run state on a retake, with no manual teardown.
      key={`${activeSet.id}:${requestedAttemptId ?? "fresh"}`}
      quizSet={activeSet}
      source={getQuizSetSource(activeSet)}
      quizDefaults={quizDefaults}
      view={isQuizSetView(requestedView) ? requestedView : "setup"}
      activeAttemptId={requestedAttemptId ?? undefined}
      onBackToLibrary={() => navigate({})}
      onOpenAttempt={(attemptId) =>
        navigate({ set: activeSet.id, attempt: attemptId })
      }
      onOpenView={(view) => navigate({ set: activeSet.id, view })}
    />
  );
}
