"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { Button } from "@/src/ui/button";
import { Spinner } from "@/src/ui/spinner";

// Forms whose button names the most a click can cost. The server refuses to
// run when the price has gone up and sends the new one back, so the button
// shows that and the student decides again.

export type PricedFormState = { message?: string; quote?: number };

const numberFormat = new Intl.NumberFormat("en-US");

/**
 * Puts focus back on a button that lost it by being disabled.
 *
 * Left alone when the student has moved on: a generation can take half a
 * minute, and pulling focus away from what they are typing would be worse.
 */
export function restoreFocus(button: HTMLButtonElement | null) {
  const active = document.activeElement;
  const lost =
    !active ||
    active === document.body ||
    // An open dialog takes focus itself while all its controls are disabled.
    (active.getAttribute("role") === "dialog" && active.contains(button));

  if (lost) {
    button?.focus();
  }
}

/**
 * Runs a priced action and keeps the prices on screen up to date.
 *
 * `selected` is the price being submitted. It can't change while the action
 * runs, because the controls are disabled, so a returned quote belongs to it.
 * Call this outside any dialog that holds the form: closing the dialog then
 * doesn't lose the result of a request that is still running.
 */
export function usePricedAction<Key extends string | number>(
  action: (state: PricedFormState, formData: FormData) => Promise<PricedFormState>,
  pagePrices: Record<Key, number>,
  selected: Key,
) {
  const [state, formAction, pending] = useActionState(action, {});
  const [seenState, setSeenState] = useState(state);
  const [dismissedState, setDismissedState] = useState<PricedFormState | null>(null);
  const [quotes, setQuotes] = useState<Partial<Record<Key, number>>>({});
  // By value: the page sends the same prices again whenever it re-renders, and
  // that must not undo a newer quote.
  const pagePriceKey = JSON.stringify(pagePrices);
  const [seenPriceKey, setSeenPriceKey] = useState(pagePriceKey);

  if (pagePriceKey !== seenPriceKey) {
    setSeenPriceKey(pagePriceKey);
    setQuotes({});
  }

  if (state !== seenState) {
    setSeenState(state);

    if (state.quote !== undefined) {
      setQuotes((current) => ({ ...current, [selected]: state.quote }));
    }
  }

  const prices: Record<Key, number> = { ...pagePrices, ...quotes };

  return {
    formAction,
    pending,
    prices,
    price: prices[selected],
    // Gone while running, so the same words are announced again next time.
    message: pending || state === dismissedState ? undefined : state.message,
    dismissMessage: () => setDismissedState(state),
    clearQuotes: () => setQuotes({}),
  };
}

export function PricedSubmitButton({
  form,
  label,
  pendingLabel,
}: {
  form: { pending: boolean; price: number };
  label: string;
  pendingLabel: string;
}) {
  const button = useRef<HTMLButtonElement>(null);
  const wasPending = useRef(false);

  // Being disabled while it ran cost the button its focus.
  useEffect(() => {
    if (wasPending.current && !form.pending) {
      restoreFocus(button.current);
    }

    wasPending.current = form.pending;
  }, [form.pending]);

  const credits = `${numberFormat.format(form.price)} ${form.price === 1 ? "credit" : "credits"}`;

  return (
    <Button
      ref={button}
      type="submit"
      size="lg"
      // The label is long enough to need a second line on a narrow phone.
      className="h-auto min-h-11 min-w-0 whitespace-normal py-1.5"
      disabled={form.pending}
    >
      {form.pending ? <Spinner className="size-4 shrink-0 animate-spin" /> : null}
      {form.pending ? pendingLabel : `${label} · up to ${credits}`}
    </Button>
  );
}

export function FormMessage({ children }: { children: string | undefined }) {
  return children ? (
    <p role="alert" className="rounded-panel border border-warning/45 px-4 py-3 text-ui leading-6 text-warning">
      {children}
    </p>
  ) : null;
}
