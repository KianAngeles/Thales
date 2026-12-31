"use client";

import { unstable_rethrow } from "next/navigation";
import { useEffect, useId, useRef, useState, useTransition } from "react";
import { sendReportAction } from "@/src/features/support/actions/report";
import {
  REPORT_NOTE,
  REPORT_SENT,
  reportTextProblem,
  type SendReportInput,
  type SendReportResult,
} from "@/src/features/support/domain/report";
import { Button } from "@/src/ui/button";
import { Dialog } from "@/src/ui/dialog";
import { Textarea } from "@/src/ui/textarea";

/** The page the form was opened on, and what its link knew. */
export type OpenReport = Omit<SendReportInput, "text">;

const LOST = "The connection was lost, so we can't tell if your report was sent. Your words are still here, so you can send them again.";

/** The look of a disabled button, for ones that keep the focus while they work. */
const busyLook = "aria-disabled:cursor-not-allowed aria-disabled:opacity-50";

export function ReportDialog({ report, onClose }: { report: OpenReport; onClose: () => void }) {
  const id = useId();
  const [text, setText] = useState("");
  const [message, setMessage] = useState("");
  const [invalid, setInvalid] = useState(false);
  const [sent, setSent] = useState(false);
  const [pending, startTransition] = useTransition();
  // Two presses can come before `pending` is drawn.
  const sending = useRef(false);
  const closeButton = useRef<HTMLButtonElement>(null);

  // The button that had the focus has gone.
  useEffect(() => {
    if (sent) closeButton.current?.focus();
  }, [sent]);

  function send() {
    if (sending.current) return;

    const problem = reportTextProblem(text);
    setInvalid(problem !== null);
    setMessage(problem ?? "");
    if (problem) return;

    sending.current = true;
    startTransition(async () => {
      let result: SendReportResult;

      try {
        result = await sendReportAction({ ...report, text });
      } catch (error) {
        unstable_rethrow(error);
        // It may have been saved before the connection went.
        result = { ok: false, message: LOST };
      } finally {
        sending.current = false;
      }

      if (result.ok) setSent(true);
      setMessage(result.ok ? REPORT_SENT : result.message);
    });
  }

  function close() {
    if (!sending.current) onClose();
  }

  return (
    <Dialog open onClose={close} title="Report a problem">
      <div className="flex flex-col items-start gap-2.5">
        {sent ? null : (
          <>
            <label htmlFor={id} className="text-ui font-medium text-foreground">
              What happened?
            </label>
            <Textarea
              id={id}
              value={text}
              readOnly={pending}
              aria-describedby={`${id}-note ${id}-message`}
              aria-invalid={invalid ? true : undefined}
              className="min-h-32!"
              onChange={(event) => {
                setText(event.target.value);
                setInvalid(false);
                setMessage("");
              }}
            />
            <p id={`${id}-note`} className="text-meta text-muted">
              {REPORT_NOTE}
            </p>
          </>
        )}
        {/* Always here, so what comes into it is announced. */}
        <p
          id={`${id}-message`}
          role="status"
          className={`max-w-full text-ui wrap-anywhere ${sent ? "text-foreground" : "text-warning"}`}
        >
          {message}
        </p>
        <div className="mt-1.5 flex flex-wrap gap-3">
          {sent ? (
            <Button ref={closeButton} variant="secondary" onClick={close}>
              Close
            </Button>
          ) : (
            <>
              {/* Not `disabled` while it works: that would drop the focus. */}
              <Button className={busyLook} aria-disabled={pending} onClick={send}>
                {pending ? "Sending…" : "Send"}
              </Button>
              <Button variant="secondary" className={busyLook} aria-disabled={pending} onClick={close}>
                Cancel
              </Button>
            </>
          )}
        </div>
      </div>
    </Dialog>
  );
}
