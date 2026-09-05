import {
  hasCaution,
  type CredibilityObservation,
} from "@/src/features/research/domain/credibility";

// Observations, never a trust score.
//
// There is no number here on purpose. A score would be something a student
// could repeat to an adviser as though Thales had judged the paper, and
// nothing in this app has read it — every line below comes from the metadata
// around the source. The heading says "observations" for the same reason.

export function CredibilityNotes({
  observations,
}: {
  observations: CredibilityObservation[];
}) {
  if (observations.length === 0) {
    return null;
  }

  return (
    <section className="space-y-2.5">
      <h4 className="text-xs font-semibold uppercase tracking-[0.16em] text-muted">
        Observations
      </h4>

      <ul className="space-y-2">
        {observations.map((observation) => (
          <li
            key={observation.id}
            className={[
              "flex gap-2.5 text-sm leading-6",
              observation.tone === "caution" ? "text-warning" : "text-muted",
            ].join(" ")}
          >
            <span
              aria-hidden
              className={[
                "mt-2 size-1.5 shrink-0 rounded-full",
                observation.tone === "caution" ? "bg-warning" : "bg-muted/50",
              ].join(" ")}
            />
            <span>{observation.label}</span>
          </li>
        ))}
      </ul>

      {hasCaution(observations) ? (
        <p className="text-xs leading-5 text-muted">
          These are things worth a second look, not a judgement on the paper.
          Nothing here has read it.
        </p>
      ) : null}
    </section>
  );
}
