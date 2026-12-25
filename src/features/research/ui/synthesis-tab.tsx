import { ResearchArtifactKind } from "@prisma/client";
import Link from "next/link";
import { researchAnalysisActions } from "@/src/features/research/domain/landing-actions";
import type { CoverageWarning } from "@/src/features/research/domain/coverage";
import type { MatrixRow } from "@/src/features/research/domain/matrix";
import {
  readContradictions,
  readGapAnalysis,
  readThemeMap,
  type ThemeMap,
} from "@/src/features/research/domain/synthesis";
import type { ResearchArtifactRow } from "@/src/features/research/server/artifacts";
import type { Staleness } from "@/src/features/research/server/staleness";
import { ArtifactEditor } from "@/src/features/research/ui/artifact-editor";
import type { ClaimSourceLabel } from "@/src/features/research/ui/claim-chip";
import { ContradictionsView } from "@/src/features/research/ui/contradictions";
import { CoverageWarnings } from "@/src/features/research/ui/coverage-warnings";
import { GapAnalysisView } from "@/src/features/research/ui/gap-analysis";
import { LiteratureMatrix } from "@/src/features/research/ui/literature-matrix";
import { StalenessBanner } from "@/src/features/research/ui/staleness-banner";
import { SynthesisPanel } from "@/src/features/research/ui/synthesis-panel";
import { ThemeMapView } from "@/src/features/research/ui/theme-map";
import { Card } from "@/src/ui/card";
import { buttonVariants } from "@/src/ui/button";

// The Synthesis tab, assembled on the server.
//
// The ordering is the argument. The matrix and the coverage warnings come
// first because they cost nothing and are true of the student's own uploads;
// the generated analysis comes after, behind a control that states its price.
// A tab that led with the AI output would teach a student that the expensive
// half is the valuable half, and for a literature review it is the other way
// round — the grid is what their supervisor asks for.

export function SynthesisTab({
  projectId,
  projectTitle,
  rows,
  themeMap,
  warnings,
  staleness,
  artifacts,
  sourceLabels,
  qualifyingSourceIds,
  hasResearchQuestion,
  price = null,
  remainingCredits,
  allowanceCredits,
  chatHref,
  view,
}: {
  projectId: string;
  projectTitle: string;
  rows: MatrixRow[];
  themeMap: ThemeMap | null;
  warnings: CoverageWarning[];
  staleness: Staleness | null;
  artifacts: ResearchArtifactRow[];
  sourceLabels: Map<string, ClaimSourceLabel>;
  /** Sources that would enter a run now — the staleness comparison's right side. */
  qualifyingSourceIds: string[];
  hasResearchQuestion: boolean;
  /** The most a run can cost, or null when this tab isn't open or can't run. */
  price?: number | null;
  remainingCredits: number;
  allowanceCredits: number;
  chatHref: string;
  view?: string;
}) {
  const byKind = new Map(artifacts.map((artifact) => [artifact.kind, artifact]));
  const themeArtifact = byKind.get(ResearchArtifactKind.THEME_MAP);
  const contradictionArtifact = byKind.get(ResearchArtifactKind.CONTRADICTIONS);
  const gapArtifact = byKind.get(ResearchArtifactKind.GAP_ANALYSIS);
  const available = {
    "synthesis-gaps": Boolean(themeArtifact && gapArtifact),
    "synthesis-contradictions": Boolean(themeArtifact && contradictionArtifact),
    "synthesis-themes": Boolean(themeArtifact),
    "synthesis-matrix": true,
  };
  const missingResult = researchAnalysisActions.find(({ id }) => id === view && !available[id]);

  return (
    <div className="space-y-8">
      <Card id="synthesis-matrix" tone="quiet" className="scroll-mt-6">
        <LiteratureMatrix rows={rows} projectTitle={projectTitle} />
      </Card>

      <Card tone="quiet">
        <CoverageWarnings warnings={warnings} />
      </Card>

      {staleness ? <StalenessBanner staleness={staleness} /> : null}

      {missingResult ? (
        <Card id={missingResult.id} tone="quiet" className="scroll-mt-6 space-y-1">
          <h3 className="font-sans text-ui font-semibold">
            {missingResult.id === "synthesis-gaps" ? "Gap analysis" : missingResult.label}
          </h3>
          <p className="text-ui text-muted">Run synthesis below to generate this result.</p>
        </Card>
      ) : null}
      <SynthesisPanel
        projectId={projectId}
        qualifyingCount={qualifyingSourceIds.length}
        hasResult={Boolean(themeArtifact)}
        price={price}
        remainingCredits={remainingCredits}
        allowanceCredits={allowanceCredits}
      >
        {themeArtifact ? (
          <div className="space-y-8">
            <Card id="synthesis-themes" tone="quiet" className="scroll-mt-6">
              <ArtifactEditor
                projectId={projectId}
                artifactId={themeArtifact.id}
                content={themeArtifact.content}
                editedAt={themeArtifact.editedAt}
                provider={themeArtifact.provider}
                wasBackup={themeArtifact.wasBackup}
              >
                <ThemeMapView
                  projectId={projectId}
                  themeMap={themeMap ?? readThemeMap(themeArtifact.content)}
                  sources={sourceLabels}
                  packSourceIds={themeArtifact.sourceIds}
                />
              </ArtifactEditor>
            </Card>

            {contradictionArtifact ? (
              <Card id="synthesis-contradictions" tone="quiet" className="scroll-mt-6">
                <ArtifactEditor
                  projectId={projectId}
                  artifactId={contradictionArtifact.id}
                  content={contradictionArtifact.content}
                  editedAt={contradictionArtifact.editedAt}
                  provider={contradictionArtifact.provider}
                  wasBackup={contradictionArtifact.wasBackup}
                >
                  <ContradictionsView
                    projectId={projectId}
                    contradictions={readContradictions(
                      contradictionArtifact.content,
                    )}
                    sources={sourceLabels}
                    packSourceIds={contradictionArtifact.sourceIds}
                  />
                </ArtifactEditor>
              </Card>
            ) : null}

            {gapArtifact ? (
              <Card id="synthesis-gaps" tone="quiet" className="scroll-mt-6">
                <ArtifactEditor
                  projectId={projectId}
                  artifactId={gapArtifact.id}
                  content={gapArtifact.content}
                  editedAt={gapArtifact.editedAt}
                  provider={gapArtifact.provider}
                  wasBackup={gapArtifact.wasBackup}
                >
                  <GapAnalysisView
                    projectId={projectId}
                    gapAnalysis={readGapAnalysis(gapArtifact.content)}
                    sources={sourceLabels}
                    hasResearchQuestion={hasResearchQuestion}
                    packSourceIds={gapArtifact.sourceIds}
                  />
                </ArtifactEditor>
              </Card>
            ) : null}
          </div>
        ) : null}
      </SynthesisPanel>

      <Link href={chatHref} className={buttonVariants({ variant: "secondary", size: "sm" })}>
        Ask about these sources
      </Link>
    </div>
  );
}
