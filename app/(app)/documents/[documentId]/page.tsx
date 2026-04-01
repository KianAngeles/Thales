import { DeleteDocumentForm } from "@/app/_components/documents/delete-document-form";
import { UpdateDocumentForm } from "@/app/_components/documents/update-document-form";
import { PlaceholderPanel } from "@/app/_components/app/placeholder-panel";
import { PageIntro } from "@/app/_components/app/page-intro";
import { Card, CardDescription, CardTitle } from "@/app/_components/ui/card";
import {
  getDocumentIngestionLabel,
  getDocumentNotice,
  getDocumentSourceLabel,
  getDocumentWordCount,
  getOwnedDocumentOrThrow,
} from "@/app/_lib/documents";
import { formatFileSize } from "@/app/_lib/uploads";

const dateFormatter = new Intl.DateTimeFormat("en-US", {
  dateStyle: "medium",
  timeStyle: "short",
});

export default async function DocumentDetailPage(
  props: {
    params: Promise<{ documentId: string }>;
    searchParams: Promise<{ notice?: string }>;
  },
) {
  const { documentId } = await props.params;
  const searchParams = await props.searchParams;
  const document = await getOwnedDocumentOrThrow(documentId);
  const notice = getDocumentNotice(searchParams.notice);

  return (
    <div className="space-y-8">
      <PageIntro
        eyebrow="Document detail"
        title={document.title}
        description="This route now holds editable notes, ownership-aware metadata, and optional PDF source attachments. The adjacent panels stay ready for summaries, flashcards, and quizzes in later phases."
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

      <section className="grid gap-6 xl:grid-cols-[0.9fr_1.1fr]">
        <Card className="h-fit">
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-muted">
            Metadata
          </p>
          <CardTitle className="mt-3 text-2xl">Source status and metadata</CardTitle>
          <CardDescription className="mt-3 text-base">
            Manual notes and uploaded PDFs now share a single document record, so
            the study pipeline can stay grounded in one source of truth.
          </CardDescription>

          <div className="mt-6">
            <dl className="grid gap-3 text-sm text-muted">
              <div className="flex items-center justify-between rounded-2xl border border-border bg-background/75 px-4 py-3">
                <dt>Source type</dt>
                <dd className="font-semibold text-foreground">
                  {getDocumentSourceLabel(document)}
                </dd>
              </div>
              <div className="flex items-center justify-between rounded-2xl border border-border bg-background/75 px-4 py-3">
                <dt>Ingestion</dt>
                <dd
                  className={[
                    "font-semibold",
                    document.storagePath
                      ? "text-warning"
                      : "text-success",
                  ].join(" ")}
                >
                  {getDocumentIngestionLabel(document.ingestionStatus)}
                </dd>
              </div>
              <div className="flex items-center justify-between rounded-2xl border border-border bg-background/75 px-4 py-3">
                <dt>Created</dt>
                <dd className="font-semibold text-foreground">
                  {dateFormatter.format(document.createdAt)}
                </dd>
              </div>
              <div className="flex items-center justify-between rounded-2xl border border-border bg-background/75 px-4 py-3">
                <dt>Updated</dt>
                <dd className="font-semibold text-foreground">
                  {dateFormatter.format(document.updatedAt)}
                </dd>
              </div>
              <div className="flex items-center justify-between rounded-2xl border border-border bg-background/75 px-4 py-3">
                <dt>Word count</dt>
                <dd className="font-semibold text-foreground">
                  {getDocumentWordCount(document.content)}
                </dd>
              </div>
              {document.originalFileName ? (
                <div className="flex items-center justify-between gap-4 rounded-2xl border border-border bg-background/75 px-4 py-3">
                  <dt>Attached file</dt>
                  <dd className="text-right font-semibold text-foreground">
                    {document.originalFileName}
                  </dd>
                </div>
              ) : null}
              {document.fileSizeBytes ? (
                <div className="flex items-center justify-between rounded-2xl border border-border bg-background/75 px-4 py-3">
                  <dt>File size</dt>
                  <dd className="font-semibold text-foreground">
                    {formatFileSize(document.fileSizeBytes)}
                  </dd>
                </div>
              ) : null}
            </dl>

            {document.storagePath ? (
              <div className="mt-6 rounded-[24px] border border-primary/15 bg-primary/10 px-4 py-4 text-sm leading-7 text-primary">
                The uploaded PDF is stored and attached to this document record.
                A later phase will extract and summarize its contents from this
                same pipeline.
              </div>
            ) : null}

            <div className="mt-6 rounded-[24px] border border-warning/15 bg-warning/10 px-4 py-4 text-sm leading-7 text-warning">
              Deleting a document removes it from this workspace immediately.
              Storage-backed PDFs are part of the same record, so Phase 4 keeps
              the source material attached while the later AI phases are added.
            </div>

            {document.storagePath ? (
              <div className="mt-5">
                <a
                  href={`/api/uploads/documents/${document.id}/file`}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex h-12 items-center justify-center rounded-full border border-border bg-surface px-6 text-sm font-semibold tracking-[0.02em] text-foreground hover:-translate-y-0.5 hover:bg-surface-strong"
                >
                  Open attached PDF
                </a>
              </div>
            ) : null}

            <div className="mt-5">
              <DeleteDocumentForm documentId={document.id} />
            </div>
          </div>
        </Card>

        <div className="grid gap-6">
          <Card>
            <p className="text-xs font-semibold uppercase tracking-[0.18em] text-muted">
              Source content
            </p>
            <CardTitle className="mt-3 text-2xl">
              Edit notes and source context
            </CardTitle>
            <CardDescription className="mt-3 text-base">
              This is the canonical study record. Manual documents can hold full
              source text here, while uploaded PDFs can accumulate notes until
              extraction is added in the next AI phase.
            </CardDescription>

            <div className="mt-6">
              <UpdateDocumentForm document={document} />
            </div>
          </Card>

          <div className="grid gap-6 md:grid-cols-2">
            <PlaceholderPanel
              meta="Summary panel"
              title="AI summary output will land here."
              description="The main reading surface is already separated from metadata so later generated content has room to grow."
            />
            <PlaceholderPanel
              meta="Flashcards"
              title="Study cards"
              description="A compact review surface for generated prompt-answer pairs."
            />
          </div>

          <dl className="grid gap-3 text-sm text-muted">
            <div className="rounded-[28px] border border-border bg-surface px-6 py-5">
              <dt className="text-xs font-semibold uppercase tracking-[0.18em] text-muted">
                Quizzes
              </dt>
              <dd className="mt-3 text-sm leading-7 text-muted">
                Self-test generation will attach here in Phase 7 without
                restructuring the route.
              </dd>
            </div>
          </dl>
        </div>
      </section>
    </div>
  );
}
