"use client";

import { useActionState } from "react";
import {
  createFlashcardAction,
  deleteFlashcardAction,
  updateFlashcardAction,
  type FlashcardEditFormState,
} from "@/src/features/flashcards/actions/flashcards";
import { Badge } from "@/src/ui/badge";
import { Button } from "@/src/ui/button";
import { EmptyState } from "@/src/ui/empty-state";
import { Textarea } from "@/src/ui/textarea";
import { useOpenUntilSaved } from "@/src/ui/hooks/use-open-until-saved";

// Correcting a deck by hand. The alternative the app used to offer was
// regenerating, which deletes every card and every card's SM-2 schedule with
// it — so one bad card cost either the fix or weeks of review history. Nothing
// here touches the scheduling columns.

export type EditableFlashcard = {
  id: string;
  prompt: string;
  answer: string;
  position: number;
  editedAt: Date | string | null;
};

const fieldLabelClassName = "text-meta font-medium text-faint";

function FieldError({ message }: { message?: string }) {
  if (!message) {
    return null;
  }

  return <p className="text-meta text-warning">{message}</p>;
}

function FormError({ message }: { message?: string }) {
  if (!message) {
    return null;
  }

  return (
    <div role="alert" className="rounded-control border border-warning/45 px-3 py-2 text-meta text-warning">
      {message}
    </div>
  );
}

/** The prompt/answer pair, shared by the edit and add forms. */
function FlashcardFields({
  state,
  prompt,
  answer,
}: {
  state: FlashcardEditFormState;
  prompt?: string;
  answer?: string;
}) {
  return (
    <>
      <label className="flex flex-col gap-1.5">
        <span className={fieldLabelClassName}>Prompt</span>
        <Textarea
          name="prompt"
          defaultValue={prompt}
          required
          rows={2}
          className="min-h-[88px]"
          placeholder="What should the card ask?"
        />
        <FieldError message={state.fieldErrors?.prompt} />
      </label>

      <label className="flex flex-col gap-1.5">
        <span className={fieldLabelClassName}>Answer</span>
        <Textarea
          name="answer"
          defaultValue={answer}
          required
          rows={3}
          className="min-h-[120px]"
          placeholder="What counts as recalling it correctly?"
        />
        <FieldError message={state.fieldErrors?.answer} />
      </label>
    </>
  );
}

function DeleteCardForm({ cardId }: { cardId: string }) {
  const [state, formAction, pending] = useActionState<
    FlashcardEditFormState,
    FormData
  >(deleteFlashcardAction, {});

  return (
    <form
      action={formAction}
      onSubmit={(event) => {
        // Deleting drops this card's spaced-repetition history with it, which
        // nothing else in the app can restore.
        if (
          !window.confirm(
            "Delete this card? Its review history goes with it and can't be undone.",
          )
        ) {
          event.preventDefault();
        }
      }}
    >
      <input type="hidden" name="flashcardId" value={cardId} />
      <Button type="submit" variant="danger" size="sm" disabled={pending}>
        {pending ? "Deleting..." : "Delete"}
      </Button>
      <FormError message={state.message} />
    </form>
  );
}

function CardRow({ card, index }: { card: EditableFlashcard; index: number }) {
  const [state, formAction, pending] = useActionState<
    FlashcardEditFormState,
    FormData
  >(updateFlashcardAction, {});
  const [editing, setEditing] = useOpenUntilSaved(state);

  return (
    <li className="border-t border-border px-4 py-4 first:border-t-0 sm:px-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="font-mono text-meta text-faint">Card {index + 1}</p>
        {card.editedAt ? (
          <Badge size="sm">Edited by you</Badge>
        ) : null}
      </div>

      {editing ? (
        <form action={formAction} className="mt-3 grid gap-4">
          <input type="hidden" name="flashcardId" value={card.id} />

          <FormError message={state.message} />

          <FlashcardFields
            state={state}
            prompt={card.prompt}
            answer={card.answer}
          />

          <div className="flex flex-wrap gap-2">
            <Button type="submit" size="sm" disabled={pending}>
              {pending ? "Saving..." : "Save card"}
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => setEditing(false)}
            >
              Cancel
            </Button>
            <p className="self-center text-meta text-faint">
              Your review schedule for this card is kept.
            </p>
          </div>
        </form>
      ) : (
        <>
          <p className="mt-2 text-reading font-medium text-foreground">{card.prompt}</p>
          <p className="mt-1.5 leading-6 text-muted">{card.answer}</p>

          <div className="mt-3 flex flex-wrap gap-2">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => setEditing(true)}
            >
              Edit
            </Button>
            <DeleteCardForm cardId={card.id} />
          </div>
        </>
      )}
    </li>
  );
}

function AddCardSection({ flashcardSetId }: { flashcardSetId: string }) {
  const [state, formAction, pending] = useActionState<
    FlashcardEditFormState,
    FormData
  >(createFlashcardAction, {});
  const [open, setOpen] = useOpenUntilSaved(state);

  if (!open) {
    return (
      <div>
        <Button type="button" variant="secondary" onClick={() => setOpen(true)}>
          Add a card
        </Button>
      </div>
    );
  }

  return (
    <form
      action={formAction}
      className="grid gap-4 rounded-panel border border-border-stronger p-4 sm:p-5"
    >
      <input type="hidden" name="flashcardSetId" value={flashcardSetId} />

      <p className={fieldLabelClassName}>New card</p>

      <FormError message={state.message} />

      <FlashcardFields state={state} />

      <div className="flex flex-wrap gap-2">
        <Button type="submit" size="sm" disabled={pending}>
          {pending ? "Adding..." : "Add card"}
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={() => setOpen(false)}
        >
          Cancel
        </Button>
        <p className="self-center text-meta text-faint">
          It joins the deck due for review straight away.
        </p>
      </div>
    </form>
  );
}

type FlashcardDeckEditorProps = {
  flashcardSetId: string;
  cards: EditableFlashcard[];
};

export function FlashcardDeckEditor({
  flashcardSetId,
  cards,
}: FlashcardDeckEditorProps) {
  const editedCount = cards.filter((card) => card.editedAt).length;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3 font-mono text-meta text-faint">
        <span>
          {cards.length} card{cards.length === 1 ? "" : "s"}
        </span>
        {editedCount > 0 ? <span>{editedCount} corrected by you</span> : null}
      </div>

      {cards.length === 0 ? (
        <EmptyState
          title="This deck is empty"
          description="Add a card by hand, or regenerate the deck from the document to start over."
        />
      ) : (
        <ul className="overflow-hidden rounded-panel border border-border">
          {cards.map((card, index) => (
            <CardRow key={card.id} card={card} index={index} />
          ))}
        </ul>
      )}

      <AddCardSection flashcardSetId={flashcardSetId} />
    </div>
  );
}
