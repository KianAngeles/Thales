"use client";

import { useRouter } from "next/navigation";
import { generateProjectReviewAction } from "@/src/features/research/actions/review";
import { formatCredits } from "@/src/features/research/domain/assist-mode";
import {
  PricedSubmitButton,
  usePricedAction,
} from "@/src/features/documents/ui/priced-form";
import { useUsage } from "@/src/features/usage/ui/usage-context";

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
  const form = usePricedAction(async (_previous: ReviewState, data: FormData): Promise<ReviewState> => {
    try {
      return await generateProjectReviewAction({}, data);
    } catch {
      return { message: "The AI review could not be completed. Try again in a moment." };
    } finally {
      router.refresh();
    }
  }, { run: estimate }, "run");
  const { state: result, formAction: run, pending, message } = form;
  const { usage } = useUsage();

  return (
    <form action={run} className="space-y-3">
      <input type="hidden" name="projectId" value={projectId} />
      <input type="hidden" name="revision" value={revision} />
      <input type="hidden" name="quotedCredits" value={form.price ?? ""} />
      <PricedSubmitButton
        form={form}
        label={hasSaved ? "Run AI review again" : "Run AI review"}
        pendingLabel="Reviewing saved writing…"
        size="sm"
        creditsLeft={usage?.remainingCredits ?? remaining}
        disabled={Boolean(blocked)}
      />
      <p className="text-meta leading-5 text-muted" role="status">
        {blocked ? blocked + " " : ""}
        {estimate !== null ? formatCredits(remaining) + " credits remaining" : ""}
        {result.saved && !pending ? " · Review saved" : ""}
      </p>
      {message ? <p role="alert" className="text-ui text-warning">{message}</p> : null}
    </form>
  );
}
