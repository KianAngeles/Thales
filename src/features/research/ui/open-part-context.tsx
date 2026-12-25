"use client";

import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";

// The part open in the Draft editor, for the side panel's "Cite" (research
// piece 3). The editor registers itself while it is mounted, which in the panel
// means from the first time the Draft tab opens: it stays mounted, hidden,
// while the student looks at Citations.

export type OpenPart = {
  partId: string;
  /** Inserts `[@sourceId]` where the student's caret last was (the end if never placed). */
  insertCitation: (sourceId: string) => void;
};

type Registry = { part: OpenPart | null; setPart: (update: (current: OpenPart | null) => OpenPart | null) => void };

const OpenPartContext = createContext<Registry | null>(null);

export function OpenPartProvider({ children }: { children: ReactNode }) {
  const [part, setPart] = useState<OpenPart | null>(null);
  const value = useMemo(() => ({ part, setPart }), [part]);
  return <OpenPartContext.Provider value={value}>{children}</OpenPartContext.Provider>;
}

export function useOpenPart(): OpenPart | null {
  return useContext(OpenPartContext)?.part ?? null;
}

/** Called by the section editor. `insert` may change every render; the registration does not. */
export function useRegisterOpenPart(partId: string, insert: (sourceId: string) => void) {
  const setPart = useContext(OpenPartContext)?.setPart;
  const latest = useRef(insert);
  useEffect(() => { latest.current = insert; });

  useEffect(() => {
    if (!setPart) return;
    const mine: OpenPart = { partId, insertCitation: (sourceId) => latest.current(sourceId) };
    setPart(() => mine);
    return () => setPart((current) => (current === mine ? null : current));
  }, [partId, setPart]);
}
