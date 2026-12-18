"use client";

import { useActionState } from "react";
import { useRouter } from "next/navigation";
import { generateProjectReviewAction } from "@/src/features/research/actions/review";
import { formatCredits } from "@/src/features/research/domain/assist-mode";
import { Button } from "@/src/ui/button";

type ReviewState = Awaited<ReturnType<typeof generateProjectReviewAction>>;

export function ReviewRun({ projectId, revision, blocked, estimate, remaining, hasSaved }: {
  projectId: string;
  revision: string;
  blocked: string | null;
  estimate: number | null;
  remaining: number;
  hasSaved: boolean;
}) {
  const router = useRouter();
  const [result, run, pending] = useActionState<ReviewState, FormData>(async (_previous, data) => {
    try {
      return await generateProjectReviewAction({}, data);
    } catch {
      return { message: "The AI review could not be completed. Try again in a moment." };
    } finally {
      router.refresh();
    }
  }, {});
  const insufficient = estimate !== null && estimate > remaining;

  return (
    <form action={run} className="space-y-3">
      <input type="hidden" name="projectId" value={projectId} />
      <input type="hidden" name="revision" value={revision} />
      <Button type="submit" size="sm" disabled={Boolean(blocked) || insufficient || pending}>
        {pending ? "Reviewing saved writing…" : hasSaved ? "Run AI review again" : "Run AI review"}
      </Button>
      <p className="text-meta leading-5 text-muted" role="status">
        {blocked ?? (insufficient ? "Your remaining credits are below the estimate. "
          : "")}
        {estimate !== null ? "Estimated " + formatCredits(estimate) + " credits · " + formatCredits(remaining) + " remaining" : ""}
        {result.saved && !pending ? " · Review saved" : ""}
      </p>
      {result.message ? <p role="alert" className="text-ui text-warning">{result.message}</p> : null}
    </form>
  );
}
