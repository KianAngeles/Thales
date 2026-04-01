import Link from "next/link";
import { CreateDocumentForm } from "@/app/_components/documents/create-document-form";
import { EmptyState } from "@/app/_components/ui/empty-state";
import { Card, CardDescription, CardTitle } from "@/app/_components/ui/card";
import { PageIntro } from "@/app/_components/app/page-intro";
import { getDocumentExcerpt, getDocumentNotice, listDocumentsForCurrentUser } from "@/app/_lib/documents";

const dateFormatter = new Intl.DateTimeFormat("en-US", {
  dateStyle: "medium",
});

export default async function DocumentsPage(props: {
  searchParams: Promise<{ notice?: string }>;
}) {
  const searchParams = await props.searchParams;
  const documents = await listDocumentsForCurrentUser();
  const notice = getDocumentNotice(searchParams.notice);

  return (
    <div className="space-y-8">
      <PageIntro
        eyebrow="Documents"
        title="A private library for every source you want to study."
        description="This route now handles manual document creation, listing, and ownership-aware access. PDF upload and generated outputs can attach later without changing the structure."
      />

      {notice ? (
        <div
          className={[
            "rounded-[24px] border px-5 py-4 text-sm",
            notice.tone === "success"
              ? "border-success/15 bg-success/10 text-success"
              : "border-warning/15 bg-warning/10 text-warning",
          ].join(" ")}
        >
          {notice.message}
        </div>
      ) : null}

      <section className="grid gap-6 xl:grid-cols-[1.1fr_0.9fr]">
        <Card className="h-full">
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-muted">
            Collection
          </p>
          <CardTitle className="mt-3 text-2xl">
            Documents in your workspace
          </CardTitle>
          <CardDescription className="mt-3 text-base">
            Every document here belongs to the current signed-in user only.
            Ownership is enforced in the server actions and the detail route.
          </CardDescription>

          <div className="mt-6">
            {documents.length === 0 ? (
              <EmptyState
                title="No documents yet"
                description="Create the first document to start building a study library for summaries, flashcards, and quizzes later."
              />
            ) : (
              <div className="grid gap-4">
                {documents.map((document) => (
                  <Link
                    key={document.id}
                    href={`/documents/${document.id}`}
                    className="rounded-[24px] border border-border bg-background/75 px-5 py-5 hover:border-primary/30 hover:bg-surface-strong/70"
                  >
                    <div className="flex items-start justify-between gap-4">
                      <div>
                        <p className="text-lg font-semibold text-foreground">
                          {document.title}
                        </p>
                        <p className="mt-2 text-sm leading-7 text-muted">
                          {getDocumentExcerpt(document.content)}
                        </p>
                      </div>
                      <span className="rounded-full border border-primary/15 bg-primary/10 px-3 py-1 text-xs font-semibold uppercase tracking-[0.16em] text-primary">
                        Open
                      </span>
                    </div>
                    <div className="mt-4 flex flex-wrap gap-x-4 gap-y-2 text-xs uppercase tracking-[0.14em] text-muted">
                      <span>Created {dateFormatter.format(document.createdAt)}</span>
                      <span>Updated {dateFormatter.format(document.updatedAt)}</span>
                    </div>
                  </Link>
                ))}
              </div>
            )}
          </div>
        </Card>

        <Card className="h-full">
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-muted">
            Create document
          </p>
          <CardTitle className="mt-3 text-2xl">
            Add a source manually
          </CardTitle>
          <CardDescription className="mt-3 text-base">
            This Phase 3 flow starts with manual text entry. Upload pipelines and
            ingestion metadata arrive in the next phase.
          </CardDescription>

          <div className="mt-6">
            <CreateDocumentForm />
          </div>
        </Card>
      </section>
    </div>
  );
}
