import { ResearchArtifactKind } from "@prisma/client";
import type { ReactNode } from "react";
import type { readOwnedProject } from "@/src/features/research/server/projects";
import type { readOwnedSource } from "@/src/features/research/server/sources";
import type { ReferenceEntry, UncitedSource } from "@/src/features/research/server/references";
import type { prepareProjectReview } from "@/src/features/research/server/readiness";
import type { ResearchArtifactRow } from "@/src/features/research/server/artifacts";
import type { DraftTabSection } from "@/src/features/research/server/section-draft";
import type { OpenFinding } from "@/src/features/research/domain/finding-location";
import { compareSources, describeStaleness } from "@/src/features/research/server/staleness";
import { formatCredits } from "@/src/features/research/domain/assist-mode";
import {
  CITATION_STYLE_LABELS, RESEARCH_LEVEL_LABELS, RESEARCH_PAPER_TYPE_LABELS, RESEARCH_TEMPLATE_LABELS,
} from "@/src/features/research/domain/labels";
import { MIN_SYNTHESIS_SOURCES } from "@/src/features/research/domain/limits";
import { readSourceCard, cardPredatesEmptyFields, shownCard } from "@/src/features/research/domain/source-card";
import { readCredibility } from "@/src/features/research/domain/credibility";
import { getPhases, toPhaseParam } from "@/src/features/research/domain/phases";
import { readSubQuestions } from "@/src/features/research/domain/project-fields";
import { countSourcesMatchingSubQuestion } from "@/src/features/research/domain/coverage";
import type { MatrixRow } from "@/src/features/research/domain/matrix";
import { RESEARCH_DRAFT_MODE_OPTIONS, type ResearchDraftMode } from "@/src/features/settings/domain/defaults";
import { AccessBadge, UnverifiedMetadataBadge } from "@/src/features/research/ui/access-badge";
import { CredibilityNotes } from "@/src/features/research/ui/credibility-notes";
import type { ResearchNoteRow } from "@/src/features/research/ui/note-list";
import { SourceCardView } from "@/src/features/research/ui/source-card";
import { sourceByline, SourceStateBadge } from "@/src/features/research/ui/source-row-presentation";
import { CiteSource, ContextLink, CopyContextReferences } from "@/src/features/research/ui/project-context-panel";
import { ContextSourceReader } from "@/src/features/research/ui/context-source-reader";
import { Badge } from "@/src/ui/badge";
import { buttonVariants } from "@/src/ui/button";

const linkStyle = "text-meta font-medium text-foreground underline decoration-border-stronger underline-offset-4 hover:decoration-foreground focus-visible:outline-2 focus-visible:outline-ring";
const muted = "text-ui text-muted";

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-2 border-t border-border pt-3 first:border-t-0 first:pt-0">
      <h3 className="text-label font-medium text-faint">{title}</h3>
      {children}
    </section>
  );
}

function SummaryItem({ href, label, status, outdated }: { href: string; label: string; status: string; outdated?: boolean }) {
  return (
    <li className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 py-1.5">
      <ContextLink href={href} className="text-ui text-foreground hover:underline focus-visible:outline-2 focus-visible:outline-ring">{label}</ContextLink>
      <span className={"text-meta " + (outdated ? "text-warning" : "text-faint")}>{status}</span>
    </li>
  );
}

