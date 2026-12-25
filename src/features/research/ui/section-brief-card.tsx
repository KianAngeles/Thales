import {
  briefFindings,
  briefInterpretations,
  type SectionBrief,
} from "@/src/features/research/domain/outline";
import {
  ClaimChips,
  ProseWithChips,
  inlineIds,
  type ClaimSourceLabel,
} from "@/src/features/research/ui/claim-chip";
import { WrittenBy } from "@/src/features/research/ui/written-by";
import { Badge } from "@/src/ui/badge";

// One section's brief.
//
// **The layout is the grounding contract, made visible.** §3 splits R4's output
// into structural guidance and claims about the literature, and a student cannot
// act on that split unless they can see it:
//
// - "What this section does" and "What belongs elsewhere" are process guidance,
//   true of any paper. They are rendered quietly, with no source chips, because
//   there is nothing to cite and a chip would imply otherwise.
// - "What your sources contribute" is the only block carrying claims, and every
//   finding in it carries chips a student can click through.
// - Anything the sources do not support sits under its own heading, visually
//   distinct and labelled, per §4. It never renders looking like a finding.
//
// Every generated string goes through `ProseWithChips`, including the argument
// and the methodology guidance. That is not belt-and-braces: the validator keeps
// a resolvable `[Sn]` so the UI can render it, and a field rendered as plain text
// would show the student a literal "[S7]" — the exact defect the R3-19 pass
// found and `grounding-and-citations.md` §8a, trap 2 records.

function BriefSection({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div className="space-y-1.5">
      <h5 className="text-label font-medium text-faint">
        {label}
      </h5>
      {children}
    </div>
  );
}

const METHODOLOGY_FIELDS = [
  ["design", "Design"],
  ["sampling", "Sampling"],
  ["instrument", "Instrument"],
  ["analysis", "Analysis plan"],
  ["ethics", "Ethics"],
] as const;

