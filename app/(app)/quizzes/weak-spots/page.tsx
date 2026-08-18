import Link from "next/link";
import { PageIntro } from "@/app/_components/app/page-intro";
import { WeakSpotGroups } from "@/app/_components/quizzes/weak-spot-groups";
import { EmptyState } from "@/app/_components/ui/empty-state";
import { listWeakSpotsForCurrentUser } from "@/app/_lib/weak-spots";

export default async function WeakSpotsPage() {
  const groups = await listWeakSpotsForCurrentUser();
  const weakCount = groups.reduce(
    (total, group) => total + group.questions.length,
    0,
  );

  return (
    <div className="space-y-8">
      <div>
        <Link
          href="/quizzes"
          className="inline-flex h-11 items-center justify-center rounded-full border border-border bg-surface px-5 text-sm font-semibold text-foreground hover:bg-surface-strong"
        >
          Back to quizzes
        </Link>
      </div>

      <PageIntro
        eyebrow="Weak spots"
        title="What you're still getting wrong."
        description="The questions you missed the last time you sat each quiz, grouped by source and marked when you've missed them before. Regenerating a quiz replaces its questions, so that quiz's history — and its weak spots — start over."
      />

      {/*
        Two distinct empty states. "Nothing weak" is the reward for getting
        everything right and should read as such, not as the same blank slate
        someone sees before they have taken a single quiz.
      */}
      {groups.length === 0 ? (
        <EmptyState
          title="No attempts yet"
          description="Take a quiz and your missed questions will collect here, so you can see what needs another pass."
          action={
            <Link
              href="/quizzes"
              className="inline-flex h-11 items-center justify-center rounded-full border border-primary bg-primary px-5 text-sm font-semibold text-white hover:bg-primary-strong"
            >
              Go to quizzes
            </Link>
          }
        />
      ) : weakCount === 0 ? (
        <div className="rounded-[28px] border border-success/15 bg-success/10 p-8 text-center">
          <p className="font-serif text-3xl text-foreground">Nothing weak right now</p>
          <p className="mx-auto mt-3 max-w-lg text-sm leading-7 text-muted">
            You got every question right on your most recent attempt of each
            quiz. Take another quiz, or regenerate one for a fresh set of
            questions.
          </p>
          <div className="mt-6 flex justify-center">
            <Link
              href="/quizzes"
              className="inline-flex h-11 items-center justify-center rounded-full border border-primary bg-primary px-5 text-sm font-semibold text-white hover:bg-primary-strong"
            >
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
