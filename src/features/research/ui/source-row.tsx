import Link from "next/link";
import {
  DocumentExtractionStatus,
  ResearchSourceState,
  type ResearchSourceAccess,
} from "@prisma/client";
import {
  formatAuthorList,
  readAuthors,
} from "@/src/features/research/domain/source-fields";
import {
  AccessBadge,
  UnverifiedMetadataBadge,
} from "@/src/features/research/ui/access-badge";
import { SourceOrderControls } from "@/src/features/research/ui/source-order-controls";
import { Badge } from "@/src/ui/badge";

// One source in the list.
//
// A server component: everything here is text off the row, so it costs the
// client bundle nothing and is present for a screen reader before any
// JavaScript arrives. The interactive parts — triage, card generation — live
// on the detail page behind the link.

export type SourceRowData = {
  id: string;
  title: string;
  authors: unknown;
  year: number | null;
  publication: string | null;
  metadataVerified: boolean;
  access: ResearchSourceAccess;
  state: ResearchSourceState;
  exclusionReason: string | null;
  cardGeneratedAt: Date | null;
  cardDegradedGrounding: boolean;
  cardPartialRead: boolean;
  documentId: string | null;
  document: { extractionStatus: DocumentExtractionStatus } | null;
};

const STATE_TONE: Record<
  ResearchSourceState,
  "neutral" | "primary" | "success" | "warning"
> = {
  [ResearchSourceState.TO_READ]: "neutral",
  [ResearchSourceState.READING]: "primary",
  [ResearchSourceState.READ]: "success",
  [ResearchSourceState.EXCLUDED]: "warning",
};

const STATE_LABEL: Record<ResearchSourceState, string> = {
  [ResearchSourceState.TO_READ]: "To read",
  [ResearchSourceState.READING]: "Reading",
  [ResearchSourceState.READ]: "Read",
  [ResearchSourceState.EXCLUDED]: "Excluded",
};

/**
 * What the row says about the card, in one line.
 *
 * The pending case is separated from the scanned case deliberately: "still
 * being read" and "cannot be read" look identical from the outside and mean
 * completely different things about what to do next.
 */
function cardStatus(source: SourceRowData): {
  label: string;
  tone: "muted" | "warning" | "success";
} {
  if (source.cardGeneratedAt && source.cardPartialRead) {
    // Ahead of the ordinary ready state: a card that skipped the middle of its
    // paper is ready, and is also the one worth opening first.
    return { label: "Card ready — partial read", tone: "warning" };
  }

  if (source.cardGeneratedAt) {
    return {
      label: source.cardDegradedGrounding
        ? "Card ready — from extracted text"
        : "Card ready — read from the PDF",
      tone: "success",
    };
  }

  if (!source.documentId || !source.document) {
    return { label: "No PDF, so no card", tone: "muted" };
  }

  const status = source.document.extractionStatus;

  if (status === DocumentExtractionStatus.PENDING) {
    return { label: "Still reading the PDF…", tone: "muted" };
  }

  if (
    status === DocumentExtractionStatus.INSUFFICIENT ||
    status === DocumentExtractionStatus.FAILED
  ) {
    return { label: "Scanned PDF — no text to read", tone: "warning" };
  }

  return { label: "No card yet", tone: "muted" };
}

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
  const authors = formatAuthorList(readAuthors(source.authors));
  const status = cardStatus(source);
  const excluded = source.state === ResearchSourceState.EXCLUDED;

  return (
    <li
      className={[
        "rounded-2xl border border-border bg-surface/70 p-[18px] transition-colors hover:border-primary/25",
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
            className="text-wrap-balance block wrap-anywhere text-base font-semibold leading-7 text-foreground transition-colors hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            {source.title}
          </Link>

          <p className="wrap-anywhere text-sm leading-6 text-muted">
            {[authors, source.year ? String(source.year) : null, source.publication]
              .filter((entry): entry is string => Boolean(entry))
              .join(" · ") || "No citation details yet"}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Badge size="sm" tone={STATE_TONE[source.state]}>
            {STATE_LABEL[source.state]}
          </Badge>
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
            "text-xs font-medium",
            status.tone === "warning"
              ? "text-warning"
              : status.tone === "success"
                ? "text-success"
                : "text-muted",
          ].join(" ")}
        >
          {status.label}
        </span>
      </div>

      {excluded && source.exclusionReason ? (
        <p className="mt-2.5 border-t border-border/60 pt-2.5 text-sm leading-6 text-muted">
          <span className="font-semibold">Excluded:</span> {source.exclusionReason}
        </p>
      ) : null}
    </li>
  );
}
