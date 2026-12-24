"use client";

import { useId } from "react";
import { useRouter } from "next/navigation";
import {
  critiqueSectionAction,
  type CritiqueFormState,
} from "@/src/features/research/actions/critique";
import type { CritiqueKind } from "@/src/features/research/domain/critique";
import { SourceChip, type ClaimSourceLabel } from "@/src/features/research/ui/claim-chip";
import { SectionProse } from "@/src/features/research/ui/section-prose";
import {
  PricedSubmitButton,
  usePricedAction,
} from "@/src/features/documents/ui/priced-form";
import { useUsage } from "@/src/features/usage/ui/usage-context";

const KIND_LABELS: Record<CritiqueKind, string> = {
  "unsupported-claim": "Unsupported claim",
  "citation-mismatch": "Citation mismatch",
  "no-topic-sentence": "Missing topic sentence",
  hedging: "Hedging",
  "tense-drift": "Tense drift",
  "unresolved-citation": "Unresolved citation",
  "unchecked-citation": "Citation not checked",
  "named-source": "Source named without a linked citation",
};

const PROVIDER_LABELS = { GEMINI: "Gemini", GROQ: "Groq", OPENROUTER: "OpenRouter" };

/** Feedback on a saved snapshot, never a writer or a replacement-text control. */
export function CritiquePanel({
  projectId,
  sectionId,
  text,
  savedText,
  saving,
  price,
  sources,
}: {
  projectId: string;
  sectionId: string;
  text: string;
  savedText: string;
  saving: boolean;
  /** The most a critique of the saved text can cost, or null with none to read. */
  price: number | null;
  sources: Map<string, ClaimSourceLabel>;
}) {
  const ids = useId();
  const router = useRouter();
  const dirty = text !== savedText;
  const empty = savedText.trim().length === 0;
  const form = usePricedAction(
    async (previous: CritiqueFormState, formData: FormData): Promise<CritiqueFormState> => {
      try {
        const answer = await critiqueSectionAction({}, formData);
        // Nothing ran, so the last comments still stand.
        return answer.quote === undefined ? answer : { ...previous, ...answer };
      } catch {
        return { message: "Critique could not be completed. Your writing is unchanged. Try again in a moment." };
      } finally {
        // Critique writes no section, but its AI call can spend allowance.
        router.refresh();
      }
    },
    { run: price },
    "run",
  );
  const { state: result, formAction: run, pending, message } = form;
  const { usage } = useUsage();
  const outdated = result.findings !== undefined && result.reviewedText !== text;
  const blocked = saving || dirty || empty;

  return (
    <section aria-labelledby={`${ids}-title`} className="space-y-4 border-t border-border pt-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="max-w-prose space-y-1">
          <h3 id={`${ids}-title`} className="font-sans text-ui font-semibold tracking-normal text-foreground">
            Critique your writing
          </h3>
          <p id={`${ids}-help`} className="text-ui leading-6 text-muted">
            Check your saved writing for unsupported claims, citation problems, and clarity.
            Feedback leaves the revision to you. Each run uses your AI allowance.
          </p>
        </div>
        <form action={run}>
          <input type="hidden" name="projectId" value={projectId} />
          <input type="hidden" name="sectionId" value={sectionId} />
          <input type="hidden" name="expectedText" value={savedText} />
          <input type="hidden" name="quotedCredits" value={form.price ?? ""} />
          <PricedSubmitButton
            form={form}
            label={result.findings !== undefined ? "Run critique again" : "Run critique"}
            pendingLabel="Reviewing…"
            variant="secondary"
            size="sm"
            creditsLeft={usage?.remainingCredits}
            disabled={blocked}
            describedBy={`${ids}-help ${ids}-status`}
          />
        </form>
      </div>

      <p id={`${ids}-status`} role="status" className="text-meta leading-5 text-muted">
        {pending
          ? "Reading your saved writing. You can keep writing while critique runs."
          : saving
            ? "Wait for your writing to finish saving before running critique."
            : dirty
              ? "Save your changes before running critique so it reads the writing you see."
              : empty
                ? "Write and save something in Your writing to get feedback."
                : "Available in every assistance mode. Checks claims against this section’s assigned source cards."}
      </p>

      {message ? (
        <p role="alert" className="rounded-panel border border-warning/45 px-4 py-3 text-ui leading-6 text-warning">
          {message}
        </p>
      ) : null}

      {result.findings !== undefined ? (
        <div className="space-y-4" aria-busy={pending}>
          {outdated ? (
            <p role="status" className="rounded-panel border border-warning/45 px-4 py-3 text-ui leading-6 text-warning">
              Your writing has changed since this critique. These comments refer to the earlier version. Save and run critique again for current feedback.
            </p>
          ) : null}
          <div className="space-y-1">
            <p className="text-ui font-semibold text-foreground" role="status">
              {result.findings.length === 0 ? "No issues flagged in this pass" : `${result.findings.length} ${result.findings.length === 1 ? "point" : "points"} to review`}
            </p>
            <p className="text-meta leading-5 text-muted">
              {result.provider ? `Reviewed by ${PROVIDER_LABELS[result.provider]}${result.model ? ` (${result.model})` : ""}. ` : ""}
              {result.sourceCount === 0
                ? "No source cards were available for this section, so claims could not be checked against sources."
                : `Checked against ${result.sourceCount ?? 0} assigned source ${result.sourceCount === 1 ? "card" : "cards"}.`}{" "}
              This feedback does not verify factual accuracy.
            </p>
          </div>

          {result.excludedSources && result.excludedSources.length > 0 ? (
            <div className="space-y-2">
              <h4 className="font-sans text-ui font-semibold tracking-normal text-foreground">Not included</h4>
              <ul className="space-y-2 text-ui leading-6 text-muted">
                {result.excludedSources.map((source) => (
                  <li key={source.id} className="break-words">
                    <SourceChip projectId={projectId} source={{ id: source.id, label: source.title }} />
                    {` · ${source.reason}`}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          {result.findings.length > 0 ? (
            <ol className="divide-y divide-border/60">
              {result.findings.map((finding, index) => (
                <li key={index} className="space-y-2 py-4 first:pt-0 last:pb-0">
                  <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                    <h4 className="font-sans text-ui font-semibold tracking-normal text-foreground">{KIND_LABELS[finding.kind]}</h4>
                    <span className="text-meta text-muted">{finding.paragraph === null ? "Whole section" : `Paragraph ${finding.paragraph}`}</span>
                  </div>
                  {finding.quote ? (
                    <blockquote className="whitespace-pre-wrap break-words text-ui italic leading-7 text-muted">
                      <SectionProse projectId={projectId} text={finding.quote} sources={sources} />
                    </blockquote>
                  ) : null}
                  <p className="whitespace-pre-wrap break-words text-ui leading-7 text-foreground">
                    <SectionProse projectId={projectId} text={finding.note} sources={sources} />
                  </p>
                </li>
              ))}
            </ol>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
