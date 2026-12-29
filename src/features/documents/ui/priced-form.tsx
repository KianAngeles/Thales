"use client";

import { useActionState, useEffect, useId, useRef, useState } from "react";
import { creditShortage } from "@/src/features/usage/domain/credit-shortage";
import { useReportPending } from "@/src/ui/app/pending-actions";
import { Button, type ButtonSize, type ButtonVariant } from "@/src/ui/button";
import { Spinner } from "@/src/ui/spinner";

// Forms whose button names the most a click can cost. The server refuses to
// run when the price has gone up and sends the new one back, so the button
// shows that and the student decides again.

export type PricedFormState = { message?: string; quote?: number };

const numberFormat = new Intl.NumberFormat("en-US");

/**
 * Puts focus back on a button that lost it by being disabled, or on what took
 * the button's place.
 *
 * Left alone when the student has moved on: a generation can take half a
 * minute, and pulling focus away from what they are typing would be worse.
 */
export function restoreFocus(button: HTMLElement | null) {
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
 *
 * A null price is one the page hasn't loaded: its button can't be pressed.
 */
export function usePricedAction<
  Key extends string | number,
  State extends PricedFormState = PricedFormState,
  Price extends number | null = number,
>(
  action: (state: State, formData: FormData) => Promise<State>,
  pagePrices: Record<Key, Price>,
  selected: Key,
  initialState: State = {} as State,
) {
  const [state, formAction, pending] = useActionState<State, FormData>(
    action as (state: Awaited<State>, formData: FormData) => Promise<State>,
    initialState as Awaited<State>,
  );
  useReportPending(pending);
  const [seenState, setSeenState] = useState(state);
  const [dismissedState, setDismissedState] = useState<State | null>(null);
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

  const prices: Record<Key, number | Price> = { ...pagePrices, ...quotes };

  return {
    /** Everything the action answered, for what a form shows besides its message. */
    state,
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

// The label is long enough to need a second line on a narrow phone, so the
// size sets the least height rather than the height.
const MIN_HEIGHTS: Record<ButtonSize, string> = {
  sm: "min-h-8 py-1",
  md: "min-h-9 py-1",
  lg: "min-h-11 py-1.5",
};

export function PricedSubmitButton({
  form,
  label,
  pendingLabel,
  variant,
  size = "lg",
  creditsLeft,
  disabled = false,
  describedBy,
  onClick,
}: {
  form: { pending: boolean; price: number | null };
  label: string;
  pendingLabel: string;
  variant?: ButtonVariant;
  size?: ButtonSize;
  /** Today's, when known: a price above it disables the button and says why. */
  creditsLeft?: number | undefined;
  /** For a reason other than the price. */
  disabled?: boolean;
  /** The ids of text that explains the button. */
  describedBy?: string;
  /** Runs this instead of submitting a form. */
  onClick?: () => void;
}) {
  const shortageId = useId();
  const button = useRef<HTMLButtonElement>(null);
  const wasPending = useRef(false);

  // Being disabled while it ran cost the button its focus.
  useEffect(() => {
    if (wasPending.current && !form.pending) {
      restoreFocus(button.current);
    }

    wasPending.current = form.pending;
  }, [form.pending]);

  const shortage =
    form.pending || form.price === null || creditsLeft === undefined
      ? null
      : creditShortage(form.price, creditsLeft);
  const price =
    form.price === null
      ? ""
      : ` · up to ${numberFormat.format(form.price)} ${form.price === 1 ? "credit" : "credits"}`;

  return (
    <>
      <Button
        ref={button}
        type={onClick ? "button" : "submit"}
        onClick={onClick}
        variant={variant}
        size={size}
        className={`h-auto min-w-0 whitespace-normal ${MIN_HEIGHTS[size]}`}
        disabled={disabled || form.pending || form.price === null || shortage !== null}
        aria-describedby={[describedBy, shortage && shortageId].filter(Boolean).join(" ") || undefined}
      >
        {form.pending ? <Spinner className="size-4 shrink-0 animate-spin" /> : null}
        {form.pending ? pendingLabel : `${label}${price}`}
      </Button>
      {shortage ? (
        <p id={shortageId} className="text-label text-warning">
          {shortage}
        </p>
      ) : null}
    </>
  );
}

export function FormMessage({ children }: { children: string | undefined }) {
  return children ? (
    <p role="alert" className="rounded-panel border border-warning/45 px-4 py-3 text-ui leading-6 text-warning">
      {children}
    </p>
  ) : null;
}
