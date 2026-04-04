import Link from "next/link";
import { Badge } from "@/app/_components/ui/badge";
import { Card, CardDescription, CardTitle } from "@/app/_components/ui/card";

const pillars = [
  {
    title: "Document-first study flow",
    description:
      "Every summary, flashcard set, and quiz stays anchored to the source material that produced it.",
  },
  {
    title: "Calm academic interface",
    description:
      "Editorial spacing, restrained color, and a clear hierarchy keep the experience focused instead of noisy.",
  },
  {
    title: "Structured AI output",
    description:
      "The product is designed for useful study artifacts, not generic chat replies that are hard to revisit later.",
  },
];

const workflow = [
  "Upload or create a document workspace.",
  "Generate a summary to establish the core concepts.",
  "Create flashcards and quizzes from the same material.",
  "Return later to continue from the same source context or a saved study-partner chat.",
];

const phases = [
  "Phase 1: Design system and app shell",
  "Phase 2: Authentication and route protection",
  "Phase 3: Document CRUD and detail workflows",
  "Phase 4: PDF uploads and document ingestion",
  "Phase 5: AI summary generation",
  "Phase 6: Flashcards generation",
  "Phase 7: Quiz generation",
  "Phase 8: Dashboard polish",
  "Phase 9: Conversational study tools",
  "Phase 10: Progress tracking",
];