export function SectionBriefCard({
  projectId,
  brief,
  sources,
  provider,
  wasBackup,
  edited,
}: {
  projectId: string;
  brief: SectionBrief;
  sources: Map<string, ClaimSourceLabel>;
  /** Who wrote it, when recorded; `edited` when the student has since changed it. */
  provider?: string | null;
  wasBackup?: boolean | null;
  edited?: boolean;
}) {
  const findings = briefFindings(brief);
  const interpretations = briefInterpretations(brief);

  return (
    <div className="space-y-5">
      {/* Two causes, two remedies (#108): the banner names the one that
          applied when the brief was written. */}
      {brief.generic && brief.genericReason === "no-section-sources" ? (
        <p className="rounded-panel border border-warning/45 px-4 py-3 text-ui leading-6 text-warning">
          This brief was written with no source assigned to this section that
          could ground it, so it describes the shape of the section and not your
          literature. Assign sources read in full, then regenerate it.
        </p>
      ) : brief.generic ? (
        <p className="rounded-panel border border-warning/45 px-4 py-3 text-ui leading-6 text-warning">
          This brief was written before you synthesised any sources, so it
          describes the shape of the section and not your literature. Synthesise,
          then regenerate it to have your sources brought in.
        </p>
      ) : (
        // Which button produced it. The two look alike and ground differently.
        <p className="text-meta leading-5 text-muted">
          {brief.scope === "section"
            ? `Drawn only from the ${brief.packSourceIds.length} source${brief.packSourceIds.length === 1 ? "" : "s"} assigned to this section when it was written.`
            : "Drawn from your whole project's sources, not only the ones assigned to this section."}
        </p>
      )}

      {brief.purpose ? (
        <BriefSection label="What this section does">
          <p className="text-ui leading-7 text-foreground">{brief.purpose}</p>
        </BriefSection>
      ) : null}

      {brief.argument ? (
        <BriefSection label="The argument it has to land">
          <p className="text-ui leading-7 text-foreground">
            <ProseWithChips
              projectId={projectId}
              text={brief.argument}
              packSourceIds={brief.packSourceIds}
              sources={sources}
            />
          </p>
        </BriefSection>
      ) : null}

      {brief.avoid ? (
        <BriefSection label="What belongs elsewhere">
          <p className="text-ui leading-7 text-muted">{brief.avoid}</p>
        </BriefSection>
      ) : null}

      {findings.length > 0 ? (
        <BriefSection label="What your sources contribute">
          <ul className="space-y-2">
            {findings.map((claim) => (
              <li key={claim.text} className="flex gap-2.5">
                <span
                  aria-hidden
                  className="mt-2.5 size-1.5 shrink-0 rounded-full bg-active"
                />
                <p className="text-ui leading-7 text-foreground">
                  <ProseWithChips
                    projectId={projectId}
                    text={claim.text}
                    packSourceIds={brief.packSourceIds}
                    sources={sources}
                  />
                  <ClaimChips
                    projectId={projectId}
                    claim={claim}
                    sources={sources}
                    // A source the sentence already names inline is not chipped
                    // again after it.
                    omit={inlineIds(claim.text, brief.packSourceIds)}
                  />
                </p>
              </li>
            ))}
          </ul>
        </BriefSection>
      ) : null}

      {interpretations.length > 0 ? (
        <div className="space-y-1.5 rounded-panel border border-border bg-surface px-4 py-3">
          <div className="flex flex-wrap items-center gap-2">
            <h5 className="text-label font-medium text-faint">
              Not tied to a source
            </h5>
            <Badge size="sm" tone="neutral">
              Interpretation
            </Badge>
          </div>
          {/* §4: an unanchored sentence never renders looking like a finding.
              Said out loud rather than left to the styling, because a student
              skimming reads the sentence and not the border around it. */}
          <p className="text-meta leading-5 text-muted">
            Nothing in your sources was cited for these. Treat them as prompts to
            check, not as findings.
          </p>
          <ul className="mt-1.5 space-y-1.5">
            {interpretations.map((claim) => (
              <li key={claim.text} className="text-ui leading-7 text-muted">
                <ProseWithChips
                  projectId={projectId}
                  text={claim.text}
                  packSourceIds={brief.packSourceIds}
                  sources={sources}
                />
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {brief.methodology ? (
        <div className="space-y-3 rounded-panel border border-border bg-surface px-4 py-3.5">
          <div className="flex flex-wrap items-center gap-2">
            <h5 className="text-label font-medium text-faint">
              Methodology guidance
            </h5>
            <Badge size="sm" tone="neutral">
              Process guidance
            </Badge>
          </div>

          {/* §3 names ADVICE as the level most likely to drift into confident
              field-specific claims, and requires the UI to label it as process
              guidance rather than findings. This is that label. */}
          <p className="text-meta leading-5 text-muted">
            How to choose and justify each of these — not a claim about what is
            true in your field, and not a decision made for you. Each one is a
            question only you can answer.
          </p>

          <dl className="space-y-2.5">
            {METHODOLOGY_FIELDS.map(([key, label]) => {
              const point = brief.methodology?.[key];

              if (!point) {
                return null;
              }

              return (
                <div key={key} className="space-y-1">
                  <dt className="text-meta font-semibold text-foreground">
                    {label}
                  </dt>
                  <dd className="space-y-1.5 text-ui leading-7 text-muted">
                    {/* The question first, and typographically the loudest
                        thing in the row. #107: the panel claimed this was not
                        a decision made for the student while the text under it
                        sometimes was, and a question is the one form that
                        cannot be read as an answer. A brief written before
                        #107 has no question — its advice was migrated into the
                        considerations — so this is conditional rather than
                        assumed. */}
                    {point.decision ? (
                      <p className="font-medium text-foreground">
                        <ProseWithChips
                          projectId={projectId}
                          text={point.decision}
                          packSourceIds={brief.packSourceIds}
                          sources={sources}
                        />
                      </p>
                    ) : null}

                    {point.considerations.length > 0 ? (
                      <ul className="list-disc space-y-1 pl-5">
                        {point.considerations.map((entry, index) => (
                          <li key={index}>
                            <ProseWithChips
                              projectId={projectId}
                              text={entry}
                              packSourceIds={brief.packSourceIds}
                              sources={sources}
                            />
                          </li>
                        ))}
                      </ul>
                    ) : null}

                    {point.justifyAgainst ? (
                      <p className="text-meta leading-6">
                        <span className="font-medium text-faint">
                          Be ready to defend it against
                        </span>{" "}
                        <ProseWithChips
                          projectId={projectId}
                          text={point.justifyAgainst}
                          packSourceIds={brief.packSourceIds}
                          sources={sources}
                        />
                      </p>
                    ) : null}
                  </dd>
                </div>
              );
            })}
          </dl>
        </div>
      ) : null}

      <WrittenBy provider={provider} wasBackup={wasBackup} edited={edited} />
    </div>
  );
}
