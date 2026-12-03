import Link from "next/link";
import { ResearchSourceState } from "@prisma/client";
import { AccessBadge, UnverifiedMetadataBadge } from "@/src/features/research/ui/access-badge";
import { SourceOrderControls } from "@/src/features/research/ui/source-order-controls";
import { cardStatus, sourceByline, SourceStateBadge, type SourceRowData } from "@/src/features/research/ui/source-row-presentation";

export type { SourceRowData } from "@/src/features/research/ui/source-row-presentation";

export function SourceRow({
  projectId,
  source,
  orderedIds,
}: {
  projectId: string;
  source: SourceRowData;
  /** Every source in the list, in order, so a row can move within it. */
  orderedIds: string[];
}) {
  const status = cardStatus(source);
  const excluded = source.state === ResearchSourceState.EXCLUDED;

  return (
    <li
      className={[
        "rounded-panel border border-border bg-surface p-[18px] transition-colors hover:border-border-stronger",
        // Excluded sources stay in the list — the decision is part of the
        // record — but read as set aside rather than as work in progress.
        excluded ? "opacity-70" : "",
      ]
        .filter(Boolean)
        .join(" ")}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-[1_1_16rem] space-y-1.5">
          <Link
            href={`/research/${projectId}/sources/${source.id}`}
            className="touch-target text-wrap-balance block wrap-anywhere rounded-row text-reading font-semibold leading-7 text-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            {source.title}
          </Link>

          <p className="wrap-anywhere text-ui leading-6 text-muted">
            {sourceByline(source)}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <SourceStateBadge state={source.state} />
          <AccessBadge tier={source.access} />
          <SourceOrderControls
            projectId={projectId}
            orderedIds={orderedIds}
            sourceId={source.id}
            title={source.title}
          />
        </div>
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-2">
        {!source.metadataVerified ? <UnverifiedMetadataBadge compact /> : null}

        <span
          className={[
            "text-meta font-medium",
            status.tone === "warning"
              ? "text-warning"
              : status.tone === "success"
                ? "text-foreground"
                : "text-muted",
          ].join(" ")}
        >
          {status.label}
        </span>
      </div>

      {excluded && source.exclusionReason ? (
        <p className="mt-2.5 border-t border-border pt-2.5 text-ui leading-6 text-muted">
          <span className="font-semibold">Excluded:</span> {source.exclusionReason}
        </p>
      ) : null}
    </li>
  );
}
