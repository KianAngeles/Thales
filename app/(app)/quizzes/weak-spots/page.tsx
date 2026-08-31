import Link from "next/link";
import { PageIntro } from "@/src/ui/app/page-intro";
import { ScreenHeader } from "@/src/ui/app/screen-header";
import { WeakSpotGroups } from "@/src/features/quizzes/ui/weak-spot-groups";
import { EmptyState } from "@/src/ui/empty-state";
import { buttonVariants } from "@/src/ui/button";
import { CheckIcon, TargetIcon } from "@/src/ui/icons";
import { listWeakSpotsForCurrentUser } from "@/src/features/quizzes/server/weak-spots";

export default async function WeakSpotsPage() {
  const groups = await listWeakSpotsForCurrentUser();
  const weakCount = groups.reduce(
    (total, group) => total + group.questions.length,
    0,
  );

  return (
    <div className="space-y-8">
      <ScreenHeader
        backLabel="All quizzes"
        backHref="/quizzes"
        meta={["Grouped by source", "A drill is scoped to one quiz"]}
      />

      <PageIntro
        eyebrow="Weak spots"
        title={
          weakCount > 0
            ? `${weakCount} ${weakCount === 1 ? "question" : "questions"} worth another look`
            : "What you're still getting wrong."
        }
        description="The questions you missed the last time you sat each quiz, grouped by source and marked when you've missed them before. Regenerating a quiz replaces its questions, so that quiz's history — and its weak spots — start over."
      />

      {/*
        Two distinct empty states. "Nothing weak" is the reward for getting
        everything right and should read as such, not as the same blank slate
        someone sees before they have taken a single quiz.
      */}
      {groups.length === 0 ? (
        <EmptyState
          icon={<TargetIcon className="size-6" />}
          title="No attempts yet"
          description="Take a quiz and your missed questions will collect here, so you can see what needs another pass."
          action={
            <Link href="/quizzes" className={buttonVariants()}>
              Go to quizzes
            </Link>
          }
        />
      ) : weakCount === 0 ? (
        <div className="rounded-[28px] border border-success/25 bg-success/10 p-10 text-center">
          <span
            aria-hidden
            className="mx-auto mb-5 flex size-13 items-center justify-center rounded-full bg-success/20 text-success"
          >
            <CheckIcon className="size-7" />
          </span>
          <p className="font-serif text-3xl text-foreground">
            Nothing weak right now
          </p>
          <p className="mx-auto mt-3 max-w-lg text-sm leading-7 text-muted">
            You got every question right on your most recent attempt of each
            quiz. Take another quiz, or regenerate one for a fresh set of
            questions.
          </p>
          <div className="mt-6 flex justify-center">
            <Link href="/quizzes" className={buttonVariants()}>
              Back to quizzes
            </Link>
          </div>
        </div>
      ) : (
        <WeakSpotGroups groups={groups} />
      )}
    </div>
  );
}
