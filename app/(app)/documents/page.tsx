import Link from "next/link";
import { CreateDocumentForm } from "@/app/_components/documents/create-document-form";
import { DocumentsDropZone } from "@/app/_components/documents/documents-drop-zone";
import { UploadPdfForm } from "@/app/_components/documents/upload-pdf-form";
import { EmptyState } from "@/app/_components/ui/empty-state";
import { Card, CardDescription, CardTitle } from "@/app/_components/ui/card";
import { PageIntro } from "@/app/_components/app/page-intro";
import {
  getDocumentNotice,
  getDocumentPreviewText,
  getDocumentSourceLabel,
  listDocumentsForCurrentUser,
} from "@/app/_lib/documents";

const dateFormatter = new Intl.DateTimeFormat("en-US", {
  dateStyle: "medium",
});

export default async function DocumentsPage(props: {
  searchParams: Promise<{ notice?: string }>;
}) {
  const searchParams = await props.searchParams;
  const documents = await listDocumentsForCurrentUser();
  const notice = getDocumentNotice(searchParams.notice);
  const pdfDocumentCount = documents.filter((document) => document.storagePath).length;
  const manualDocumentCount = documents.length - pdfDocumentCount;
  const sourceReadyCount = documents.filter(
    (document) => document.storagePath || document.content.trim().length > 0,
  ).length;

  return (
    <DocumentsDropZone>
      <div className="space-y-8">
        <PageIntro
          eyebrow="Documents"
          title="A private library for every source you want to study."
          description="This route now handles manual sources, PDF uploads, and ownership-aware access. It is the source-of-truth library that every summary, flashcard set, quiz, and grounded chat path builds on."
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
  
        <section className="grid gap-4 md:grid-cols-3">
          <div className="rounded-[28px] border border-border bg-surface px-6 py-5">
            <p className="text-xs font-semibold uppercase tracking-[0.18em] text-muted">
              Total documents
            </p>
            <p className="mt-4 font-serif text-5xl text-foreground">
              {documents.length}
            </p>
            <p className="mt-3 text-sm leading-7 text-muted">
              Every source here is private to the current workspace.
            </p>
          </div>
          <div className="rounded-[28px] border border-border bg-surface px-6 py-5">
            <p className="text-xs font-semibold uppercase tracking-[0.18em] text-muted">
              Source mix
            </p>
            <p className="mt-4 text-lg font-semibold text-foreground">
              {manualDocumentCount} manual | {pdfDocumentCount} PDF
            </p>
            <p className="mt-3 text-sm leading-7 text-muted">
              Mix quick note capture with storage-backed source files in the same library.
            </p>
          </div>
          <div className="rounded-[28px] border border-border bg-surface px-6 py-5">
            <p className="text-xs font-semibold uppercase tracking-[0.18em] text-muted">
              Ready to study
            </p>
            <p className="mt-4 font-serif text-5xl text-foreground">
              {sourceReadyCount}
            </p>
            <p className="mt-3 text-sm leading-7 text-muted">
              Documents with stored source material or editable notes ready for the next pass.
            </p>
          </div>
        </section>
  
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
                  description="Create or upload the first document to start a study library for summaries, flashcards, quizzes, and grounded chat."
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
                            {getDocumentPreviewText(document)}
                          </p>
                        </div>
                        <div className="flex flex-col items-end gap-2">
                          <span className="rounded-full border border-border bg-surface px-3 py-1 text-xs font-semibold uppercase tracking-[0.16em] text-muted">
                            {getDocumentSourceLabel(document)}
                          </span>
                          <span className="rounded-full border border-primary/15 bg-primary/10 px-3 py-1 text-xs font-semibold uppercase tracking-[0.16em] text-primary">
                            Open
                          </span>
                        </div>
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
  
          <div className="grid gap-6">
            <Card>
              <p className="text-xs font-semibold uppercase tracking-[0.18em] text-muted">
                Upload PDF
              </p>
              <CardTitle className="mt-3 text-2xl">
                Add a storage-backed source
              </CardTitle>
              <CardDescription className="mt-3 text-base">
                Upload a PDF into Supabase Storage and create a document record that
                keeps the file metadata, source attachment, and later study outputs
                tied to one record.
              </CardDescription>
  
              <div className="mt-6">
                <UploadPdfForm />
              </div>
            </Card>
  
            <Card>
              <p className="text-xs font-semibold uppercase tracking-[0.18em] text-muted">
                Create document
              </p>
              <CardTitle className="mt-3 text-2xl">
                Add a source manually
              </CardTitle>
              <CardDescription className="mt-3 text-base">
                Manual text entry still works for notes, pasted excerpts, and quick
                study references that do not start as a PDF.
              </CardDescription>
  
              <div className="mt-6">
                <CreateDocumentForm />
              </div>
            </Card>
          </div>
        </section>
      </div>
    </DocumentsDropZone>
  );
}
