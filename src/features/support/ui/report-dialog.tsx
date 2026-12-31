"use client";

import { useEffect, useId, useRef, useState } from "react";
import {
  REPORT_NOTE,
  REPORT_SENT,
  reportTextProblem,
  type SendReportInput,
} from "@/src/features/support/domain/report";
import { sendReport } from "@/src/features/support/ui/send-report";
import { busyLook, Button } from "@/src/ui/button";
import { Dialog } from "@/src/ui/dialog";
import { Textarea } from "@/src/ui/textarea";

/** The page the form was opened on, and what its link knew. */
export type OpenReport = Omit<SendReportInput, "text">;

export function ReportDialog({ report, onClose }: { report: OpenReport; onClose: () => void }) {
  const id = useId();
  const [text, setText] = useState("");
  const [message, setMessage] = useState("");
  const [invalid, setInvalid] = useState(false);
  const [sent, setSent] = useState(false);
  // Not a transition: React keeps those pending until every other one on the page
  // ends, and an AI job takes minutes.
  const [pending, setPending] = useState(false);
  // Two presses can come before `pending` is drawn.
  const sending = useRef(false);
  const closeButton = useRef<HTMLButtonElement>(null);

  // The button that had the focus has gone.
  useEffect(() => {
    if (sent) closeButton.current?.focus();
  }, [sent]);

  async function send() {
    if (sending.current) return;

    const problem = reportTextProblem(text);
    setInvalid(problem !== null);
    setMessage(problem ?? "");
    if (problem) return;

    sending.current = true;
    setPending(true);
    const result = await sendReport({ ...report, text });
    sending.current = false;
    setPending(false);
    setSent(result.ok);
    setMessage(result.ok ? REPORT_SENT : result.message);
  }

  function close() {
    if (!sending.current) onClose();
  }

  return (
    <Dialog open onClose={close} keepOnOutsideClick={!sent && text.trim() !== ""} title="Report a problem">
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
