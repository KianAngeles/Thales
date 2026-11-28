"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  startTransition,
  useActionState,
  useEffect,
  useId,
  useState,
} from "react";
import { DraftAssistMode } from "@prisma/client";
import {
  generateSectionDraftAction,
  setSectionAssistModeAction,
  type DraftFormState,
} from "@/src/features/research/actions/draft";
import {
  ASSIST_MODE_LABELS,
  ASSIST_MODE_DESCRIPTIONS,
  ASSIST_MODE_ORDER,
  formatAssistCost,
  unavailableReason,
} from "@/src/features/research/domain/assist-mode";
import type { SectionAssist } from "@/src/features/research/domain/assist-mode";
import { RESEARCH_DRAFT_MODE_OPTIONS } from "@/src/features/settings/domain/defaults";
import type { ClaimSourceLabel } from "@/src/features/research/ui/claim-chip";
import { SectionProse } from "@/src/features/research/ui/section-prose";
import { Button } from "@/src/ui/button";
import { Card } from "@/src/ui/card";
import { Spinner } from "@/src/ui/spinner";

// How much help one section gets, and asking for it (R5-9).
//
// D4 made visible. The rule is `domain/assist-mode.ts`'s, computed on the
// server for this section (`readSectionAssist`) and only drawn here:
//
// - **Only what the preference permits is shown.** A mode the student's AI
//   writing help setting excludes is not in the list at all; a line says which
//   setting hid it and where to change it.
// - **A mode the section's sources rule out is shown, disabled, with the
//   reason** — the same sentence the server gate refuses a request with.
// - **The selection is the section's own stored mode**: Coach until the
//   student picks otherwise, never inherited from another section.
// - **Draft is a deliberate choice.** Picking it asks first, says what it
//   means for this section's record, and only then switches. It never drifts
//   on: nothing here sets it but that confirmation.
// - **One section.** Every request names the section in view and no other;
//   there is no control here, or anywhere on this screen, that generates for
//   more than one.
// - **The cost before the click.** The action reprices the section and asks
//   for another confirmation if the displayed hold is too low.

const numberFormat = new Intl.NumberFormat("en-US");

const GENERATE_LABELS: Record<DraftAssistMode, string> = {
  COACH: "Ask the coach",
  STRUCTURE: "Generate a scaffold",
  DRAFT: "Generate a draft",
};

function listed(modes: readonly DraftAssistMode[]): string {
  const labels = modes.map((mode) => ASSIST_MODE_LABELS[mode]);

  return labels.length > 1
    ? `${labels.slice(0, -1).join(", ")} and ${labels[labels.length - 1]}`
    : labels.join("");
}

function sectionForm(
  projectId: string,
  sectionId: string,
  mode: DraftAssistMode,
) {
  const data = new FormData();

  data.set("projectId", projectId);
  data.set("sectionId", sectionId);
  data.set("mode", mode);

  return data;
}

