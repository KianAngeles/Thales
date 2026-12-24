"use client";

import { useActionState, useState, type ReactNode } from "react";
import {
  generateSourceCardAction,
  generateSourceCardFromPdfAction,
  updateSourceCardAction,
  type EditCardFormState,
} from "@/src/features/research/actions/source-cards";
import {
  EMPTY_SOURCE_CARD,
  type SourceCard,
} from "@/src/features/research/domain/source-card";
import { formatAssistCost } from "@/src/features/research/domain/assist-mode";
import {
  PricedSubmitButton,
  usePricedAction,
} from "@/src/features/documents/ui/priced-form";
import { useUsage } from "@/src/features/usage/ui/usage-context";
import { Button } from "@/src/ui/button";
import { Dialog } from "@/src/ui/dialog";
import { Input } from "@/src/ui/input";
import { Textarea } from "@/src/ui/textarea";
import { useOpenUntilSaved } from "@/src/ui/hooks/use-open-until-saved";

// Generating a card, correcting one, and the two refusals in between.
//
// The card action is disabled with its reason showing rather than failing on
// press: §5 wants a scanned PDF surfaced at add time, and a button that looks
// available until you use it is the opposite of that.

export function SourceCardPanel({
  sourceId,
  card,
  blocker,
  canReadPdfDirectly,
  cardCredits,
  offersReread = false,
  cardEdited = false,
  children,
}: {
  sourceId: string;
  card: SourceCard | null;
  /** Why the ordinary card action cannot run, from `getSourceCardBlocker`. */
  blocker: string | null;
  /** The extraction failed, so Gemini reading the PDF is the only route left. */
  canReadPdfDirectly: boolean;
  /** The most one card can cost, however it is made. */
  cardCredits: number;
  /** Whether "Re-read for page links" is offered. */
  offersReread?: boolean;
  /** The student has corrected this card, so a re-read replaces their edits. */
  cardEdited?: boolean;
  /** The rendered card, when there is one. */
  children: ReactNode;
}) {
  const reading = usePricedAction(generateSourceCardAction, { card: cardCredits }, "card");
  const { formAction: generate, pending: generating } = reading;
  const direct = usePricedAction(generateSourceCardFromPdfAction, { card: cardCredits }, "card");
  const { state: directState, formAction: generateDirect, pending: generatingDirect } = direct;
  const { usage } = useUsage();
  const [editState, saveEdit, saving] = useActionState<
    EditCardFormState,
    FormData
  >(updateSourceCardAction, {});

  const [editing, setEditing] = useOpenUntilSaved(editState);
  const [confirmDismissed, setConfirmDismissed] = useState(false);
  const [warningOpen, setWarningOpen] = useState(false);

  const confirming = Boolean(directState.confirmationRequired) && !confirmDismissed;

  if (editing) {
    return (
      <CardEditor
        sourceId={sourceId}
        card={card ?? EMPTY_SOURCE_CARD}
        state={editState}
        formAction={saveEdit}
        pending={saving}
        onCancel={() => setEditing(false)}
      />
    );
  }

  return (
    <div className="space-y-5">
      {children}

      {reading.message ? (
        <p className="rounded-panel border border-warning/45 px-4 py-3 text-ui leading-6 text-warning">
          {reading.message}
        </p>
      ) : null}

      {direct.message && !confirming ? (
        <p className="rounded-panel border border-warning/45 px-4 py-3 text-ui leading-6 text-warning">
          {direct.message}
        </p>
      ) : null}

      <div className="flex flex-wrap items-center gap-3">
        {card ? (
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => setEditing(true)}
          >
            Correct this card
          </Button>
        ) : null}

        {!blocker ? (
          <form action={generate}>
            <input type="hidden" name="sourceId" value={sourceId} />
            {card ? <input type="hidden" name="regenerate" value="true" /> : null}
            <input type="hidden" name="quotedCredits" value={reading.price} />
            <PricedSubmitButton
              form={reading}
              label={card ? "Regenerate card" : "Generate card"}
              pendingLabel="Reading the paper..."
              size="sm"
              creditsLeft={usage?.remainingCredits}
            />
          </form>
        ) : (
          <div className="space-y-2">
            <Button type="button" size="sm" disabled>
              Generate card
            </Button>
            {/* The reason, shown rather than discovered. */}
            <p className="max-w-prose text-ui leading-6 text-muted">{blocker}</p>
          </div>
        )}

        {offersReread && card && !blocker ? (
          warningOpen ? (
            <div className="w-full space-y-2">
              <p className="text-ui leading-6 text-warning">
                Re-reading replaces your edits to this card.
              </p>
              <form action={generate} className="flex flex-wrap gap-3">
                <input type="hidden" name="sourceId" value={sourceId} />
                <input type="hidden" name="regenerate" value="true" />
                <input type="hidden" name="quotedCredits" value={reading.price} />
                <PricedSubmitButton
                  form={reading}
                  label="Re-read anyway"
                  pendingLabel="Reading the paper..."
                  size="sm"
                  creditsLeft={usage?.remainingCredits}
                />
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => setWarningOpen(false)}
                >
                  Cancel
                </Button>
              </form>
            </div>
          ) : cardEdited ? (
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={generating}
              onClick={() => setWarningOpen(true)}
            >
              {`Re-read for page links · ${formatAssistCost(reading.price)}`}
            </Button>
          ) : (
            <form action={generate}>
              <input type="hidden" name="sourceId" value={sourceId} />
              <input type="hidden" name="regenerate" value="true" />
              <input type="hidden" name="quotedCredits" value={reading.price} />
              <PricedSubmitButton
                form={reading}
                label="Re-read for page links"
                pendingLabel="Reading the paper..."
                variant="secondary"
                size="sm"
                creditsLeft={usage?.remainingCredits}
              />
            </form>
          )
        ) : null}

        {canReadPdfDirectly ? (
          <form action={generateDirect} onSubmit={() => setConfirmDismissed(false)}>
            <input type="hidden" name="sourceId" value={sourceId} />
            <Button
              type="submit"
              variant="secondary"
              size="sm"
              disabled={generatingDirect}
            >
              {generatingDirect ? "Reading the PDF..." : "Let Gemini read the PDF"}
            </Button>
          </form>
        ) : null}
      </div>

      <Dialog
        open={confirming}
        onClose={() => setConfirmDismissed(true)}
        title="Spend a Gemini request?"
      >
        <p className="text-ui leading-7 text-muted">{directState.message}</p>

        <form
          action={generateDirect}
          className="mt-6 flex flex-wrap items-center justify-end gap-3"
          onSubmit={() => setConfirmDismissed(true)}
        >
          <input type="hidden" name="sourceId" value={sourceId} />
          <input type="hidden" name="confirmed" value="true" />
          <input type="hidden" name="quotedCredits" value={direct.price} />
          <Button
            type="button"
            variant="secondary"
            onClick={() => setConfirmDismissed(true)}
          >
            Cancel
          </Button>
          <PricedSubmitButton
            form={direct}
            label="Read it with Gemini"
            pendingLabel="Reading the PDF..."
            size="md"
            creditsLeft={usage?.remainingCredits}
          />
        </form>
      </Dialog>
    </div>
  );
}

