"use client";

import { useActionState, useState, type ReactNode } from "react";
import {
  generateSourceCardAction,
  generateSourceCardFromPdfAction,
  updateSourceCardAction,
  type EditCardFormState,
  type SourceCardFormState,
} from "@/src/features/research/actions/source-cards";
import {
  EMPTY_SOURCE_CARD,
  type SourceCard,
} from "@/src/features/research/domain/source-card";
import { formatAssistCost } from "@/src/features/research/domain/assist-mode";
import { Button } from "@/src/ui/button";
import { Dialog } from "@/src/ui/dialog";
import { Input } from "@/src/ui/input";
import { Spinner } from "@/src/ui/spinner";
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
  rereadCredits = null,
  cardEdited = false,
  children,
}: {
  sourceId: string;
  card: SourceCard | null;
  /** Why the ordinary card action cannot run, from `getSourceCardBlocker`. */
  blocker: string | null;
  /** The extraction failed, so Gemini reading the PDF is the only route left. */
  canReadPdfDirectly: boolean;
  /** The quote for "Re-read for page links"; null when it is not offered. */
  rereadCredits?: number | null;
  /** The student has corrected this card, so a re-read replaces their edits. */
  cardEdited?: boolean;
  /** The rendered card, when there is one. */
  children: ReactNode;
}) {
  const [generateState, generate, generating] = useActionState<
    SourceCardFormState,
    FormData
  >(generateSourceCardAction, {});
  const [directState, generateDirect, generatingDirect] = useActionState<
    SourceCardFormState,
    FormData
  >(generateSourceCardFromPdfAction, {});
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

      {generateState.message ? (
        <p className="rounded-panel border border-warning/45 px-4 py-3 text-ui leading-6 text-warning">
          {generateState.message}
        </p>
      ) : null}

      {directState.message && !confirming ? (
        <p className="rounded-panel border border-warning/45 px-4 py-3 text-ui leading-6 text-warning">
          {directState.message}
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
            <Button type="submit" size="sm" disabled={generating}>
              {generating ? <Spinner className="size-4 animate-spin" /> : null}
              {generating
                ? "Reading the paper..."
                : card
                  ? "Regenerate card"
                  : "Generate card"}
            </Button>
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

        {rereadCredits !== null && card && !blocker ? (
          warningOpen ? (
            <div className="w-full space-y-2">
              <p className="text-ui leading-6 text-warning">
                Re-reading replaces your edits to this card.
              </p>
              <form action={generate} className="flex flex-wrap gap-3">
                <input type="hidden" name="sourceId" value={sourceId} />
                <input type="hidden" name="regenerate" value="true" />
                <Button type="submit" size="sm" disabled={generating}>
                  Re-read anyway
                </Button>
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
              {`Re-read for page links · ${formatAssistCost(rereadCredits)}`}
            </Button>
          ) : (
            <form action={generate}>
              <input type="hidden" name="sourceId" value={sourceId} />
              <input type="hidden" name="regenerate" value="true" />
              <Button type="submit" variant="secondary" size="sm" disabled={generating}>
                {`Re-read for page links · ${formatAssistCost(rereadCredits)}`}
              </Button>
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
          className="mt-6 flex justify-end gap-3"
          onSubmit={() => setConfirmDismissed(true)}
        >
          <input type="hidden" name="sourceId" value={sourceId} />
          <input type="hidden" name="confirmed" value="true" />
          <Button
            type="button"
            variant="secondary"
            onClick={() => setConfirmDismissed(true)}
          >
            Cancel
          </Button>
          <Button type="submit">Read it with Gemini</Button>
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
