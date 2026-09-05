import { ResearchSourceAccess } from "@prisma/client";
import { Badge } from "@/src/ui/badge";

// What Thales can actually read of this source, and what that means for the
// work — `grounding-and-citations.md` §2.
//
// Every tier carries a sentence, not just a colour. A student looking at a
// literature matrix has no way to know that "metadata only" means the paper
// was never analysed; they will assume the tool read everything it lists,
// because every other tool they have used did. The badge is the only place
// that assumption gets corrected, so the correction is stated in full rather
// than left to a tooltip nobody opens.
//
// `Record<ResearchSourceAccess, …>` on purpose: a new tier fails the build
// here rather than rendering an unlabelled pill.

type TierCopy = {
  label: string;
  /** One line, in the student's terms, about what this tier can be used for. */
  meaning: string;
  tone: "success" | "warning" | "neutral";
};

const TIER_COPY: Record<ResearchSourceAccess, TierCopy> = {
  [ResearchSourceAccess.FULL_TEXT]: {
    label: "Full text",
    meaning:
      "The whole paper is readable, so this one takes part in synthesis and its findings can be used.",
    tone: "success",
  },
  [ResearchSourceAccess.ABSTRACT_ONLY]: {
    label: "Abstract only",
    meaning:
      "Only the abstract is held. Cite it and screen it, but nothing here has read its findings — it stays out of synthesis.",
    tone: "warning",
  },
  [ResearchSourceAccess.METADATA_ONLY]: {
    label: "Metadata only",
    meaning:
      "Just the citation is held — no text was read. Cite it if you read it yourself; it takes no part in synthesis.",
    tone: "neutral",
  },
};

export function accessMeaning(tier: ResearchSourceAccess): string {
  return TIER_COPY[tier].meaning;
}

export function accessLabel(tier: ResearchSourceAccess): string {
  return TIER_COPY[tier].label;
}

export function AccessBadge({
  tier,
  /** The row shows the pill alone; the detail page has room for the sentence. */
  withMeaning = false,
}: {
  tier: ResearchSourceAccess;
  withMeaning?: boolean;
}) {
  const copy = TIER_COPY[tier];

  if (!withMeaning) {
    return (
      <Badge size="sm" tone={copy.tone} title={copy.meaning}>
        {copy.label}
      </Badge>
    );
  }

  return (
    <div className="space-y-1.5">
      <Badge size="sm" tone={copy.tone}>
        {copy.label}
      </Badge>
      <p className="text-sm leading-6 text-muted">{copy.meaning}</p>
    </div>
  );
}

/**
 * The "nobody has checked this citation" marker.
 *
 * Deliberately not a badge in the same row of pills as the access tier: the
 * two say different kinds of thing, and a student scanning a list should be
 * able to tell "we could not read it" from "you have not checked it". A dashed
 * outline reads as provisional, which is exactly what it is.
 */
export function UnverifiedMetadataBadge({ compact = false }: { compact?: boolean }) {
  return (
    <span
      className="inline-flex items-center gap-1.5 rounded-full border border-dashed border-warning/60 bg-warning/5 px-2.5 py-0.5 text-[11px] font-semibold uppercase tracking-[0.14em] text-warning"
      title="This citation was filled in automatically and nobody has checked it. Confirm it before it reaches your reference list."
    >
      <span aria-hidden>?</span>
      {compact ? "Unconfirmed" : "Unconfirmed citation"}
    </span>
  );
}
