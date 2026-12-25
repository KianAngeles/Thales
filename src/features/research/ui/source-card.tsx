import { findingPage, type FindingPageSource } from "@/src/features/research/domain/finding-page";
import { shownCard, type SourceCard } from "@/src/features/research/domain/source-card";
import { readByLine } from "@/src/features/research/domain/written-by";
import { partialReadNote } from "@/src/features/research/domain/read-parts";
import { Badge } from "@/src/ui/badge";
import { formatDateTime } from "@/src/ui/format/dates";

// The cached structured read, rendered.
//
// The provenance line is not decoration. A card built from extracted text can
// be wrong in ways the student cannot see — a table the extraction flattened,
// a column it read across — and the badge is what tells them which sentences
// to check against the PDF sitting beside it.

function Section({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <section className="space-y-2">
      <h4 className="text-label font-medium text-faint">
        {title}
      </h4>
      {children}
    </section>
  );
}

export function SourceCardView({
  card: stored,
  pageSource,
  provider,
  degradedGrounding,
  partialRead = false,
  generatedAt,
  editedAt,
  predatesEmptyFields = false,
  highlight,
}: {
  card: SourceCard;
  /** Decides which page each finding shows. */
  pageSource: FindingPageSource;
  provider: string | null;
  degradedGrounding: boolean;
  /**
   * Part of the paper was left out. Which parts is on the card when it was cut
   * by section; otherwise it is the start and end, with the middle left out.
   */
  partialRead?: boolean;
  generatedAt: Date | null;
  editedAt: Date | null;
  /** Built under card rules that filled empty fields with filler (#99). */
  predatesEmptyFields?: boolean;
  /**
   * A finding to pick out: the one a chat citation opened, when the source
   * has no file or text to open it in. `anchorId` lets the link land on it.
   */
  highlight?: { findingId: string; anchorId?: string };
}) {
  const readBy = readByLine(provider);
  const card = shownCard(stored, editedAt);
  const method = Object.entries({
    Design: card.method.design,
    Sample: card.method.sample,
    Instrument: card.method.instrument,
    Setting: card.method.setting,
    "Data from": card.method.yearOfData,
  }).filter(([, value]) => value.length > 0);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-2">
        {editedAt ? (
          <Badge size="sm" tone="neutral">
            Corrected by you
          </Badge>
        ) : degradedGrounding ? (
          <Badge size="sm" tone="warning">
            From extracted text
          </Badge>
        ) : (
          <Badge size="sm" tone="success">
            Read from the PDF
          </Badge>
        )}

        {partialRead ? (
          <Badge size="sm" tone="warning">
            Partial read
          </Badge>
        ) : null}

        {generatedAt ? (
          <span className="text-meta font-medium text-muted">
            {`Generated ${formatDateTime(generatedAt)}`}
          </span>
        ) : null}
      </div>

      {/* The degraded warning is retired by a hand-edit, which is the
          `QuizQuestion.editedAt` contract: the warning says nobody has checked
          what the extraction produced, and somebody now has. */}
      {degradedGrounding && !editedAt ? (
        <p className="rounded-panel border border-warning/45 px-4 py-3 text-ui leading-6 text-warning">
          This card was written from text pulled out of the PDF, not from the
          PDF itself. Tables and figures often survive that badly — check
          anything that looks like a number against the paper beside it.
        </p>
      ) : null}

      {/* Not retired by a hand edit, unlike the degraded warning above:
          correcting what the card says does not read the part of the paper
          the model never saw. */}
      {partialRead ? (
        <p className="rounded-panel border border-warning/45 px-4 py-3 text-ui leading-6 text-warning">
          {card.readParts ? (
            partialReadNote({ readParts: card.readParts, skippedParts: card.skippedParts })
          ) : (
            <>
              This paper was too long to send whole to the free model, so the card
              was written from its beginning and end — the abstract, introduction
              and method, and the discussion and conclusion. The middle, where
              results usually are, was not read. Check the findings against the
              results section of the PDF, or regenerate once a model that takes
              the whole paper is available.
            </>
          )}
        </p>
      ) : null}

      {/* #99. Cards from the first prompt filled fields the paper is silent
          on with sentences true of the whole topic. Existing cards are not
          regenerated behind the student's back — that spends their
          allowance — so the card says what it may be carrying, and the
          regenerate control beside it is the deliberate way out. */}
      {predatesEmptyFields ? (
        <p className="rounded-panel border border-warning/45 px-4 py-3 text-ui leading-6 text-warning">
          This card was built before cards could leave a field empty. Where
          the paper says nothing, it may hold a sentence that is true of the
          whole topic rather than of this paper — and a synthesis will read
          that as the paper agreeing. Check it against the PDF, correct it, or
          regenerate it, which spends one generation.
        </p>
      ) : null}

      {card.objective ? (
        <Section title="What the paper set out to do">
          <p className="text-ui leading-8 text-foreground">{card.objective}</p>
        </Section>
      ) : null}

      {method.length > 0 ? (
        <Section title="Method">
          <dl className="grid gap-3 sm:grid-cols-2">
            {method.map(([label, value]) => (
              <div key={label} className="space-y-1">
                <dt className="text-meta font-semibold text-muted">{label}</dt>
                <dd className="text-ui leading-6 text-foreground">{value}</dd>
              </div>
            ))}
          </dl>
        </Section>
      ) : null}

      {card.findings.length > 0 ? (
        <Section title="What it found">
          <ul className="space-y-2.5">
            {card.findings.map((finding, index) => {
              const highlighted = Boolean(highlight && finding.id && finding.id === highlight.findingId);
              const page = findingPage(pageSource, card, finding);

              // Its claim was only a page.
              if (!finding.claim) return null;

              return (
                <li
                  key={finding.id || `${index}:${finding.claim}`}
                  {...(highlighted
                    ? { id: highlight?.anchorId, "aria-current": true, "data-highlighted-finding": "" }
                    : {})}
                  className={
                    "flex gap-2.5" +
                    (highlighted ? " -mx-2 scroll-mt-14 rounded-control bg-active px-2" : "")
                  }
                >
                  <span
                    aria-hidden
                    className={
                      "mt-2.5 size-1.5 shrink-0 rounded-full " +
                      (highlighted ? "bg-foreground" : "bg-active")
                    }
                  />
                  <p className="text-ui leading-7 text-foreground">
                    {finding.claim}
                    {page ? (
                      <span className="ml-2 text-meta font-medium text-muted">
                        {page}
                      </span>
                    ) : null}
                  </p>
                </li>
              );
            })}
          </ul>
        </Section>
      ) : null}

      {card.limitations.length > 0 ? (
        <Section title="Limitations the paper states">
          <ul className="space-y-1.5">
            {card.limitations.map((limitation, index) => (
              <li key={`${index}:${limitation}`} className="text-ui leading-7 text-muted">
                {limitation}
              </li>
            ))}
          </ul>
        </Section>
      ) : null}

      {card.relevanceToQuestion ? (
        <Section title="Relevance to your question">
          <p className="text-ui leading-8 text-foreground">
            {card.relevanceToQuestion}
          </p>
        </Section>
      ) : null}

      {readBy ? (
        <p className="inline-flex items-center gap-1.5 rounded-full border border-border bg-surface-2 px-2.5 py-1 text-meta font-medium text-muted">
          {readBy}
        </p>
      ) : null}
    </div>
  );
}
