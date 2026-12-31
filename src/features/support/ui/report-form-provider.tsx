"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { ReportDialog, type OpenReport } from "@/src/features/support/ui/report-dialog";
import { ReportFormContext, type ReportAbout } from "@/src/features/support/ui/report-form-context";
import { focusableElements } from "@/src/ui/dialog";

/**
 * Holds the one report form of the app. It is drawn here, not beside its link:
 * the account menu closes when its item is used, and a chat reply can go away.
 */
export function ReportFormProvider({ signedIn, children }: { signedIn: boolean; children: ReactNode }) {
  const [report, setReport] = useState<OpenReport | null>(null);
  /** What the opener was inside, nearest first. */
  const around = useRef<HTMLElement[]>([]);

  const open = useCallback((about: ReportAbout) => {
    around.current = [];
    for (let part = document.activeElement?.parentElement; part; part = part.parentElement) around.current.push(part);
    // Built anew each time, so nothing stays from the last link.
    setReport({ reference: about.reference, messageId: about.messageId, path: window.location.pathname });
  }, []);

  // The dialog has just given the focus back. If its opener has gone, the focus
  // goes to the nearest control instead.
  useEffect(() => {
    if (report || around.current.length === 0) return;
    const parts = around.current;
    around.current = [];
    if (document.activeElement && document.activeElement !== document.body) return;

    const near = parts.find((part) => part.isConnected && focusableElements(part).length > 0);
    if (!near) return;
    const controls = focusableElements(near);
    // The end of a chat is where the student was. A whole new page starts at its top.
    (near.querySelector("main") || near.matches("main") ? controls[0] : controls.at(-1))?.focus();
  }, [report]);

  return (
    <ReportFormContext.Provider value={signedIn ? open : null}>
      {children}
      {report ? <ReportDialog report={report} onClose={() => setReport(null)} /> : null}
    </ReportFormContext.Provider>
  );
}
