import { redirect } from "next/navigation";
import { signOutAction } from "@/src/features/auth/actions/auth";
import { completeOnboardingAction } from "@/src/features/auth/actions/onboarding";
import { Button } from "@/src/ui/button";
import { resolveAppNextPath } from "@/src/server/auth/redirects";
import { getCurrentUserState } from "@/src/server/auth/session";

const onboardingUnlocks = [
  "Add your own documents, or upload PDFs.",
  "Make summaries, flashcards and quizzes from them.",
  "Ask the Study Partner, in general or about a document.",
];

export default async function OnboardingPage(props: {
  searchParams: Promise<{ next?: string }>;
}) {
  const searchParams = await props.searchParams;
  const next = resolveAppNextPath(searchParams.next, "");
  const currentUser = await getCurrentUserState();

  if (!currentUser?.authUser) {
    redirect("/login");
  }

  if (currentUser.refused) {
    redirect("/login?notice=invite-only");
  }

  if (!currentUser.appUser) {
    redirect("/login?notice=google-link-review");
  }

  if (currentUser.appUser.onboardingCompleted) {
    redirect(next || "/home");
  }

  return (
    <div className="w-full max-w-[420px]">
      <h1 className="text-title font-semibold text-foreground">Welcome to Thales</h1>
      <p className="mt-1.5 text-ui text-muted">
        Signed in as <span className="text-foreground">{currentUser.appUser.email}</span>.
      </p>

      <h2 className="mt-6 text-meta font-medium text-faint">What you can do</h2>
      <ul className="mt-2 divide-y divide-border rounded-panel border border-border">
        {onboardingUnlocks.map((item) => (
          <li key={item} className="px-3.5 py-2.5 text-ui text-foreground">
            {item}
          </li>
        ))}
      </ul>

      <form action={completeOnboardingAction} className="mt-6">
        {next ? <input type="hidden" name="next" value={next} /> : null}
        <Button type="submit" size="lg" className="w-full">
          Continue to Thales
        </Button>
      </form>

      <form action={signOutAction} className="mt-2">
        <Button type="submit" variant="ghost" className="w-full">
          Sign out instead
        </Button>
      </form>
    </div>
  );
}