export function AssistModePicker({
  projectId,
  sectionId,
  sectionTitle,
  assist,
  previewMode,
  hasAiText,
  unsavedText,
  remainingCredits,
  allowanceCredits,
  sources,
}: {
  projectId: string;
  sectionId: string;
  sectionTitle: string;
  assist: SectionAssist;
  previewMode?: DraftAssistMode;
  /** Whether the AI column already holds text a generation would replace. */
  hasAiText: boolean;
  /** Whether the student's column has changes Coach would not see. */
  unsavedText: boolean;
  remainingCredits: number;
  allowanceCredits: number;
  /** Every source in this project, for the chips in Coach's answer. */
  sources: Map<string, ClaimSourceLabel>;
}) {
  const ids = useId();
  const router = useRouter();
  const [modeState, chooseMode, choosing] = useActionState<
    DraftFormState,
    FormData
  >(setSectionAssistModeAction, {});
  const [generated, generate, generating] = useActionState<
    DraftFormState & { renderedHold?: number },
    { formData: FormData; renderedHold: number | undefined }
  >(
    async (_previous, { formData, renderedHold }) => ({
      ...await generateSectionDraftAction({}, formData),
      renderedHold,
    }),
    {},
  );
  const [confirmingDraft, setConfirmingDraft] = useState(false);
  const [confirmingReplace, setConfirmingReplace] = useState(false);
  const [previewDismissed, setPreviewDismissed] = useState(false);

  // Coach writes nothing, so nothing revalidates the page after it runs. The
  // allowance it spent should still show.
  useEffect(() => {
    if (generated.coach) {
      router.refresh();
    }
  }, [generated, router]);

  const current = assist.assistMode;
  const offered = new Map(assist.offered.map((entry) => [entry.mode, entry]));
  const preview = !previewDismissed && previewMode && previewMode !== current && offered.get(previewMode)?.available
    ? previewMode : undefined;
  const displayed = preview ?? current;
  const showDraftConfirmation = confirmingDraft || preview === DraftAssistMode.DRAFT;
  const hidden = ASSIST_MODE_ORDER.filter((mode) => !offered.has(mode));
  const preferenceLabel =
    RESEARCH_DRAFT_MODE_OPTIONS.find(
      (option) => option.value === assist.preference,
    )?.label ?? "Coach only";

  const currentOffer = offered.get(current);
  const renderedHold = assist.holds[current];
  const updatedQuote = generated.updatedQuote;
  const quoteForCurrent = updatedQuote?.sectionId === sectionId && updatedQuote.mode === current
    ? updatedQuote
    : undefined;
  // A newer editor render can bring its own estimate, for example after a save.
  const hold = generated.renderedHold === renderedHold
    ? quoteForCurrent?.credits ?? renderedHold
    : renderedHold;
  const busy = choosing || generating;

  // Why the section's own mode cannot generate right now, if it cannot.
  const blocked = !assist.hasResearchQuestion
    ? "Save a research question on the Question tab first. A section has to be about something."
    : !currentOffer
      ? unavailableReason(current, "preference")
      : !currentOffer.available
        ? unavailableReason(current, currentOffer.reason)
        : hold !== undefined && hold > remainingCredits
          ? `This needs up to ${numberFormat.format(hold)} credits and you have ${numberFormat.format(remainingCredits)} left today.`
          : null;
  const generationDisabled = busy || blocked !== null || hold === undefined;

  function pick(mode: DraftAssistMode) {
    if (busy) return;
    setPreviewDismissed(true);
    setConfirmingDraft(false);
    if (mode === current) return;

    // Draft is never one click away: it asks first, below.
    if (mode === DraftAssistMode.DRAFT) {
      setConfirmingDraft(true);
      return;
    }

    startTransition(() => chooseMode(sectionForm(projectId, sectionId, mode)));
  }

  function runGeneration() {
    if (hold === undefined) return;
    const formData = sectionForm(projectId, sectionId, current);
    formData.set("quotedCredits", String(hold));
    setConfirmingReplace(false);
    startTransition(() => generate({ formData, renderedHold }));
  }

  return (
    <div className="space-y-4">
      <Card tone="quiet" className="space-y-5">
        <fieldset className="space-y-3" disabled={busy}>
          <legend className="mb-3 font-sans text-sm font-semibold text-foreground">
            AI help for this section
          </legend>

          <div className="space-y-2">
            {assist.offered.map((entry) => {
              const checked = entry.mode === displayed;
              const inputId = `${ids}-${entry.mode}`;
              const holdForMode = entry.mode === current ? hold : assist.holds[entry.mode];

              return (
                <label
                  key={entry.mode}
                  htmlFor={inputId}
                  className={[
                    "flex gap-3 rounded-2xl border px-3.5 py-3 transition-colors",
                    checked
                      ? "border-primary/40 bg-primary/[0.06]"
                      : "border-border bg-surface",
                    entry.available
                      ? "cursor-pointer hover:border-primary/30"
                      : "cursor-not-allowed",
                  ].join(" ")}
                >
                  <input
                    id={inputId}
                    type="radio"
                    name={`${ids}-mode`}
                    value={entry.mode}
                    checked={checked}
                    disabled={!entry.available}
                    onChange={() => pick(entry.mode)}
                    className="mt-1 size-4 shrink-0 accent-primary"
                  />
                  <span className="min-w-0 space-y-0.5">
                    <span className="flex flex-wrap items-baseline gap-x-2">
                      <span
                        className={[
                          "text-sm font-semibold",
                          entry.available ? "text-foreground" : "text-muted",
                        ].join(" ")}
                      >
                        {ASSIST_MODE_LABELS[entry.mode]}
                      </span>
                      {entry.available && holdForMode !== undefined ? (
                        <span className="text-xs tabular-nums text-muted">
                          {formatAssistCost(holdForMode)}
                        </span>
                      ) : null}
                    </span>
                    <span className="block text-xs leading-5 text-muted">
                      {ASSIST_MODE_DESCRIPTIONS[entry.mode]}
                    </span>
                    {entry.available ? null : (
                      <span className="block text-xs leading-5 text-warning">
                        {unavailableReason(entry.mode, entry.reason)}
                      </span>
                    )}
                  </span>
                </label>
              );
            })}
          </div>

          {hidden.length > 0 ? (
            <p className="text-xs leading-5 text-muted">
              {`${listed(hidden)} ${hidden.length === 1 ? "isn't" : "aren't"} offered: your AI writing help setting is “${preferenceLabel}”. `}
              <Link
                href="/settings"
                className="font-semibold text-foreground underline decoration-border underline-offset-2 hover:decoration-foreground"
              >
                Change it in Settings › Research
              </Link>
            </p>
          ) : null}
        </fieldset>

        {showDraftConfirmation ? (
          <div
            role="group"
            aria-labelledby={`${ids}-draft-title`}
            className="space-y-3 rounded-2xl border border-primary/25 bg-primary/[0.06] px-4 py-3"
          >
            <p
              id={`${ids}-draft-title`}
              className="text-sm font-semibold text-foreground"
            >
              {`Turn on Draft for “${sectionTitle}”?`}
            </p>
            <p className="text-sm leading-6 text-muted">
              Draft writes full prose for this one section, from its own
              sources, into the AI column, never into your writing. If you
              generate a draft, this section&apos;s AI-use record says Draft
              from then on, even if you switch back.
            </p>
            <div className="flex flex-wrap gap-2">
              <Button
                size="sm"
                disabled={busy}
                onClick={() => {
                  setConfirmingDraft(false);
                  startTransition(() =>
                    chooseMode(
                      sectionForm(projectId, sectionId, DraftAssistMode.DRAFT),
                    ),
                  );
                }}
              >
                Turn on Draft for this section
              </Button>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => { setConfirmingDraft(false); setPreviewDismissed(true); }}
              >
                {`Keep ${ASSIST_MODE_LABELS[current]}`}
              </Button>
            </div>
          </div>
        ) : null}

        {preview && !showDraftConfirmation ? (
          <div className="flex flex-wrap gap-2">
            <Button size="sm" disabled={busy} onClick={() =>
              startTransition(() => chooseMode(sectionForm(projectId, sectionId, preview)))
            }>
              {"Use " + ASSIST_MODE_LABELS[preview] + " for this section"}
            </Button>
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => setPreviewDismissed(true)}>
              {"Keep " + ASSIST_MODE_LABELS[current]}
            </Button>
          </div>
        ) : null}

        {modeState.message ? (
          <p className="rounded-2xl border border-error/15 bg-error/10 px-4 py-3 text-sm leading-6 text-error">
            {modeState.message}
          </p>
        ) : null}

        {!currentOffer ? (
          <p className="rounded-2xl border border-warning/25 bg-warning/10 px-4 py-3 text-sm leading-6 text-foreground">
            {`This section is set to ${ASSIST_MODE_LABELS[current]}, which your AI writing help setting no longer allows. Choose a mode above to ask for help again.`}
          </p>
        ) : null}

        {!preview && <div className="space-y-3 border-t border-border/60 pt-4">
          {confirmingReplace ? (
            <div className="space-y-3 rounded-2xl border border-warning/25 bg-warning/10 px-4 py-3">
              <p className="text-sm leading-6 text-foreground">
                This replaces the AI text in this section. Your writing
                isn&apos;t touched.
              </p>
              <div className="flex flex-wrap gap-2">
                <Button size="sm" disabled={generationDisabled} onClick={runGeneration}>
                  Replace the AI text
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => setConfirmingReplace(false)}
                >
                  Cancel
                </Button>
              </div>
            </div>
          ) : (
            <Button
              size="sm"
              variant={
                current === DraftAssistMode.COACH ? "secondary" : "primary"
              }
              disabled={generationDisabled}
              onClick={() =>
                current !== DraftAssistMode.COACH && hasAiText
                  ? setConfirmingReplace(true)
                  : runGeneration()
              }
            >
              {generating ? <Spinner className="size-4 animate-spin" /> : null}
              {generating ? "Working…" : GENERATE_LABELS[current]}
            </Button>
          )}

          {blocked ? (
            <p className="text-xs leading-5 text-warning">{blocked}</p>
          ) : hold !== undefined ? (
            <p className="text-xs leading-5 text-muted">
              <span className="tabular-nums">
                {`We set aside up to ${numberFormat.format(hold)} of the ${numberFormat.format(remainingCredits)} credits you have left today (${numberFormat.format(allowanceCredits)} a day).`}
              </span>{" "}
              {current === DraftAssistMode.DRAFT
                ? "Your charge is limited to this amount."
                : "You're charged for actual usage."}
            </p>
          ) : null}

          {quoteForCurrent ? (
            <p role="status" className="text-xs leading-5 text-foreground">
              The credit estimate changed. Review the updated amount before trying again.
            </p>
          ) : null}

          {current === DraftAssistMode.COACH && unsavedText ? (
            <p className="text-xs leading-5 text-muted">
              The coach reads your saved text. Save first to include your latest
              changes.
            </p>
          ) : null}

          {generated.message ? (
            <p className="rounded-2xl border border-error/15 bg-error/10 px-4 py-3 text-sm leading-6 text-error">
              {generated.message}
            </p>
          ) : null}
        </div>}
      </Card>

      {generated.coach ? (
        <section
          aria-labelledby={`${ids}-coach`}
          className="space-y-3 rounded-2xl border border-border bg-surface px-4 py-3"
        >
          <div className="space-y-0.5">
            <h4
              id={`${ids}-coach`}
              className="font-sans text-sm font-semibold tracking-normal text-foreground"
            >
              From the coach
            </h4>
            <p className="text-xs leading-5 text-muted">
              Questions for you to answer. They aren&apos;t saved, and never go
              into your section.
            </p>
          </div>

          {generated.coach.points.length === 0 ? (
            <p className="text-sm leading-6 text-muted">
              The coach had no questions this time.
            </p>
          ) : (
            <ol className="space-y-4">
              {generated.coach.points.map((point, index) => (
                <li key={index} className="space-y-1.5 text-sm leading-6">
                  <p className="font-semibold text-foreground">
                    <SectionProse
                      projectId={projectId}
                      text={point.decision}
                      sources={sources}
                    />
                  </p>
                  {point.considerations.length > 0 ? (
                    <ul className="list-disc space-y-1 pl-5 text-muted">
                      {point.considerations.map((item, position) => (
                        <li key={position}>
                          <SectionProse
                            projectId={projectId}
                            text={item}
                            sources={sources}
                          />
                        </li>
                      ))}
                    </ul>
                  ) : null}
                  {point.justifyAgainst ? (
                    <p className="text-muted">
                      <span className="font-semibold text-foreground">
                        Be ready for:{" "}
                      </span>
                      <SectionProse
                        projectId={projectId}
                        text={point.justifyAgainst}
                        sources={sources}
                      />
                    </p>
                  ) : null}
                </li>
              ))}
            </ol>
          )}
        </section>
      ) : null}
    </div>
  );
}
