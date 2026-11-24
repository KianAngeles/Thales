import { ResearchArtifactKind } from "@prisma/client";
import { researchAnalysisActions } from "@/src/features/research/domain/landing-actions";
import { buildCoverageWarnings } from "@/src/features/research/domain/coverage";
import type { MatrixRow } from "@/src/features/research/domain/matrix";
import type { SubQuestion } from "@/src/features/research/domain/project-fields";
import {
  readContradictions,
  readGapAnalysis,
  readThemeMap,
} from "@/src/features/research/domain/synthesis";
import type { ResearchArtifactRow } from "@/src/features/research/server/artifacts";
import { compareSources } from "@/src/features/research/server/staleness";
import { ArtifactEditor } from "@/src/features/research/ui/artifact-editor";
import type { ClaimSourceLabel } from "@/src/features/research/ui/claim-chip";
import { ContradictionsView } from "@/src/features/research/ui/contradictions";
import { CoverageWarnings } from "@/src/features/research/ui/coverage-warnings";
import { GapAnalysisView } from "@/src/features/research/ui/gap-analysis";
import { LiteratureMatrix } from "@/src/features/research/ui/literature-matrix";
import { StalenessBanner } from "@/src/features/research/ui/staleness-banner";
import { SynthesisPanel } from "@/src/features/research/ui/synthesis-panel";
import type { ProjectResearchChat, ResearchChatThread } from "@/src/features/research/domain/chats";
import { ResearchChatList } from "@/src/features/research/ui/research-chat-list";
import { ResearchChat } from "@/src/features/research/ui/research-chat";
import { ThemeMapView } from "@/src/features/research/ui/theme-map";
import { Card } from "@/src/ui/card";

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
  subQuestions,
  artifacts,
  sourceLabels,
  qualifyingSourceIds,
  hasResearchQuestion,
  remainingCredits,
  allowanceCredits,
  launchToken,
  initialChat,
  chats,
  view,
}: {
  projectId: string;
  projectTitle: string;
  rows: MatrixRow[];
  subQuestions: SubQuestion[];
  artifacts: ResearchArtifactRow[];
  sourceLabels: Map<string, ClaimSourceLabel>;
  /** Sources that would enter a run now — the staleness comparison's right side. */
  qualifyingSourceIds: string[];
  hasResearchQuestion: boolean;
  remainingCredits: number;
  allowanceCredits: number;
  launchToken?: string;
  initialChat: ResearchChatThread | null;
  chats: ProjectResearchChat[];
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

  const themeMap = themeArtifact ? readThemeMap(themeArtifact.content) : null;
  const warnings = buildCoverageWarnings({ rows, subQuestions, themeMap });

  // Computed on read, from the ids the artifact recorded against the ones that
  // qualify now. No job, no stored flag, nothing to drift.
  const staleness = themeArtifact
    ? compareSources(themeArtifact.sourceIds, qualifyingSourceIds)
    : null;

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
          <h3 className="font-sans text-sm font-semibold">
            {missingResult.id === "synthesis-gaps" ? "Gap analysis" : missingResult.label}
          </h3>
          <p className="text-sm text-muted">Run synthesis below to generate this result.</p>
        </Card>
      ) : null}
      <SynthesisPanel
        projectId={projectId}
        qualifyingCount={qualifyingSourceIds.length}
        hasResult={Boolean(themeArtifact)}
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

      <div id="research-chat" className="grid scroll-mt-6 gap-5 xl:grid-cols-[minmax(12rem,1fr)_minmax(0,2fr)]">
        <ResearchChatList projectId={projectId} chats={chats} activeSessionId={initialChat?.id} />
        <Card tone="quiet" className="min-w-0">
          <ResearchChat
            key={initialChat?.id ?? launchToken ?? "new"}
            projectId={projectId}
            sourceCount={qualifyingSourceIds.length}
            launchToken={initialChat ? undefined : launchToken}
            sessionId={initialChat?.id}
            title={initialChat?.title}
            initialTurns={initialChat?.turns}
          />
        </Card>
      </div>
    </div>
  );
}
