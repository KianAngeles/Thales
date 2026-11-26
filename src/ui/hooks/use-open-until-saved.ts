import { useState } from "react";

/**
 * Open/closed state for an inline edit form that should close itself once its
 * Server Action reports a completed write.
 *
 * The close is derived during render rather than run from an effect. React
 * flags `setState` inside an effect because it schedules a second render pass
 * for something the current one could already have decided; adjusting state
 * during render of the same component is the documented alternative.
 *
 * Identity of the action state — not `saved` itself — is what marks a fresh
 * result. `useActionState` returns a new object for every completed
 * submission, whereas `saved` goes true once and stays true, so a second edit
 * in the same session would never see it change.
 */
export function useOpenUntilSaved(state: { saved?: boolean }, initiallyOpen = false) {
  const [open, setOpen] = useState(initiallyOpen);
  const [seenState, setSeenState] = useState(state);

  if (state !== seenState) {
    setSeenState(state);

    if (state.saved) {
      setOpen(false);
    }
  }

  return [open, setOpen] as const;
}
