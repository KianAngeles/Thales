import Link from "next/link";
import { Fragment } from "react";
import type { CitationStyle } from "@prisma/client";
import { CITATION_STYLE_LABELS } from "@/src/features/research/domain/labels";
import { DEFENSE_GROUPS } from "@/src/features/research/domain/review";
import type { buildAiUseAppendix } from "@/src/features/research/domain/ai-use-appendix";
import type { prepareProjectReview } from "@/src/features/research/server/readiness";
import type { buildProjectReferences } from "@/src/features/research/server/references";
import type { ClaimSourceLabel } from "@/src/features/research/ui/claim-chip";
import { SectionProse } from "@/src/features/research/ui/section-prose";
import { ReviewRun } from "@/src/features/research/ui/review-run";
import { Button } from "@/src/ui/button";

const panel = "min-w-0 space-y-5 rounded-panel border border-border bg-surface p-5 sm:p-6";
const heading = "text-title font-semibold leading-tight";
const link = "font-medium text-foreground underline decoration-primary/40 underline-offset-4 hover:decoration-primary";
// A link that stands on its own in a row rather than inside a sentence takes
// a 44px tap area on touch screens.
const rowLink = link + " touch-target rounded-row";
const descriptions = { alignment: "Alignment", methodology: "Methodology", evidence: "Evidence" };

