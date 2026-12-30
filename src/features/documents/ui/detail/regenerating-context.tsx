"use client";

import { createContext, useContext, useMemo, useState, type ReactNode } from "react";

// Whether "Regenerate everything" is running on this page. Next sends one server
// action at a time in a tab, so a button that needs one would wait behind a part
// that can take minutes. Saving the notes or making a set also draws the page
// again from scratch when it is done, which would stop the run. So those buttons
// are off while it runs, and say why.

const RegeneratingContext = createContext<{
  regenerating: boolean;
  setRegenerating: (regenerating: boolean) => void;
}>({ regenerating: false, setRegenerating: () => {} });

export function RegeneratingProvider({ children }: { children: ReactNode }) {
  const [regenerating, setRegenerating] = useState(false);
  const value = useMemo(() => ({ regenerating, setRegenerating }), [regenerating]);

  return <RegeneratingContext.Provider value={value}>{children}</RegeneratingContext.Provider>;
}

export const useRegenerating = () => useContext(RegeneratingContext).regenerating;
export const useSetRegenerating = () => useContext(RegeneratingContext).setRegenerating;

/** Why a button is off, beside it. Nothing when it isn't. */
export function RegeneratingNote({ id, keepsText = false }: { id: string; keepsText?: boolean }) {
  return useRegenerating() ? (
    <p id={id} className="text-meta text-muted">
      You can do this when “Regenerate everything” is done.
      {keepsText ? " What you typed stays here." : null}
    </p>
  ) : null;
}
