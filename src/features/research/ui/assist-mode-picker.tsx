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
  confirmSectionDraftModeAction,
  generateSectionDraftAction,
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
// - **The selection belongs to this visit.** It starts in Coach or the mode
//   requested by a handoff link. Picking Draft previews it and asks for
//   confirmation before any generation can run.
// - **One section.** Every request names the section in view and no other;
//   there is no control here, or anywhere on this screen, that generates for
//   more than one.
// - **A part's format can hold back Structure and Draft** (piece 2b):
//   `blockedReason` — Per beneficiary with nobody picked — disables both with
//   the sentence the server gate refuses them with. Coach is never held back.
// - **The cost before the click.** The action reprices the section and asks
//   for another confirmation if the displayed hold is too low.

const numberFormat = new Intl.NumberFormat("en-US");

/** Coach is what a section starts on; Draft has to be turned on per section. */
const MODE_TAGS: Partial<Record<DraftAssistMode, string>> = {
  COACH: "Default",
  DRAFT: "Opt-in",
};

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
  initialMode,
  hasAiText,
  unsavedText,
  remainingCredits,
  allowanceCredits,
  sources,
  blockedReason = null,
}: {
  projectId: string;
  sectionId: string;
  sectionTitle: string;
  assist: SectionAssist;
  initialMode?: DraftAssistMode;
  /** Whether the AI column already holds text a generation would replace. */
  hasAiText: boolean;
  /** Whether the student's column has changes Coach would not see. */
  unsavedText: boolean;
  remainingCredits: number;
  allowanceCredits: number;
  /** Every source in this project, for the chips in Coach's answer. */
  sources: Map<string, ClaimSourceLabel>;
  /** Why the part's format holds back Structure and Draft, if it does. */
  blockedReason?: string | null;
}) {
  const ids = useId();
  const router = useRouter();
  const [selection, setSelection] = useState<{
    mode: DraftAssistMode;
    previousMode: DraftAssistMode;
    draftConfirmation?: string;
  }>({
    mode: initialMode ?? DraftAssistMode.COACH,
    previousMode: DraftAssistMode.COACH,
  });
  const [draftState, confirmDraft, confirming] = useActionState<DraftFormState, FormData>(
    async (_previous, formData) => {
      const result = await confirmSectionDraftModeAction({}, formData);
      if (result.draftConfirmation) {
        setSelection((current) => ({ ...current, draftConfirmation: result.draftConfirmation }));
      }
      return result;
    },
    {},
  );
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
  const [confirmingReplace, setConfirmingReplace] = useState(false);

  // Coach writes nothing, so nothing revalidates the page after it runs. The
  // allowance it spent should still show.
  useEffect(() => {
    if (generated.coach) {
      router.refresh();
    }
  }, [generated, router]);

  const current = selection.mode;
  const offered = new Map(assist.offered.map((entry) => [entry.mode, entry]));
  const needsDraftConfirmation = current === DraftAssistMode.DRAFT && !selection.draftConfirmation;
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
  const busy = confirming || generating;
  const heldBack = (mode: DraftAssistMode) => mode !== DraftAssistMode.COACH && blockedReason !== null;

  // Why the section's own mode cannot generate right now, if it cannot.
  const blocked = !assist.hasResearchQuestion
    ? "Save a research question on the Question tab first. A section has to be about something."
    : !currentOffer
      ? unavailableReason(current, "preference")
      : !currentOffer.available
        ? unavailableReason(current, currentOffer.reason)
        : heldBack(current)
          ? blockedReason
          : hold !== undefined && hold > remainingCredits
          ? `This needs up to ${numberFormat.format(hold)} credits and you have ${numberFormat.format(remainingCredits)} left today.`
          : null;
  const generationDisabled = busy || blocked !== null || hold === undefined || needsDraftConfirmation;

  function pick(mode: DraftAssistMode) {
    if (busy || mode === current) return;
    setConfirmingReplace(false);
    setSelection({
      mode,
      previousMode: current === DraftAssistMode.DRAFT ? selection.previousMode : current,
    });
  }

  function runGeneration() {
    if (generationDisabled || hold === undefined) return;
    const formData = sectionForm(projectId, sectionId, current);
    formData.set("quotedCredits", String(hold));
    if (selection.draftConfirmation) {
      formData.set("draftConfirmation", selection.draftConfirmation);
    }
    setConfirmingReplace(false);
    startTransition(() => generate({ formData, renderedHold }));
  }

  return (
    <div>
      <div className="space-y-3 border-b border-border px-5 py-[18px]">
        <fieldset className="space-y-2.5" disabled={busy}>
          <legend className="mb-2.5 text-meta font-medium text-faint">
            AI help for this section
          </legend>

          <div className="space-y-1.5">
            {assist.offered.map((entry) => {
              const checked = entry.mode === current;
              const inputId = `${ids}-${entry.mode}`;
              const enabled = entry.available && !heldBack(entry.mode);
              const holdForMode = entry.mode === current ? hold : assist.holds[entry.mode];

              return (
                <label
                  key={entry.mode}
                  htmlFor={inputId}
                  className={[
                    "flex gap-2.5 rounded-panel border px-3 py-2.5 transition-colors",
                    checked
                      ? "border-faint bg-surface"
                      : "border-border",
                    enabled
                      ? "cursor-pointer hover:border-border-stronger"
                      : "cursor-not-allowed",
                  ].join(" ")}
                >
                  <input
                    id={inputId}
                    type="radio"
                    name={`${ids}-mode`}
                    value={entry.mode}
                    checked={checked}
                    disabled={!enabled}
                    onChange={() => pick(entry.mode)}
                    className="mt-0.5 size-3.5 shrink-0 accent-[var(--foreground)]"
                  />
                  <span className="min-w-0 flex-1 space-y-0.5">
                    <span className="flex flex-wrap items-baseline gap-x-2">
                      <span
                        className={[
                          "text-ui font-medium",
                          enabled ? "text-foreground" : "text-faint",
                        ].join(" ")}
                      >
                        {ASSIST_MODE_LABELS[entry.mode]}
                      </span>
                      {entry.available && holdForMode !== undefined ? (
                        <span className="font-mono text-label text-faint">
                          {formatAssistCost(holdForMode)}
                        </span>
                      ) : null}
                      {MODE_TAGS[entry.mode] ? (
                        <span className="ml-auto text-label text-faint">{MODE_TAGS[entry.mode]}</span>
                      ) : null}
                    </span>
                    <span className="block text-meta text-muted">
                      {ASSIST_MODE_DESCRIPTIONS[entry.mode]}
                    </span>
                    {!entry.available ? (
                      <span className="block text-meta text-warning">
                        {unavailableReason(entry.mode, entry.reason)}
                      </span>
                    ) : heldBack(entry.mode) ? (
                      <span className="block text-meta text-warning">{blockedReason}</span>
                    ) : null}
                  </span>
                </label>
              );
            })}
          </div>

          {hidden.length > 0 ? (
            <p className="text-meta text-faint">
              {`${listed(hidden)} ${hidden.length === 1 ? "isn't" : "aren't"} offered: your AI writing help setting is “${preferenceLabel}”. `}
              <Link
                href="/settings#research"
                className="font-medium text-foreground underline decoration-border-stronger underline-offset-2 hover:decoration-foreground"
              >
                Change it in Settings › Research
              </Link>
            </p>
          ) : null}
        </fieldset>

        {needsDraftConfirmation && currentOffer?.available ? (
          <div
            role="group"
            aria-labelledby={`${ids}-draft-title`}
            className="space-y-2 rounded-panel border border-border-stronger bg-surface p-3"
          >
            <p
              id={`${ids}-draft-title`}
              className="text-ui font-medium text-foreground"
            >
              {`Turn on Draft for “${sectionTitle}”?`}
            </p>
            <p className="text-meta text-muted">
              Draft writes full prose for this one section, from its own
              sources, into the AI column, never into your writing. If you
              generate a draft, this section&apos;s AI-use record says Draft
              from then on, even if you switch back.
            </p>
            <div className="flex flex-wrap gap-2 pt-1">
              <Button
                size="sm"
                disabled={busy}
                onClick={() => startTransition(() =>
                  confirmDraft(sectionForm(projectId, sectionId, DraftAssistMode.DRAFT)),
                )}
              >
                Turn on Draft for this section
              </Button>
              <Button
                size="sm"
                variant="ghost"
                disabled={busy}
                onClick={() => pick(selection.previousMode)}
              >
                {`Keep ${ASSIST_MODE_LABELS[selection.previousMode]}`}
              </Button>
            </div>
          </div>
        ) : null}

        {needsDraftConfirmation && draftState.message ? (
          <p className="rounded-panel border border-warning/45 px-3 py-2.5 text-ui text-warning">
            {draftState.message}
          </p>
        ) : null}

        {!currentOffer ? (
          <p className="rounded-panel border border-warning/45 px-3 py-2.5 text-ui text-warning">
            {`This section is set to ${ASSIST_MODE_LABELS[current]}, which your AI writing help setting no longer allows. Choose a mode above to ask for help again.`}
          </p>
        ) : null}

        <div className="space-y-2.5">
          {confirmingReplace ? (
            <div className="space-y-3 rounded-panel border border-warning/45 px-3 py-2.5">
              <p className="text-ui text-foreground">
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
              className="h-9 w-full"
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
            <p className="text-label text-warning">{blocked}</p>
          ) : hold !== undefined ? (
            <p className="text-label text-faint">
              <span className="tabular-nums">
                {`We set aside up to ${numberFormat.format(hold)} of the ${numberFormat.format(remainingCredits)} credits you have left today (${numberFormat.format(allowanceCredits)} a day).`}
              </span>{" "}
              {current === DraftAssistMode.DRAFT
                ? "Your charge is limited to this amount."
                : "You're charged for actual usage."}
            </p>
          ) : null}

          {quoteForCurrent ? (
            <p role="status" className="text-label text-foreground">
              The credit estimate changed. Review the updated amount before trying again.
            </p>
          ) : null}

          {current === DraftAssistMode.COACH && unsavedText ? (
            <p className="text-label text-faint">
              The coach reads your saved text. Save first to include your latest
              changes.
            </p>
          ) : null}

          {generated.message ? (
            <p className="rounded-panel border border-warning/45 px-3 py-2.5 text-ui text-warning">
              {generated.message}
            </p>
          ) : null}
        </div>
      </div>

      {generated.coach ? (
        <section
          aria-labelledby={`${ids}-coach`}
          className="space-y-3 border-b border-border px-5 py-[18px]"
        >
          <div className="space-y-0.5">
            <h4
              id={`${ids}-coach`}
              className="text-meta font-medium text-faint"
            >
              From the coach
            </h4>
            <p className="text-label text-faint">
              Questions for you to answer. They aren&apos;t saved, and never go
              into your section.
            </p>
          </div>

          {generated.coach.points.length === 0 ? (
            <p className="text-ui text-muted">
              The coach had no questions this time.
            </p>
          ) : (
            <ol className="space-y-4">
              {generated.coach.points.map((point, index) => (
                <li key={index} className="space-y-1.5 text-ui">
                  <p className="font-medium text-foreground">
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
                      <span className="font-medium text-foreground">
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
