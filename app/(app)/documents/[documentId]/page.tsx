import { PageIntro } from "@/app/_components/app/page-intro";
import { PlaceholderPanel } from "@/app/_components/app/placeholder-panel";

export default async function DocumentDetailPage(
  props: { params: Promise<{ documentId: string }> },
) {
  const { documentId } = await props.params;

  return (
    <div className="space-y-8">
      <PageIntro
        eyebrow="Document detail"
        title={`Source workspace: ${documentId.replace(/-/g, " ")}`}
        description="This route is shaped to host metadata, source previews, and the generated study outputs that arrive in later roadmap phases."
      />

      <section className="grid gap-6 xl:grid-cols-[0.9fr_1.1fr]">
        <PlaceholderPanel
          meta="Metadata"
          title="Document summary block"
          description="Document ownership, upload status, and ingestion metadata can live in this left column without changing the overall layout."
        >
          <dl className="grid gap-3 text-sm text-muted">
            <div className="flex items-center justify-between rounded-2xl border border-border bg-background/75 px-4 py-3">
              <dt>Status</dt>
              <dd className="font-semibold text-foreground">Shell only</dd>
            </div>
            <div className="flex items-center justify-between rounded-2xl border border-border bg-background/75 px-4 py-3">
              <dt>Summary</dt>
              <dd className="font-semibold text-foreground">Planned in Phase 5</dd>
            </div>
            <div className="flex items-center justify-between rounded-2xl border border-border bg-background/75 px-4 py-3">
              <dt>Quiz set</dt>
              <dd className="font-semibold text-foreground">Planned in Phase 7</dd>
            </div>
          </dl>
        </PlaceholderPanel>

        <div className="grid gap-6">
          <PlaceholderPanel
            meta="Summary panel"
            title="AI summary output will land here."
            description="The main reading surface is already separated from metadata so later generated content has room to grow."
          />
          <div className="grid gap-6 md:grid-cols-2">
            <PlaceholderPanel
              meta="Flashcards"
              title="Study cards"
              description="A compact review surface for generated prompt-answer pairs."
            />
            <PlaceholderPanel
              meta="Quizzes"
              title="Self-test block"
              description="Quiz generation and answer summaries can fit here without restructuring the route."
            />
          </div>
        </div>
      </section>
    </div>
  );
}
