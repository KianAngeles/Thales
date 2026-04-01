import Link from "next/link";
import { PageIntro } from "@/app/_components/app/page-intro";
import { PlaceholderPanel } from "@/app/_components/app/placeholder-panel";
import {
  getDocumentCountForCurrentUser,
  getDocumentPreviewText,
  getRecentDocumentsForCurrentUser,
  getSummaryCountForCurrentUser,
} from "@/app/_lib/documents";

export default async function DashboardPage() {
  const [documentCount, recentDocuments, summaryCount] = await Promise.all([
    getDocumentCountForCurrentUser(),
    getRecentDocumentsForCurrentUser(),
    getSummaryCountForCurrentUser(),
  ]);

  const stats = [
    {
      label: "Documents in scope",
      value: String(documentCount),
      note:
        documentCount === 0
          ? "Create the first source in Documents"
          : "Manual and PDF-backed sources are live",
    },
    {
      label: "Summary runs",
      value: String(summaryCount),
      note:
        summaryCount === 0
          ? "Generate the first summary from a document"
          : "Saved summaries are attached to documents",
    },
    {
      label: "Quiz attempts",
      value: "0",
      note: "Quiz flows start in Phase 7",
    },
  ];

  return (
    <div className="space-y-8">
      <PageIntro
        eyebrow="Dashboard"
        title="A calm workspace for recurring study sessions."
        description="Authentication, document CRUD, and PDF uploads are now live. This shell can surface active materials today while staying ready for generated outputs later."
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
          description="Recent materials now come from the current user's private workspace."
        >
          {recentDocuments.length === 0 ? (
            <div className="rounded-[24px] border border-dashed border-border px-5 py-6 text-sm leading-7 text-muted">
              No documents yet. Create or upload one in{" "}
              <Link href="/documents" className="font-semibold text-primary">
                Documents
              </Link>{" "}
              to start building a study library.
            </div>
          ) : (
            <div className="grid gap-3">
              {recentDocuments.map((document) => (
                <Link
                  key={document.id}
                  href={`/documents/${document.id}`}
                  className="rounded-[22px] border border-border bg-background/75 px-4 py-4"
                >
                  <p className="text-sm font-semibold text-foreground">
                    {document.title}
                  </p>
                  <p className="mt-2 text-sm leading-7 text-muted">
                    {getDocumentPreviewText(document, 110)}
                  </p>
                </Link>
              ))}
            </div>
          )}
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