export default function HomePage() {
  return (
    <main>
      <section className="grid-fade">
        <div className="mx-auto grid w-full max-w-7xl gap-16 px-6 py-20 lg:grid-cols-[1.2fr_0.8fr] lg:px-10 lg:py-24">
          <div className="space-y-8">
            <Badge tone="primary">Phase 10 live</Badge>
            <div className="space-y-6">
              <h1 className="text-wrap-balance max-w-4xl text-5xl leading-tight sm:text-6xl lg:text-7xl">
                A document-centered AI study workspace for serious review.
              </h1>
              <p className="max-w-2xl text-lg leading-8 text-muted sm:text-xl">
                Thales turns PDFs and study notes into structured summaries,
                flashcards, quizzes, persistent chat, and progress signals without
                losing the academic focus of the source material.
              </p>
            </div>
            <div className="flex flex-col gap-4 sm:flex-row">
              <Link
                href="/signup"
                className="inline-flex h-12 items-center justify-center rounded-full border border-primary bg-primary px-6 text-sm font-semibold text-white hover:bg-primary-strong"
              >
                Enter the app shell
              </Link>
              <Link
                href="/dashboard"
                className="inline-flex h-12 items-center justify-center rounded-full border border-border bg-surface px-6 text-sm font-semibold text-foreground hover:bg-surface-strong"
              >
                Preview the dashboard
              </Link>
            </div>
            <div className="grid gap-4 sm:grid-cols-3">
              <div className="rounded-[26px] border border-border bg-surface/80 p-5">
                <p className="text-xs font-semibold uppercase tracking-[0.18em] text-muted">
                  Saved outputs
                </p>
                <p className="mt-3 font-serif text-3xl">3</p>
                <p className="mt-2 text-sm leading-7 text-muted">
                  Summaries, flashcards, and quizzes stay attached to source documents.
                </p>
              </div>
              <div className="rounded-[26px] border border-border bg-surface/80 p-5">
                <p className="text-xs font-semibold uppercase tracking-[0.18em] text-muted">
                  Delivered phases
                </p>
                <p className="mt-3 font-serif text-3xl">10</p>
                <p className="mt-2 text-sm leading-7 text-muted">
                  The full study loop is live before the final production-hardening pass.
                </p>
              </div>
              <div className="rounded-[26px] border border-border bg-surface/80 p-5">
                <p className="text-xs font-semibold uppercase tracking-[0.18em] text-muted">
                  Workspace state
                </p>
                <p className="mt-3 font-serif text-3xl">Active</p>
                <p className="mt-2 text-sm leading-7 text-muted">
                  Private documents, saved study assets, and chat now work together.
                </p>
              </div>
            </div>
          </div>

          <Card className="overflow-hidden p-0">
            <div className="border-b border-border px-6 py-5">
              <p className="text-xs font-semibold uppercase tracking-[0.18em] text-muted">
                Product framing
              </p>
              <CardTitle className="mt-3 text-3xl">
                Study outputs stay anchored to the source.
              </CardTitle>
            </div>
            <div className="grid gap-4 p-6">
              {workflow.map((step, index) => (
                <div
                  key={step}
                  className="rounded-[24px] border border-border bg-background/80 p-5"
                >
                  <p className="text-xs font-semibold uppercase tracking-[0.18em] text-primary">
                    Step {index + 1}
                  </p>
                  <p className="mt-3 text-base leading-7 text-foreground">{step}</p>
                </div>
              ))}
            </div>
          </Card>
        </div>
      </section>

      <section className="mx-auto w-full max-w-7xl px-6 py-6 lg:px-10 lg:py-10" id="platform">
        <div className="grid gap-6 lg:grid-cols-3">
          {pillars.map((pillar) => (
            <Card key={pillar.title}>
              <CardTitle>{pillar.title}</CardTitle>
              <CardDescription className="mt-4 text-base">
                {pillar.description}
              </CardDescription>
            </Card>
          ))}
        </div>
      </section>

      <section className="mx-auto w-full max-w-7xl px-6 py-10 lg:px-10 lg:py-14" id="workflow">
        <div className="grid gap-6 lg:grid-cols-[0.85fr_1.15fr]">
          <Card>
            <Badge tone="success">Current implementation</Badge>
            <CardTitle className="mt-5 text-4xl">
              The document workflow now creates reusable study outputs.
            </CardTitle>
            <CardDescription className="mt-4 text-base">
              Marketing, auth, protected navigation, manual document CRUD, and PDF
              upload now share the same visual language. Progress tracking is live,
              and only the final production-hardening phase remains on the roadmap.
            </CardDescription>
          </Card>
          <div className="grid gap-6 sm:grid-cols-2">
            <Card>
              <p className="text-xs font-semibold uppercase tracking-[0.18em] text-muted">
                Shared primitives
              </p>
              <CardTitle className="mt-3 text-2xl">Buttons, inputs, cards</CardTitle>
              <CardDescription className="mt-3">
                Reusable patterns are in place for dashboard views, auth forms,
                document editing, and upload workflows.
              </CardDescription>
            </Card>
            <Card>
              <p className="text-xs font-semibold uppercase tracking-[0.18em] text-muted">
                Protected shell
              </p>
              <CardTitle className="mt-3 text-2xl">Sidebar and content frame</CardTitle>
              <CardDescription className="mt-3">
                Dashboard, documents, flashcards, quizzes, and settings now share a
                coherent app structure with room for source files and saved AI outputs.
              </CardDescription>
            </Card>
          </div>
        </div>
      </section>

      <section className="mx-auto w-full max-w-7xl px-6 py-10 lg:px-10 lg:py-14" id="phases">
        <Card>
          <div className="flex flex-col gap-6 lg:flex-row lg:items-end lg:justify-between">
            <div>
              <Badge tone="neutral">Roadmap</Badge>
              <CardTitle className="mt-5 text-4xl">Immediate build order</CardTitle>
              <CardDescription className="mt-4 max-w-2xl text-base">
                The docs define a phased implementation path. Documents can now be
                created, uploaded, summarized, turned into flashcards and quizzes,
                revisited through a dedicated study-partner workspace, and tracked
                over time through lightweight progress signals.
              </CardDescription>
            </div>
            <Link
              href="/login"
              className="inline-flex h-11 items-center justify-center rounded-full border border-border bg-surface px-5 text-sm font-semibold text-foreground hover:bg-surface-strong"
            >
              Review auth screens
            </Link>
          </div>
          <div className="mt-8 grid gap-4 lg:grid-cols-9">
            {phases.map((phase) => (
              <div
                key={phase}
                className="rounded-[24px] border border-border bg-background/80 px-5 py-4 text-sm font-medium text-foreground"
              >
                {phase}
              </div>
            ))}
          </div>
        </Card>
      </section>
    </main>
  );
}
