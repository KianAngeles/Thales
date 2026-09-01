import { ViewButton, ViewLink } from "@/src/features/documents/ui/detail/view-link";
import { DocumentIcon } from "@/src/ui/icons";
import { buttonVariants } from "@/src/ui/button";

// Overview's "what am I studying from" block.
//
// The design mocks up a page thumbnail here. A real one would mean a second
// pdfjs mount alongside the Source tab's viewer — which is `ssr:false`,
// downloads the whole file, and is the heaviest thing on this page. A tile that
// names the file honestly is worth more than a picture of its first page.

type SourcePreviewCardProps = {
  fileName: string;
  fileUrl: string;
  facts: string;
  selectionHint: boolean;
};

export function SourcePreviewCard({
  fileName,
  fileUrl,
  facts,
  selectionHint,
}: SourcePreviewCardProps) {
  return (
    <div>
      <div className="flex items-baseline justify-between gap-4">
        <h2 className="text-xl text-foreground">Source document</h2>
        <ViewLink view="source" className="text-[13px]">
          Open source →
        </ViewLink>
      </div>

      <div className="mt-4 overflow-hidden rounded-2xl border border-border bg-surface/70">
        <div className="flex flex-col gap-5 p-5 sm:flex-row">
          <div className="flex aspect-[1/1.35] w-full shrink-0 flex-col items-center justify-center gap-2.5 rounded-lg border border-border bg-background/60 text-muted sm:w-[148px]">
            <DocumentIcon className="size-10" strokeWidth="1.2" />
            <span className="text-[11px] font-semibold uppercase tracking-[0.16em]">
              PDF
            </span>
          </div>

          <div className="flex min-w-0 flex-col gap-2.5">
            <p className="break-words text-[15px] font-semibold text-foreground">
              {fileName}
            </p>
            <p className="text-[13px] leading-6 text-muted">{facts}</p>
            <p className="text-[13px] leading-6 text-muted">
              {selectionHint
                ? "Select any passage in the source or a saved summary to ask Thales about it."
                : "Generation reads this file directly, alongside anything you add in Notes."}
            </p>

            <div className="mt-1 flex flex-wrap gap-2.5">
              <ViewButton view="source" variant="secondary" size="sm">
                Read in workspace
              </ViewButton>
              <a
                href={fileUrl}
                target="_blank"
                rel="noreferrer"
                className={buttonVariants({ variant: "ghost", size: "sm" })}
              >
                Open in new tab
              </a>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

/** The same slot for a document that is notes rather than an upload. */
export function NotesPreviewCard({ excerpt }: { excerpt: string }) {
  return (
    <div>
      <div className="flex items-baseline justify-between gap-4">
        <h2 className="text-xl text-foreground">Source notes</h2>
        <ViewLink view="notes" className="text-[13px]">
          Edit notes →
        </ViewLink>
      </div>

      <div className="mt-4 rounded-2xl border border-border bg-surface/70 p-5">
        <p className="text-[13px] leading-6 text-muted">{excerpt}</p>
        <div className="mt-4">
          <ViewButton view="notes" variant="secondary" size="sm">
            Edit notes
          </ViewButton>
        </div>
      </div>
    </div>
  );
}
