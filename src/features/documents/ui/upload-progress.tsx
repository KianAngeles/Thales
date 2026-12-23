"use client";

import { unstable_rethrow } from "next/navigation";
import { useEffect, useRef, useState, useTransition, type FormEvent } from "react";
import { sendFormPdfs, type SendFailure, type UploadStep } from "@/src/features/documents/ui/send-pdf";
import { UPLOAD_INTERRUPTED_MESSAGE } from "@/src/lib/storage/pdf-rules";
import { ProgressBar } from "@/src/ui/usage-meter";

/** An upload's step, and in a batch which file it is on. */
export type FormUploadStep = UploadStep & { index?: number; count?: number };

/** The step in words. */
export function uploadStepText(step: FormUploadStep) {
  if (step.phase === "reading") {
    return "Reading your PDF…";
  }
  const { percent, index = 0, count = 1 } = step;
  return count > 1 ? `Uploading ${index + 1} of ${count}… ${percent}%` : `Uploading… ${percent}%`;
}

/** What a live region says about a step. Never each file or percent. */
function spokenStep(step: FormUploadStep) {
  if (step.phase === "reading") {
    return uploadStepText(step);
  }
  return (step.count ?? 1) > 1 ? "Uploading your PDFs." : "Uploading your PDF.";
}

/**
 * Says an upload's start, reading step and end to screen readers, for a form
 * that shows them in its own way and has its own alert for errors. Render it
 * all the time: a live region has to be on the page before its text changes.
 */
export function UploadStatus({ step, end = "" }: { step?: FormUploadStep | null; end?: string }) {
  return (
    <span role="status" className="sr-only">
      {step ? spokenStep(step) : end}
    </span>
  );
}

/** The bar for one upload. */
export function UploadBar({ step, label = "PDF upload", className }: {
  step: FormUploadStep;
  label?: string;
  className?: string;
}) {
  return (
    <ProgressBar
      percent={step.phase === "sending" ? step.percent : 100}
      label={label}
      valueText={uploadStepText(step)}
      className={className}
    />
  );
}

/**
 * A form that sends PDFs. Use `submit` as the form's `onSubmit`, not its
 * `action`: React empties a form after its action, and a failed upload has to
 * leave everything as the student filled it in.
 *
 * Only the action runs in a transition. React holds back every other transition
 * while one is pending, and the router shows pages with them, so a send inside
 * one would keep the student on this page until it ended.
 *
 * `withFailures` is for a form that takes several files: it adds the ones that
 * couldn't be sent to the action's result. The result is null when there is
 * none: no file could be sent, or the connection dropped during the action.
 */
export function usePdfUpload<S extends { message?: string }>(
  action: (state: S, form: FormData) => Promise<S>,
  initialState: S,
  withFailures: (result: S | null, failed: SendFailure[]) => S = (result, [first]) =>
    ({ ...result, message: first.message }) as S,
) {
  const [state, setState] = useState(initialState);
  // True from the submit until the answer, so there is no gap between the two parts.
  const [pending, setPending] = useState(false);
  const [step, setStep] = useState<FormUploadStep | null>(null);
  const [, startFinish] = useTransition();
  const current = useRef<AbortController | null>(null);

  useEffect(() => () => current.current?.abort(), []);

  function done(next?: S) {
    current.current = null;
    setPending(false);
    setStep(null);
    if (next) {
      setState(next);
    }
  }

  async function send(form: FormData, signal: AbortSignal) {
    let sent: Awaited<ReturnType<typeof sendFormPdfs>>;

    try {
      sent = await sendFormPdfs(form, {
        // The reading starts after the last file.
        onStep: (next, index, count) => next.phase === "sending" && setStep({ ...next, index, count }),
        signal,
      });
    } catch (error) {
      // A redirect to sign in. Only a throw in a transition reaches the page.
      startFinish(() => {
        throw error;
      });
      return;
    }

    if (signal.aborted) {
      return done();
    }

    const { form: fields, failed } = sent;
    const finish = (result: S | null) =>
      done(failed.length > 0 ? withFailures(result, failed) : (result ?? undefined));

    if (fields.has("uploadId")) {
      setStep({ phase: "reading" });
    } else if (failed.length > 0) {
      return finish(null);
    }

    startFinish(async () => {
      try {
        finish(await action(state, fields));
      } catch (error) {
        unstable_rethrow(error);
        // The connection dropped. Thrown on, it would replace the page and lose the form.
        const message = UPLOAD_INTERRUPTED_MESSAGE;
        const unsaved = fields.getAll("fileName").map((name) => ({ name: String(name), message }));
        done(failed.length > 0 ? withFailures(null, [...unsaved, ...failed]) : ({ message } as S));
      }
    });
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    // The ref catches a second submit that comes before the button is disabled.
    if (pending || current.current) {
      return;
    }

    current.current = new AbortController();
    setPending(true);
    void send(new FormData(event.currentTarget), current.current.signal);
  }

  return { state, submit, pending, step };
}

/**
 * How far an upload is, or why it failed. Always rendered, because a live
 * region has to be on the page before its text changes. It says the start, the
 * reading step and the message, never each file or percent.
 */
export function UploadProgress({ step, message }: { step: FormUploadStep | null; message?: string }) {
  const sending = step?.phase === "sending" ? uploadStepText(step) : null;

  return (
    <div>
      <div role="status">
        {sending ? (
          <span className="sr-only">{spokenStep(step!)}</span>
        ) : step ? (
          <p className="pb-2 text-ui text-muted">{uploadStepText(step)}</p>
        ) : message ? (
          <p className="mb-4 break-words rounded-panel border border-warning/45 px-4 py-3 text-ui leading-6 text-warning">
            {message}
          </p>
        ) : null}
      </div>

      {step ? (
        <>
          {/* The bar says this to screen readers. */}
          {sending ? (
            <p aria-hidden="true" className="pb-2 text-ui tabular-nums text-muted">
              {sending}
            </p>
          ) : null}
          <UploadBar step={step} className="mb-4" />
        </>
      ) : null}
    </div>
  );
}
