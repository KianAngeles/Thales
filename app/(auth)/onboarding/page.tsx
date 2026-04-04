import { redirect } from "next/navigation";
import { signOutAction } from "@/app/_actions/auth";
import { completeOnboardingAction } from "@/app/_actions/onboarding";
import { Badge } from "@/app/_components/ui/badge";
import { Button } from "@/app/_components/ui/button";
import { Card, CardDescription, CardTitle } from "@/app/_components/ui/card";
import { resolveProtectedNextPath } from "@/app/_lib/auth/redirects";
import { getCurrentUserState } from "@/app/_lib/auth/session";

const onboardingHighlights = [
  {
    title: "Account recognized",
    description:
      "Google-backed accounts can be created immediately, then held at onboarding until the workspace is confirmed.",
  },
  {
    title: "Access stays gated",
    description:
      "Protected study routes stay blocked until onboarding is marked complete, preventing partial access.",
  },
  {
    title: "Credentials auth stays intact",
    description:
      "Email and password sign-in still work normally and are treated as already onboarded in the current Phase 2 flow.",
  },
];

const onboardingUnlocks = [
  "Create or upload private study documents.",
  "Generate saved summaries, flashcards, and quizzes.",
  "Use Study Partner in general or document-attached mode.",
];

export default async function OnboardingPage(props: {
  searchParams: Promise<{ next?: string }>;
}) {
  const searchParams = await props.searchParams;
  const next = resolveProtectedNextPath(searchParams.next, "");
  const currentUser = await getCurrentUserState();

  if (!currentUser?.authUser) {
    redirect("/login");
  }

  if (!currentUser.appUser) {
    redirect("/login?notice=google-link-review");
  }

  if (currentUser.appUser.onboardingCompleted) {
    redirect(next || "/dashboard");
  }

  return (
    <div className="w-full max-w-2xl space-y-6">
      <Card className="rounded-[32px] p-8 sm:p-10">
        <Badge tone="primary">Onboarding gate</Badge>
        <CardTitle className="mt-6 text-4xl">
          Confirm the workspace before entering the study app.
        </CardTitle>
        <CardDescription className="mt-3 max-w-xl text-base">
          New Google-authenticated users are prepared to land here first. This
          keeps account creation separate from full app access until onboarding
          is explicitly completed.
        </CardDescription>

        <div className="mt-8 grid gap-4 sm:grid-cols-3">
          {onboardingHighlights.map((item) => (
            <div
              key={item.title}
              className="rounded-[24px] border border-border bg-surface/90 px-5 py-5"
            >
              <p className="text-sm font-semibold text-foreground">{item.title}</p>
              <p className="mt-3 text-sm leading-7 text-muted">
                {item.description}
              </p>
            </div>
          ))}
        </div>

        <div className="mt-8 rounded-[26px] border border-border bg-background/80 px-5 py-5">
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-muted">
            Current account
          </p>
          <p className="mt-3 text-lg font-semibold text-foreground">
            {currentUser.appUser.email}
          </p>
          <p className="mt-2 text-sm leading-7 text-muted">
            This minimal onboarding scaffold is intentionally short for the
            current auth phase. Later profile or workspace preferences can plug
            into this route without changing the access model.
          </p>
        </div>

        <div className="mt-6 rounded-[26px] border border-border bg-surface/90 px-5 py-5">
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-muted">
            What unlocks next
          </p>
          <div className="mt-4 grid gap-3">
            {onboardingUnlocks.map((item) => (
              <div
                key={item}
                className="rounded-[20px] border border-border bg-background/70 px-4 py-4 text-sm leading-7 text-muted"
              >
                {item}
              </div>
            ))}
          </div>
        </div>

        <form action={completeOnboardingAction} className="mt-8">
          {next ? <input type="hidden" name="next" value={next} /> : null}
          <Button type="submit" size="lg" className="w-full sm:w-auto">
            Enter study workspace
          </Button>
        </form>

        <form action={signOutAction} className="mt-3">
          <Button type="submit" variant="ghost" className="w-full sm:w-auto">
            Sign out instead
          </Button>
        </form>
      </Card>
    </div>
  );
}
