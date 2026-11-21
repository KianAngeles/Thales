import { Fragment } from "react";
import { segmentSectionText } from "@/src/features/research/domain/section-text";
import { SourceChip, type ClaimSourceLabel } from "@/src/features/research/ui/claim-chip";
import { AlertTriangleIcon } from "@/src/ui/icons";

// Section text with its citations rendered by what they resolve to (R5-8, R5-9).
//
// One renderer for every string in the Draft tab that can carry a `[@id]` — the
// student's text, the AI's, and Coach's questions — so a citation looks the
// same wherever it appears. A `[@id]` naming one of this project's sources is
// a chip linking to it; anything else is a warning chip that says
// "unresolved", raw marker and all. Never dropped, never shown as if it
// resolved. Every character of the text is shown; nothing is tidied away.

/** A citation that names no source in this project, shown as exactly that. */
export function UnresolvedChip({ marker, raw }: { marker: string; raw: string }) {
  const reason = marker.startsWith("@")
    ? "No source in this project has this id. It may have been deleted, or mistyped."
    : "This is a numbered marker from a generation, and doesn't name a source.";

  return (
    <span
      title={`Unresolved citation. ${reason}`}
      className="inline-flex items-center gap-1.5 rounded-full border border-dashed border-warning/60 bg-warning/10 px-2 py-0.5 align-middle text-[11px] font-semibold leading-5 text-warning"
    >
      <AlertTriangleIcon className="size-3.5 shrink-0" />
      <span className="font-mono font-medium text-foreground">{raw}</span>
      <span>unresolved</span>
    </span>
  );
}

/** Inline: the citations of `text`, chipped, in a run of prose. */
export function SectionProse({
  projectId,
  text,
  sources,
}: {
  projectId: string;
  text: string;
  /** Every source in this project: what a citation may resolve to. */
  sources: Map<string, ClaimSourceLabel>;
}) {
  return (
    <>
      {segmentSectionText(text, new Set(sources.keys())).map((segment, index) => {
        if (segment.kind === "text") {
          return <Fragment key={index}>{segment.text}</Fragment>;
        }

        const source =
          segment.kind === "citation" ? sources.get(segment.sourceId) : undefined;

        return source ? (
          // A tighter line inside the chip, so a citation does not open up the
          // spacing of the line it sits on.
          <span key={index} className="inline-block align-middle leading-5">
            <SourceChip projectId={projectId} source={source} />
          </span>
        ) : (
          <UnresolvedChip
            key={index}
            raw={segment.raw}
            marker={segment.kind === "unresolved" ? segment.marker : `@${segment.sourceId}`}
          />
        );
      })}
    </>
  );
}