export function ContextSourceDetail({ source, notes, finding, askAboutSelection = false }: {
  source: Pick<NonNullable<Awaited<ReturnType<typeof readOwnedSource>>>,
    "id" | "projectId" | "title" | "authors" | "year" | "publication" | "publisher" | "doi" | "url" |
    "origin" | "abstract" | "access" | "state" | "metadataVerified" | "documentId" | "sourceCard" |
    "cardProvider" | "cardDegradedGrounding" | "cardPartialRead" | "cardGeneratedAt" | "cardEditedAt" | "pages">;
  notes: ResearchNoteRow[];
  /** A chat citation's finding, opened at its location (`readProjectContextSource`). */
  finding?: OpenFinding;
  /** The student's "Ask about a selection" setting, for the PDF reader. */
  askAboutSelection?: boolean;
}) {
  const href = "/research/" + source.projectId + "/sources/" + source.id;
  const card = readSourceCard(source.sourceCard);
  const observations = readCredibility({
    year: source.year, publication: source.publication, publisher: source.publisher,
    doi: source.doi, url: source.url, origin: source.origin, sample: card ? shownCard(card, source.cardEditedAt).method.sample : null,
  });

  return (
    <div className="space-y-4">
      <div className="space-y-2">
        <h3 data-source-heading="" tabIndex={-1} className="text-[15px] font-semibold leading-snug text-foreground outline-offset-4">
          {source.title}
        </h3>
        <p className="text-meta text-muted">{sourceByline(source)}</p>
        <div className="flex flex-wrap gap-1.5">
          <AccessBadge tier={source.access} />
          <SourceStateBadge state={source.state} />
          {source.metadataVerified ? <Badge size="sm" tone="success">Metadata verified</Badge> : <UnverifiedMetadataBadge compact />}
        </div>
        <div className="flex flex-wrap gap-2 pt-1">
          <ContextLink href={href} className={buttonVariants({ size: "sm", className: "flex-1 whitespace-nowrap" })}>Open source card</ContextLink>
          {source.documentId && (
            <ContextLink href={href + "#source-reader"} className={buttonVariants({ variant: "secondary", size: "sm", className: "flex-1 whitespace-nowrap" })}>Open PDF</ContextLink>
          )}
        </div>
        <ContextLink href={href + "#source-triage"} className={linkStyle}>Triage</ContextLink>
      </div>
      {finding?.reader && (
        // Keyed on the finding: a new one starts with no miss and no failure.
        <ContextSourceReader key={finding.location.findingId} projectId={source.projectId} sourceId={source.id}
          title={source.title} askAboutSelection={askAboutSelection} location={finding.location} reader={finding.reader} />
      )}
      <Group title="Metadata and credibility">
        {source.publisher && <p className={muted}>{source.publisher}</p>}
        {source.doi && <p className={muted}>DOI {source.doi}</p>}
        {source.abstract && <details className={muted}><summary className="cursor-pointer">Abstract</summary>{source.abstract}</details>}
        <CredibilityNotes observations={observations} />
        <ContextLink href={href + "#source-metadata"} className={linkStyle}>Review metadata</ContextLink>
      </Group>
      <Group title="Source card">
        <ContextLink href={href + "#source-card"} className={linkStyle}>{card ? "Edit card" : "Open card tools"}</ContextLink>
        {card ? (
          <SourceCardView card={card} provider={source.cardProvider}
            pageSource={{ metadataVerified: source.metadataVerified, pages: source.pages, cardEditedAt: source.cardEditedAt }}
            degradedGrounding={source.cardDegradedGrounding} partialRead={source.cardPartialRead}
            generatedAt={source.cardGeneratedAt} editedAt={source.cardEditedAt}
            predatesEmptyFields={cardPredatesEmptyFields(source.sourceCard, source.cardEditedAt)}
            // Nothing to open the finding in: pick it out on the card, where the link lands.
            highlight={finding && !finding.reader ? { findingId: finding.location.findingId, anchorId: "source-reader" } : undefined} />
        ) : <p className={muted}>No source card yet.</p>}
      </Group>
      <Group title="Notes">
        {notes.length ? (
          <ul className="divide-y divide-border">
            {notes.map((note) => (
              <li key={note.id} className="py-2">
                <p className="whitespace-pre-wrap text-ui text-body">{note.content}</p>
                {note.pageRef && <p className="text-meta text-faint">{note.pageRef}</p>}
              </li>
            ))}
          </ul>
        ) : <p className={muted}>No notes for this source yet.</p>}
        <ContextLink href={href + "?note=1#source-notes"} className={linkStyle}>Add a note</ContextLink>
      </Group>
    </div>
  );
}

const synthesisItems = [
  { kind: ResearchArtifactKind.THEME_MAP, anchor: "synthesis-themes", label: "Themes" },
  { kind: ResearchArtifactKind.CONTRADICTIONS, anchor: "synthesis-contradictions", label: "Contradictions" },
  { kind: ResearchArtifactKind.GAP_ANALYSIS, anchor: "synthesis-gaps", label: "Gap analysis" },
] as const;

