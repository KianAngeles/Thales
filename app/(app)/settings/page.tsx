import Link from "next/link";
import { Badge } from "@/app/_components/ui/badge";
import { Card, CardDescription, CardTitle } from "@/app/_components/ui/card";
import { PageIntro } from "@/app/_components/app/page-intro";
import { UsagePanel } from "@/app/_components/usage/usage-panel";
import {
  getCurrentUserState,
  requireOnboardedAppUser,
} from "@/app/_lib/auth/session";
import { getDashboardSnapshotForCurrentUser } from "@/app/_lib/dashboard";
import { readUsageSnapshot } from "@/app/_lib/usage/period";

function getProviderLabel(provider: unknown) {
  if (typeof provider !== "string" || provider.length === 0) {
    return "Email and password";
  }

  if (provider === "email") {
    return "Email and password";
  }

  if (provider === "google") {
    return "Google OAuth";
  }

  return provider;
}

export default async function SettingsPage() {
  const appUser = await requireOnboardedAppUser();
  const currentUser = await getCurrentUserState();
  const snapshot = await getDashboardSnapshotForCurrentUser();
  const usage = await readUsageSnapshot({
    userId: appUser.id,
    timeZone: appUser.timeZone,
  });
  const providerLabel = getProviderLabel(
    currentUser?.authUser.app_metadata?.provider,
  );
  const workspaceHighlights = [
    {
      label: "Documents",
      value: snapshot.counts.documentCount,
      note: "Private source records currently in scope.",
    },
    {
      label: "Saved outputs",
      value:
        snapshot.counts.summaryCount +
        snapshot.counts.flashcardSetCount +
        snapshot.counts.quizSetCount,
      note: "Summaries, flashcards, and quizzes attached to source documents.",
    },
    {
      label: "Tracked activity",
      value: snapshot.counts.progressEventCount,
      note: "Recorded study events across generation and quiz completion flows.",
    },
    {
      label: "Completed loops",
      value: snapshot.counts.completedDocumentCount,
      note: "Documents with summary, flashcards, and quiz all saved.",
    },
  ];

  return (
    <div className="space-y-8">
      <PageIntro
        eyebrow="Settings"
        title="Workspace status, account context, and roadmap posture."
        description="This page now acts as a clean status surface for the current workspace instead of a placeholder. It summarizes account identity, study coverage, and how the app is currently structured before deeper production controls are added later."
      />

      <section className="grid gap-6 xl:grid-cols-[1.05fr_0.95fr]">
        <Card>
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <p className="text-xs font-semibold uppercase tracking-[0.18em] text-muted">
                Current account
              </p>
              <CardTitle className="mt-3 text-3xl">{appUser.email}</CardTitle>
              <CardDescription className="mt-4 max-w-2xl text-base">
                The protected workspace is active, onboarding is complete, and the
                app can now reconnect documents, saved study outputs, progress
                history, and Study Partner sessions through this account.
              </CardDescription>
            </div>
            <Badge tone="success">Workspace active</Badge>
          </div>

          <div className="mt-6 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <div className="rounded-[24px] border border-border bg-background/75 px-4 py-4">
              <p className="text-xs font-semibold uppercase tracking-[0.16em] text-muted">
                Auth method
              </p>
              <p className="mt-3 text-base font-semibold text-foreground">
                {providerLabel}
              </p>
            </div>
            <div className="rounded-[24px] border border-border bg-background/75 px-4 py-4">
              <p className="text-xs font-semibold uppercase tracking-[0.16em] text-muted">
                Onboarding
              </p>
              <p className="mt-3 text-base font-semibold text-foreground">
                Complete
              </p>
            </div>
            <div className="rounded-[24px] border border-border bg-background/75 px-4 py-4">
              <p className="text-xs font-semibold uppercase tracking-[0.16em] text-muted">
                Route access
              </p>
              <p className="mt-3 text-base font-semibold text-foreground">
                Protected shell enabled
              </p>
            </div>
            <div className="rounded-[24px] border border-border bg-background/75 px-4 py-4">
              <p className="text-xs font-semibold uppercase tracking-[0.16em] text-muted">
                Time zone
              </p>
              <p className="mt-3 text-base font-semibold text-foreground">
                {snapshot.timeZone}
              </p>
              <p className="mt-2 text-xs leading-5 text-muted">
                Detected from this browser. Decides which day study activity
                lands on in the streak grid.
              </p>
            </div>
          </div>
        </Card>

        <Card>
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-muted">
            Workspace posture
          </p>
          <CardTitle className="mt-3 text-2xl">
            The product loop is implemented and coherent
          </CardTitle>
          <CardDescription className="mt-3 text-base">
            Source documents, saved outputs, dedicated review pages, persistent
            Study Partner chat, and progress tracking now work together. The final
            roadmap phase is production hardening, not more core feature creation.
          </CardDescription>

          <div className="mt-6 grid gap-3">
            <div className="rounded-[24px] border border-border bg-background/75 px-5 py-4">
              <p className="text-sm font-semibold text-foreground">
                Document-first structure
              </p>
              <p className="mt-2 text-sm leading-7 text-muted">
                Summaries, flashcards, quizzes, and grounded chat all stay tied to
                the document that produced them.
              </p>
            </div>
            <div className="rounded-[24px] border border-border bg-background/75 px-5 py-4">
              <p className="text-sm font-semibold text-foreground">
                Persistent study surfaces
              </p>
              <p className="mt-2 text-sm leading-7 text-muted">
                Review routes reopen saved decks, quiz sets, attempts, and chat
                sessions instead of treating them as one-off generations.
              </p>
            </div>
            <div className="rounded-[24px] border border-border bg-background/75 px-5 py-4">
              <p className="text-sm font-semibold text-foreground">
                Final roadmap pass remains deferred
              </p>
              <p className="mt-2 text-sm leading-7 text-muted">
                Production validation, deployment hardening, and launch review can
                wait until the current UI polish work is complete.
              </p>
            </div>
          </div>
        </Card>
      </section>

      <UsagePanel usage={usage} />

      <section className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        {workspaceHighlights.map((item) => (
          <div
            key={item.label}
            className="rounded-[28px] border border-border bg-surface px-6 py-5"
          >
            <p className="text-xs font-semibold uppercase tracking-[0.18em] text-muted">
              {item.label}
            </p>
            <p className="mt-4 font-serif text-5xl text-foreground">
              {item.value}
            </p>
            <p className="mt-3 text-sm leading-7 text-muted">{item.note}</p>
          </div>
        ))}
      </section>

      <section className="grid gap-6 xl:grid-cols-[0.95fr_1.05fr]">
        <Card>
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-muted">
            Current structure
          </p>
          <CardTitle className="mt-3 text-2xl">
            What this workspace currently organizes
          </CardTitle>
          <CardDescription className="mt-3 text-base">
            Settings is useful now as a status page, even before profile editing or
            environment-management controls are added.
          </CardDescription>

          <div className="mt-6 grid gap-3">
            {[
              "Private account identity and gated route access.",
              "Document ownership across manual notes and uploaded PDFs.",
              "Saved summaries, flashcards, quizzes, and quiz attempts.",
              "Persistent Study Partner sessions in general or document-attached mode.",
              "Lightweight progress events across the study loop.",
            ].map((item) => (
              <div
                key={item}
                className="rounded-[22px] border border-border bg-background/75 px-4 py-4 text-sm leading-7 text-muted"
              >
                {item}
              </div>
            ))}
          </div>
        </Card>

        <Card>
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-muted">
            Return to work
          </p>
          <CardTitle className="mt-3 text-2xl">
            Useful jumps back into the live product
          </CardTitle>
          <CardDescription className="mt-3 text-base">
            Settings should point back into the real study flow instead of acting as
            a dead-end placeholder.
          </CardDescription>

          <div className="mt-6 grid gap-3">
            {[
              {
                href: "/dashboard",
                title: "Review dashboard",
                description:
                  "Open the current workspace overview, activity feed, and next-step guidance.",
                label: "Open dashboard",
              },
              {
                href: "/documents",
                title: "Manage documents",
                description:
                  "Return to the source library for manual notes, PDF uploads, and output generation.",
                label: "Open documents",
              },
              {
                href: "/study-partner",
                title: "Continue Study Partner",
                description:
                  "Resume general or document-attached conversations from the dedicated chat workspace.",
                label: "Open Study Partner",
              },
            ].map((item) => (
              <Link
                key={item.href}
                href={item.href}
                className="rounded-[24px] border border-border bg-background/75 px-5 py-5 hover:border-primary/20 hover:bg-surface-strong/80"
              >
                <p className="text-sm font-semibold text-foreground">{item.title}</p>
                <p className="mt-2 text-sm leading-7 text-muted">
                  {item.description}
                </p>
                <p className="mt-4 text-sm font-semibold text-primary">
                  {item.label}
                </p>
              </Link>
            ))}
          </div>
        </Card>
      </section>
    </div>
  );
}