export function ReviewTab({
  projectId, style, review, references, appendix, sources, remaining, archived,
}: {
  projectId: string;
  style: CitationStyle;
  review: Pick<ReturnType<typeof prepareProjectReview>, "report" | "saved" | "revision" | "blocked" | "estimate">;
  references: ReturnType<typeof buildProjectReferences>["entries"];
  appendix: ReturnType<typeof buildAiUseAppendix>;
  sources: Map<string, ClaimSourceLabel>;
  remaining: number;
  archived: boolean;
}) {
  const { report, saved } = review;
  const root = "/research/" + projectId;
  const download = "/api/research/" + projectId + "/export";
  const sectionTitles = new Map(report.sections.map(({ sectionId, title }) => [sectionId, title]));
  function sectionLink(id: string) {
    const title = sectionTitles.get(id);
    return title ? <Link className={rowLink} href={root + "?panel=draft&section=" + id}>{title}</Link>
      : <span className="text-muted">Section removed</span>;
  }
  function sourceLinks(ids: string[]) {
    return ids.map((id, index) => (
      <Fragment key={id}>
        {index > 0 ? ", " : null}
        <Link className={rowLink} href={root + "/sources/" + id}>{sources.get(id)?.title ?? "Source"}</Link>
      </Fragment>
    ));
  }

  return (
    <div className="grid items-start gap-5 @3xl/panel:grid-cols-[minmax(0,1.45fr)_minmax(0,1fr)]">
      <div className="space-y-5">
        <section className={panel} aria-labelledby="review-readiness">
          <div className="space-y-2">
            <h2 id="review-readiness" className={heading + " scroll-mt-6"}>Readiness</h2>
            <p className="text-ui leading-6 text-muted">
              {report.mode === "structure-only" ? "Structure only. Save your own writing to check draft coverage."
                : "Coverage checks use your saved writing. Matching terms can help you spot gaps to investigate."}
            </p>
          </div>
          {report.missingResearchQuestion ? (
            <p className="text-ui"><Link className={link} href={root + "?panel=question"}>Save a research question</Link> to give the paper a clear focus.</p>
          ) : null}
          {report.sections.length ? (
            <ul className="divide-y divide-border border-y border-border">
              {report.sections.map((section) => (
                <li key={section.sectionId} className="space-y-1 py-3">
                  <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 text-ui">
                    {sectionLink(section.sectionId)}
                    <span className="tabular-nums text-muted">
                      {section.wordCount} {section.wordCount === 1 ? "word" : "words"}
                      {section.wordTarget ? " · target " + section.wordTarget : ""}
                    </span>
                  </div>
                  <p className="text-ui leading-6">
                    {[
                      section.wordCount === 0 ? "No student writing" : null,
                      !section.hasBrief ? "No section brief" : null,
                      section.briefTerms === "no-matching-terms" ? "Review alignment with the section brief" : null,
                      section.assignedSourceIds.length === 0 ? "No assigned sources" : null,
                      section.unresolvedCitations.length ? section.unresolvedCitations.length + " unresolved citation markers" : null,
                    ].filter(Boolean).join(" · ") || "Brief and source assignments present"}
                  </p>
                </li>
              ))}
            </ul>
          ) : <p className="text-ui"><Link className={link} href={root + "?panel=outline"}>Add sections in Outline</Link> to check their coverage here.</p>}
          <div className="space-y-3 text-ui leading-6">
            {report.subQuestions.filter((item) => item.sectionIdsWithMatchingTerms?.length === 0).map(({ question }, index) => (
              <p key={index}><span className="font-semibold">Check sub-question coverage.</span> No matching terms found for “{question}”</p>
            ))}
            {report.unassignedSourceIds.length ? <p><span className="font-semibold">Unassigned sources.</span> {sourceLinks(report.unassignedSourceIds)}</p> : null}
            {report.uncitedSourceIds?.length ? <p><span className="font-semibold">Sources missing from the draft.</span> {sourceLinks(report.uncitedSourceIds)}</p> : null}
          </div>
        </section>
        <section className={panel} aria-labelledby="review-ai">
          <div className="space-y-2">
            <h2 id="review-ai" className={heading + " scroll-mt-6"}>AI review and defense questions</h2>
            <p className="text-ui leading-6 text-muted">One run checks alignment, methodology and evidence and prepares questions linked to your sections.</p>
          </div>
          <ReviewRun projectId={projectId} revision={review.revision} estimate={archived ? null : review.estimate?.credits ?? null}
            remaining={remaining} hasSaved={Boolean(saved)} blocked={archived ? "Restore this project before running the AI review." : review.blocked} />
          {saved ? (
            <div className="space-y-5 border-t border-border pt-4">
              {saved.outdated ? <p className="text-ui font-medium text-warning">The project has changed since this review. Run it again to update the findings.</p> : null}
              <p className="text-meta leading-5 text-muted">
                {saved.provider === "GEMINI" ? "Gemini" : saved.provider === "GROQ" ? "Groq" : "OpenRouter"}
                {" · " + saved.model + " · " + saved.sourceCount + (saved.sourceCount === 1 ? " source card" : " source cards")}
                {saved.excerptedSections ? " · " + saved.excerptedSections + " sections reviewed from excerpts" : ""}
                {saved.degraded ? " · Some source cards used partial evidence" : ""}
              </p>
              <div className="space-y-3">
                <h3 className="text-reading font-semibold">Findings</h3>
                {saved.findings.length ? <ul className="space-y-4">
                  {saved.findings.map(({ kind, sectionId, note }, index) => (
                    <li key={index} className="space-y-1 text-ui leading-6">
                      <div className="flex flex-wrap gap-x-2">
                        <span className="font-semibold">{descriptions[kind]}</span>
                        {sectionLink(sectionId)}
                      </div>
                      <p><SectionProse projectId={projectId} text={note} sources={sources} /></p>
                    </li>
                  ))}
                </ul> : <p className="text-ui text-muted">The review returned no specific findings from the available text.</p>}
              </div>
              <div className="space-y-4 border-t border-border pt-4">
                <h3 className="text-reading font-semibold">Defense questions</h3>
                {DEFENSE_GROUPS.map((group) => {
                  const questions = saved.questions.filter((item) => item.group === group);
                  if (!questions.length) return null;
                  return (
                    <div key={group} className="space-y-2">
                      <h4 className="text-ui font-semibold capitalize">{group}</h4>
                      <ol className="list-decimal space-y-2 pl-5 text-ui leading-6">
                        {questions.map(({ sectionId, question }) => (
                          <li key={question}>
                            <SectionProse projectId={projectId} text={question} sources={sources} />
                            <div className="text-meta">{sectionLink(sectionId)}</div>
                          </li>
                        ))}
                      </ol>
                    </div>
                  );
                })}
              </div>
            </div>
          ) : null}
        </section>
      </div>
      <div className="space-y-5">
        <section className={panel} aria-labelledby="review-references">
          <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
            <h2 id="review-references" className={heading}>References</h2>
            {references.length ? <a href={download + "?format=bibtex"} className={rowLink + " text-ui"}>Download BibTeX</a> : null}
          </div>
          <p className="text-ui text-muted">{CITATION_STYLE_LABELS[style]}</p>
          {references.length ? (
            <ul className="divide-y divide-border border-t border-border">
              {references.map(({ id, parts, issues }) => (
                <li key={id} className="space-y-2 py-3 text-ui leading-6 last:pb-0">
                  <p className="break-words">{parts.map((part, index) =>
                    part.kind === "italic" ? <em key={index}>{part.text}</em>
                      : part.kind === "link" ? <a key={index} className={link} href={part.href}>{part.text}</a>
                        : <Fragment key={index}>{part.text}</Fragment>)}</p>
                  {issues.length ? (
                    <p className="text-meta leading-5"><span className="font-semibold text-warning">{issues.join(" · ")}</span>
                      {" · "}<Link className={link} href={root + "/sources/" + id}>Fix metadata<span className="sr-only"> for {sources.get(id)?.title}</span></Link>
                    </p>
                  ) : null}
                </li>
              ))}
            </ul>
          ) : sources.size ? (
            // References are cited works only, so a project with sources can still have none.
            <p className="text-ui text-muted">No references yet. A source appears here once you cite it in your own writing.</p>
          ) : <p className="text-ui"><Link className={link} href={root + "?panel=sources"}>Add a source</Link> to build your references.</p>}
        </section>
        <section className={panel} aria-labelledby="review-export">
          <h2 id="review-export" className={heading}>Export paper</h2>
          <p className="text-ui leading-6 text-muted">Download your saved writing and references as Markdown. Word export requires DOCX conversion tooling. You can convert the Markdown in a compatible editor.</p>
          <form action={download} method="get" className="space-y-4">
            <label className="flex items-start gap-2 text-ui leading-6">
              <input type="checkbox" name="appendix" value="1" className="mt-1 size-4 accent-primary" />
              Include the AI-use appendix
            </label>
            <Button type="submit" size="sm" variant="secondary">Download Markdown</Button>
          </form>
          <details className="space-y-3 border-t border-border pt-4 text-ui leading-6">
            <summary className="cursor-pointer font-semibold">Preview AI-use appendix</summary>
            {appendix.entries.length ? (
              <ul className="space-y-2">
                {appendix.entries.map((entry) => (
                  <li key={entry.sectionId}>{sectionLink(entry.sectionId)}{" — " + entry.description}
                    {entry.firstUsedOn ? " (first recorded " + entry.firstUsedOn + ")." : "."}
                    {entry.current ? " " + entry.current : null}
                  </li>
                ))}
              </ul>
            ) : <p>{appendix.empty}</p>}
            <p className="text-muted">{appendix.scope}</p>
          </details>
        </section>
      </div>
    </div>
  );
}