export function ContextOutputs({ root, drafts, artifacts, rows, qualifyingIds, review, remaining, allowance, archived }: {
  root: string;
  drafts: DraftTabSection[];
  artifacts: ResearchArtifactRow[];
  rows: MatrixRow[];
  qualifyingIds: string[];
  review: { report: ReturnType<typeof prepareProjectReview>["report"]; saved: { outdated: boolean } | null };
  remaining: number;
  allowance: number;
  archived: boolean;
}) {
  const wordCounts = new Map(review.report.sections.map((section) => [section.sectionId, section.wordCount]));
  const hasSynthesis = artifacts.some(({ kind }) => kind === ResearchArtifactKind.THEME_MAP);

  return (
    <div className="space-y-4">
      <Group title="Outline">
        {drafts.length ? (
          <ul className="divide-y divide-border">
            {drafts.map((section) => {
              const words = wordCounts.get(section.id) ?? 0;
              return <SummaryItem key={section.id} href={root + "?panel=draft&section=" + encodeURIComponent(section.id)}
                label={section.title}
                status={words + (words === 1 ? " student word" : " student words") + " · " +
                  (section.aiContent.trim() ? (section.aiContentMode === "DRAFT" ? "AI draft" : "AI writing saved") : "No AI writing")} />;
            })}
          </ul>
        ) : <p className={muted}>No outline sections yet.</p>}
        <ContextLink href={root + "?panel=outline"} className={linkStyle}>Open outline</ContextLink>
      </Group>
      <Group title="Synthesis">
        <ul className="divide-y divide-border">
          {synthesisItems.map(({ kind, anchor, label }) => {
            const artifact = artifacts.find((item) => item.kind === kind);
            const stale = artifact ? describeStaleness(compareSources(artifact.sourceIds, qualifyingIds)) : null;
            return <SummaryItem key={kind} href={root + "?panel=synthesis&view=" + anchor + "#" + anchor} label={label}
              outdated={Boolean(stale)} status={stale ? "Out of date · " + stale : artifact ? "Saved" : "Not generated"} />;
          })}
          <SummaryItem href={root + "?panel=synthesis#synthesis-matrix"} label="Literature matrix"
            status={rows.length ? rows.length + (rows.length === 1 ? " source" : " sources") : "No sources yet"} />
        </ul>
        {!archived && hasSynthesis && qualifyingIds.length >= MIN_SYNTHESIS_SOURCES && (
          <div className="space-y-1">
            <ContextLink href={root + "?panel=synthesis#synthesis-generate"} className={linkStyle}>Regenerate synthesis</ContextLink>
            <p className="text-meta text-faint">One generation. {formatCredits(remaining)} of {formatCredits(allowance)} credits left today.</p>
          </div>
        )}
      </Group>
      <Group title="Review">
        <ul className="divide-y divide-border">
          <SummaryItem href={root + "?panel=review#review-readiness"} label="Readiness"
            status={review.report.mode === "structure-only" ? "Structure only" : "Student draft"} />
          <SummaryItem href={root + "?panel=review#review-ai"} label="AI review" outdated={review.saved?.outdated}
            status={review.saved ? review.saved.outdated ? "Out of date" : "Saved" : "Not run"} />
          <SummaryItem href={root + "?panel=review#review-export"} label="Exports" status="Paper and references" />
        </ul>
      </Group>
    </div>
  );
}

