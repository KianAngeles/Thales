import Link from "next/link";
import { SubpageHeader } from "@/src/ui/app/subpage-header";
import { WeakSpotGroups } from "@/src/features/quizzes/ui/weak-spot-groups";
import { EmptyState } from "@/src/ui/empty-state";
import { buttonVariants } from "@/src/ui/button";
import { listWeakSpotsForCurrentUser } from "@/src/features/quizzes/server/weak-spots";

export default async function WeakSpotsPage() {
  const groups = await listWeakSpotsForCurrentUser();
  const weakCount = groups.reduce((total, group) => total + group.questions.length, 0);

  return (
    <div className="mx-auto flex w-full max-w-[1200px] flex-col gap-5">
      <SubpageHeader
        backLabel="Study"
        backHref="/study"
        title="Questions you keep missing"
        description={
          weakCount > 0
            ? `${weakCount} ${weakCount === 1 ? "question" : "questions"} missed on your latest try at each quiz. Regenerating a quiz starts its history over.`
            : "Missed questions from your latest try at each quiz collect here."
        }
      />

      {/* Two distinct empty states. "Nothing missed" is the reward for getting
          everything right, not the same blank slate someone sees before they
          have taken a single quiz. */}
      {groups.length === 0 ? (
        <EmptyState
          title="No attempts yet"
          description="Take a quiz and the questions you miss will collect here, so you can see what needs another pass."
          action={
            <Link href="/study" className={buttonVariants()}>
              Go to Study
            </Link>
          }
        />
      ) : weakCount === 0 ? (
        <EmptyState
          title="Nothing missed right now"
          description="You got every question right on your latest try at each quiz. Take another quiz, or regenerate one for fresh questions."
          action={
            <Link href="/study" className={buttonVariants({ variant: "secondary" })}>
              Back to Study
            </Link>
          }
        />
      ) : (
        <WeakSpotGroups groups={groups} />
      )}
    </div>
  );
}