/**
 * Correcting the card by hand.
 *
 * Free, and deliberately so: regenerating rewrites the whole thing and spends
 * a generation, while this fixes the sentence that is wrong. The same trade
 * `summary-editor.tsx` makes.
 */
function CardEditor({
  sourceId,
  card,
  state,
  formAction,
  pending,
  onCancel,
}: {
  sourceId: string;
  card: SourceCard;
  state: EditCardFormState;
  formAction: (payload: FormData) => void;
  pending: boolean;
  onCancel: () => void;
}) {
  const [draft, setDraft] = useState<SourceCard>(card);

  return (
    <form action={formAction} className="space-y-5">
      <input type="hidden" name="sourceId" value={sourceId} />
      <input type="hidden" name="card" value={JSON.stringify(draft)} />

      {state.message ? (
        <p className="rounded-panel border border-warning/45 px-4 py-3 text-ui text-warning">
          {state.message}
        </p>
      ) : null}

      <label className="block space-y-2">
        <span className="text-label font-medium text-faint">
          What the paper set out to do
        </span>
        <Textarea
          value={draft.objective}
          rows={3}
          className="min-h-[96px]"
          onChange={(event) =>
            setDraft({ ...draft, objective: event.target.value })
          }
        />
      </label>

      <div className="space-y-3">
        <span className="text-label font-medium text-faint">
          What it found
        </span>
        {draft.findings.map((finding, index) => (
          <div key={index} className="space-y-2 rounded-panel border border-border bg-surface p-[18px]">
            <Textarea
              value={finding.claim}
              rows={2}
              aria-label={`Finding ${index + 1}`}
              className="min-h-[72px]"
              onChange={(event) =>
                setDraft({
                  ...draft,
                  findings: draft.findings.map((entry, position) =>
                    position === index
                      ? { ...entry, claim: event.target.value }
                      : entry,
                  ),
                })
              }
            />
            <Input
              value={finding.pageRef}
              aria-label={`Page reference for finding ${index + 1}`}
              placeholder="p. 12 — leave blank if you are not sure"
              onChange={(event) =>
                setDraft({
                  ...draft,
                  findings: draft.findings.map((entry, position) =>
                    position === index
                      ? { ...entry, pageRef: event.target.value }
                      : entry,
                  ),
                })
              }
            />
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() =>
                setDraft({
                  ...draft,
                  findings: draft.findings.filter(
                    (_, position) => position !== index,
                  ),
                })
              }
            >
              Remove
            </Button>
          </div>
        ))}
        <Button
          type="button"
          variant="secondary"
          size="sm"
          onClick={() =>
            setDraft({
              ...draft,
              findings: [
                ...draft.findings,
                {
                  claim: "",
                  pageRef: "",
                  id: "",
                  quote: "",
                  pdfPage: null,
                  section: null,
                },
              ],
            })
          }
        >
          Add a finding
        </Button>
      </div>

      <label className="block space-y-2">
        <span className="text-label font-medium text-faint">
          Relevance to your question
        </span>
        <Textarea
          value={draft.relevanceToQuestion}
          rows={2}
          className="min-h-[72px]"
          onChange={(event) =>
            setDraft({ ...draft, relevanceToQuestion: event.target.value })
          }
        />
      </label>

      <p className="text-meta leading-5 text-muted">
        Correcting a card retires the “from extracted text” warning on it —
        somebody has now checked what the extraction produced.
      </p>

      <div className="flex flex-wrap gap-3">
        <Button type="submit" disabled={pending}>
          {pending ? "Saving..." : "Save card"}
        </Button>
        <Button type="button" variant="ghost" onClick={onCancel} disabled={pending}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
