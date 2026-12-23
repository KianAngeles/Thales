"use client";

import { unstable_rethrow } from "next/navigation";
import { useEffect, useRef, useState, useTransition, type FormEvent } from "react";
import { sendFormPdfs, type UploadStep } from "@/src/features/documents/ui/send-pdf";
import { UPLOAD_INTERRUPTED_MESSAGE } from "@/src/lib/storage/pdf-rules";
import { ProgressBar } from "@/src/ui/usage-meter";

/**
 * A form that sends PDFs. Use `submit` as the form's `onSubmit`, not its
 * `action`: React empties a form after its action, and a failed upload has to
 * leave everything as the student filled it in.
 *
 * Only the action runs in a transition. React holds back every other transition
 * while one is pending, and the router shows pages with them, so a send inside
 * one would keep the student on this page until it ended.
 */
export function usePdfUpload<S extends { message?: string }>(
  action: (state: S, form: FormData) => Promise<S>,
  initialState: S,
) {
  const [state, setState] = useState(initialState);
  // Set from the submit until the answer, so there is no gap between the two parts.
  const [step, setStep] = useState<UploadStep | null>(null);
  const [, startFinish] = useTransition();
  const current = useRef<AbortController | null>(null);

  useEffect(() => () => current.current?.abort(), []);

  function done(next?: S) {
    current.current = null;
    setStep(null);
    if (next) {
      setState(next);
    }
  }

  async function send(form: FormData, signal: AbortSignal) {
    let sent: Awaited<ReturnType<typeof sendFormPdfs>>;

    try {
      sent = await sendFormPdfs(form, { onStep: (next) => setStep(next), signal });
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
    if ("message" in sent) {
      return done({ message: sent.message } as S);
    }

    const { form: fields } = sent;

    startFinish(async () => {
      try {
        done(await action(state, fields));
      } catch (error) {
        unstable_rethrow(error);
        // The connection dropped. Thrown on, it would replace the page and lose the form.
        done({ message: UPLOAD_INTERRUPTED_MESSAGE } as S);
      }
    });
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    // The ref catches a second submit that comes before the button is disabled.
    if (step || current.current) {
      return;
    }

    current.current = new AbortController();
    void send(new FormData(event.currentTarget), current.current.signal);
  }

  return { state, submit, pending: step !== null, step };
}

/**
 * How far an upload is, or why it failed. Always rendered, because a live
 * region has to be on the page before its text changes. It says the start, the
 * reading step and the message, never each percent.
 */
export function UploadProgress({ step, message }: { step: UploadStep | null; message?: string }) {
  const sending = step?.phase === "sending" ? `Uploading… ${step.percent}%` : null;

  return (
    <div>
      <div role="status">
        {sending ? (
          <span className="sr-only">Uploading your PDF.</span>
        ) : step ? (
          <p className="pb-2 text-ui text-muted">Reading your PDF…</p>
        ) : message ? (
          <p className="mb-4 rounded-panel border border-warning/45 px-4 py-3 text-ui text-warning">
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
          <ProgressBar
            percent={step.phase === "sending" ? step.percent : 100}
            label="PDF upload"
            valueText={sending ?? "Reading your PDF…"}
            className="mb-4"
          />
        </>
      ) : null}
    </div>
  );
}