export function ContextCitations({ root, project, references, uncited }: {
  root: string;
  project: Pick<NonNullable<Awaited<ReturnType<typeof readOwnedProject>>>, "id" | "citationStyle">;
  /** Sources cited in the student's own writing: the References list. */
  references: ReferenceEntry[];
  /** Every other non-excluded project source, kept in view below. */
  uncited: UncitedSource[];
}) {
  return (
    <div className="space-y-5">
      <section aria-labelledby="context-references-heading" className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 id="context-references-heading" className="text-label font-medium text-faint">
            {CITATION_STYLE_LABELS[project.citationStyle]} references
          </h3>
          {references.length > 0 && (
            <a href={"/api/research/" + project.id + "/export?format=bibtex"} className={linkStyle}>Download BibTeX</a>
          )}
        </div>
        {references.length > 0 ? (
          <>
            <p className="text-meta text-faint">{references.length} cited in your writing</p>
            <CopyContextReferences text={references.map(({ text }) => text).join("\n\n")} />
            <ol className="divide-y divide-border border-t border-border">
              {references.map(({ id, parts, issues }) => (
                <li key={id} className="space-y-1.5 py-3">
                  <p className="text-meta leading-[1.55] text-body">
                    {parts.map((part, index) => part.kind === "italic" ? <em key={index}>{part.text}</em>
                      : part.kind === "link" ? <a key={index} className={linkStyle} href={part.href}>{part.text}</a>
                      : part.text)}
                  </p>
                  <ReferenceIssues root={root} id={id} issues={issues} />
                </li>
              ))}
            </ol>
          </>
        ) : <p className={muted}>No references yet. A source appears here once you cite it in your own writing.</p>}
      </section>

      {uncited.length > 0 && (
        <section aria-labelledby="context-uncited-heading" className="space-y-2">
          <h3 id="context-uncited-heading" className="text-label font-medium text-faint">
            In project, not cited <span className="font-mono tabular-nums">({uncited.length})</span>
          </h3>
          <ul className="divide-y divide-border border-t border-border">
            {uncited.map(({ id, title, authorLabel, year, issues }) => (
              <li key={id} className="space-y-1 py-3">
                <p className="text-meta font-medium leading-[1.45] text-foreground">{title}</p>
                <p className="text-meta text-faint">{[authorLabel, year ?? "n.d."].filter(Boolean).join(" · ")}</p>
                <ReferenceIssues root={root} id={id} issues={issues} />
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 pt-0.5">
                  <CiteSource sourceId={id} title={title} />
                  <ContextLink href={root + "/sources/" + id} className={linkStyle}>Open source</ContextLink>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

function ReferenceIssues({ root, id, issues }: { root: string; id: string; issues: string[] }) {
  if (!issues.length) return null;
  return (
    <div className="space-y-0.5">
      <p className="text-meta text-warning">{issues.join(" · ")}</p>
      <ContextLink href={root + "/sources/" + id + "#source-metadata"} className={linkStyle}>Fix metadata</ContextLink>
    </div>
  );
}

export function ContextProject({ root, project, rows, writingMode }: {
  root: string;
  project: Pick<NonNullable<Awaited<ReturnType<typeof readOwnedProject>>>,
    "researchQuestion" | "subQuestions" | "field" | "paperType" | "level" | "template" | "citationStyle" | "phase">;
  rows: MatrixRow[];
  writingMode: ResearchDraftMode;
}) {
  const included = rows.filter((row) => row.qualifies);
  const subQuestions = readSubQuestions(project.subQuestions);
  const fields = [
    ["Field", project.field ?? "Not set"],
    ["Paper type", RESEARCH_PAPER_TYPE_LABELS[project.paperType]],
    ["Level", RESEARCH_LEVEL_LABELS[project.level]],
    ["Template", RESEARCH_TEMPLATE_LABELS[project.template]],
    ["Citation style", CITATION_STYLE_LABELS[project.citationStyle]],
  ];

  return (
    <div className="space-y-4">
      <Group title="Research question">
        <p className="text-ui leading-[1.55] text-body">{project.researchQuestion ?? "No research question saved."}</p>
        {subQuestions.length ? (
          <ol className="list-decimal space-y-2 pl-5 text-ui">
            {subQuestions.map(({ question }, index) => {
              const count = countSourcesMatchingSubQuestion(question, included);
              return <li key={index}>
                {question}
                <p className="text-meta text-faint">
                  {count === null ? "Coverage not assessed by keywords" : count + (count === 1 ? " matching source" : " matching sources")}
                </p>
                {count !== null && count <= 1 && <Badge size="sm" tone="warning">Thin coverage</Badge>}
              </li>;
            })}
          </ol>
        ) : <p className={muted}>No sub-questions yet.</p>}
        <ContextLink href={root + "?panel=question"} className={linkStyle}>Open question</ContextLink>
      </Group>
      <Group title="Project details">
        <dl className="divide-y divide-border">
          {fields.map(([label, value]) => (
            <div key={label} className="flex justify-between gap-3 py-1.5 text-ui">
              <dt className="text-faint">{label}</dt><dd className="text-right text-foreground">{value}</dd>
            </div>
          ))}
        </dl>
      </Group>
      <Group title="Phase">
        <ol className="grid grid-cols-2 gap-x-3 gap-y-2 text-meta">
          {getPhases().map(({ phase, label }, index) => (
            <li key={phase} aria-current={project.phase === phase ? "step" : undefined}
              className="flex items-center gap-2 text-muted aria-[current=step]:font-medium aria-[current=step]:text-foreground">
              <span className="w-3.5 shrink-0 font-mono text-label text-faint">{index + 1}</span>
              <ContextLink href={root + "?panel=" + toPhaseParam(phase)} className="rounded-sm hover:underline focus-visible:outline-2 focus-visible:outline-ring">{label}</ContextLink>
            </li>
          ))}
        </ol>
      </Group>
      <Group title="AI writing help">
        <p className={muted}>{RESEARCH_DRAFT_MODE_OPTIONS.find(({ value }) => value === writingMode)?.label}</p>
        <ContextLink href="/settings#research" className={linkStyle}>Research settings</ContextLink>
      </Group>
    </div>
  );
}
