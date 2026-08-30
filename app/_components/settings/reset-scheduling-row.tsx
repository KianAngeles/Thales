"use client";

import { useState, useTransition } from "react";
import { resetFlashcardSchedulingAction } from "@/app/_actions/flashcards";
import { SettingsRow } from "@/app/_components/settings/settings-primitives";
import { Button } from "@/app/_components/ui/button";
import { Dialog } from "@/app/_components/ui/dialog";
import { useToast } from "@/app/_components/ui/toast-context";

// The only row in settings that destroys something.
//
// Every other control here saves the moment it changes, which is right for a
// preference and wrong for this: weeks of review history are not recoverable
// by flipping the switch back. So this one is deliberately the exception —
// a confirmation, an explicit button, and a count of what it is about to
// touch, because "reset all cards" over 400 cards and over 4 are not the same
// decision to make.

function cardLabel(count: number) {
  return `${count} ${count === 1 ? "card" : "cards"}`;
}

export function ResetSchedulingRow({ cardCount }: { cardCount: number }) {
  const { show } = useToast();
  const [open, setOpen] = useState(false);
  const [pending, startTransition] = useTransition();
  const hasCards = cardCount > 0;

  function confirmReset() {
    startTransition(async () => {
      const result = await resetFlashcardSchedulingAction();

      if (result.message) {
        show({ tone: "error", message: result.message });
        return;
      }

      setOpen(false);
      show({
        tone: "success",
        message: `${cardLabel(result.resetCount ?? 0)} sent back to a first review.`,
      });
    });
  }

  return (
    <>
      <SettingsRow
        label="Reset scheduling"
        description={
          hasCards
            ? `Sends all ${cardLabel(cardCount)} back to a first review. Your decks and edits are kept.`
            : "Nothing to reset — you have no flashcards yet."
        }
        control={
          <Button
            variant="danger"
            size="sm"
            disabled={!hasCards}
            onClick={() => setOpen(true)}
          >
            Reset all cards
          </Button>
        }
      />

      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        title="Reset scheduling?"
        description={`All ${cardLabel(cardCount)} become due immediately, and every interval, ease factor, and review date is cleared. Prompts, answers, and your hand edits are untouched. This cannot be undone.`}
      >
        <div className="flex flex-wrap gap-3">
          <Button variant="danger" disabled={pending} onClick={confirmReset}>
            {pending ? "Resetting…" : `Reset ${cardLabel(cardCount)}`}
          </Button>
          <Button
            variant="secondary"
            disabled={pending}
            onClick={() => setOpen(false)}
          >
            Cancel
          </Button>
        </div>
      </Dialog>
    </>
  );
}
