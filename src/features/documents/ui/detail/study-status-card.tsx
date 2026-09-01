import type { DocumentView } from "@/src/features/documents/domain/document-view";
import { ViewButton } from "@/src/features/documents/ui/detail/view-link";
import { Card } from "@/src/ui/card";

// The sidebar's answer to "what should I do next on this document".
//
// The line and the button both come from getDocumentStudyState, the same
// function the library list uses to label every row — so a document that reads
// "Review and retake" in the list cannot say something else here.

type StatusRow = {
  label: string;
  value: string;
  /** Filled when the artifact exists, hollow when it does not. */
  done: boolean;
  /** A dot in the accent colour: exists, but there is still something to do. */
  attention?: boolean;
};

type StudyStatusCardProps = {
  insight: string;
  nextAction: string;
  nextView: DocumentView;
  rows: StatusRow[];
};

export function StudyStatusCard({
  insight,
  nextAction,
  nextView,
  rows,
}: StudyStatusCardProps) {
  return (
    <section>
      <h2 className="text-[11px] font-sans font-semibold uppercase tracking-[0.18em] text-muted">
        Your study
      </h2>

      <Card tone="quiet" className="mt-3.5">
        <p className="text-[15px] leading-[26px] text-foreground text-wrap-balance">
          {insight}
        </p>

        <ViewButton view={nextView} variant="primary" className="mt-4 w-full">
          {nextAction}
        </ViewButton>

        <dl className="mt-[18px] grid gap-2.5 border-t border-border/70 pt-4">
          {rows.map((row) => (
            <div
              key={row.label}
              className="flex items-center justify-between gap-2 text-[13px]"
            >
              <dt className="inline-flex items-center gap-2 text-foreground">
                <span
                  aria-hidden
                  className={[
                    "size-[7px] rounded-full",
                    row.done
                      ? row.attention
                        ? "bg-accent"
                        : "bg-success"
                      : "bg-foreground/20",
                  ].join(" ")}
                />
                {row.label}
              </dt>
              <dd className="m-0 text-muted">{row.value}</dd>
            </div>
          ))}
        </dl>
      </Card>
    </section>
  );
}
