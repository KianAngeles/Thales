import { PageIntro } from "@/app/_components/app/page-intro";
import { PlaceholderPanel } from "@/app/_components/app/placeholder-panel";

const stats = [
  { label: "Documents in scope", value: "0", note: "CRUD starts in Phase 3" },
  { label: "Summary runs", value: "0", note: "AI generation starts in Phase 5" },
  { label: "Quiz attempts", value: "0", note: "Quiz flows start in Phase 7" },
];

export default function DashboardPage() {
  return (
    <div className="space-y-8">
      <PageIntro
        eyebrow="Dashboard"
        title="A calm workspace for recurring study sessions."
        description="The shell is in place for recent documents, generated outputs, and next-study actions. Real data enters after authentication and document flows are wired."
      />

      <section className="grid gap-4 md:grid-cols-3">
        {stats.map((stat) => (
          <div
            key={stat.label}
            className="rounded-[28px] border border-border bg-surface px-6 py-5"
          >
            <p className="text-xs font-semibold uppercase tracking-[0.18em] text-muted">
              {stat.label}
            </p>
            <p className="mt-4 font-serif text-5xl text-foreground">{stat.value}</p>
            <p className="mt-3 text-sm leading-7 text-muted">{stat.note}</p>
          </div>
        ))}
      </section>

      <section className="grid gap-6 xl:grid-cols-[1.15fr_0.85fr]">
        <PlaceholderPanel
          meta="Recent documents"
          title="Your reading queue will live here."
          description="Once document CRUD is added, this panel can surface active materials, last-opened sources, and quick generation actions."
        >
          <div className="rounded-[24px] border border-dashed border-border px-5 py-6 text-sm leading-7 text-muted">
            No documents yet. The layout is ready for ownership-aware document
            cards, loading states, and empty states.
          </div>
        </PlaceholderPanel>
        <PlaceholderPanel
          meta="Next actions"
          title="Generation workflows will plug into this shell."
          description="The dashboard can now host summary, flashcard, and quiz entry points without further shell redesign."
        >
          <div className="grid gap-3">
            {["Generate summary", "Open flashcards", "Take a quiz"].map((item) => (
              <div
                key={item}
                className="rounded-[22px] border border-border bg-background/75 px-4 py-4 text-sm font-medium text-foreground"
              >
                {item}
              </div>
            ))}
          </div>
        </PlaceholderPanel>
      </section>
    </div>
  );
}
