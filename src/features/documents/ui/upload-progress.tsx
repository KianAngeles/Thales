"use client";

import {
  startTransition,
  useActionState,
  useEffect,
  useRef,
  useState,
  type FormEvent,
} from "react";
import { withPdfUpload, type UploadStep } from "@/src/features/documents/ui/send-pdf";
import { ProgressBar } from "@/src/ui/usage-meter";

/**
 * A form that sends PDFs. Use `submit` as the form's `onSubmit`, not its
 * `action`: React empties a form after its action, and a failed upload has to
 * leave everything as the student filled it in.
 */
export function usePdfUpload<S extends { message?: string }>(
  action: (state: S, form: FormData) => Promise<S>,
  initialState: Awaited<S>,
) {
  const [step, setStep] = useState<UploadStep | null>(null);
  const current = useRef<AbortController | null>(null);
  const [state, run, pending] = useActionState<S, { form: FormData; signal: AbortSignal }>(
    async (previous, { form, signal }) => {
      try {
        return await withPdfUpload(action, (next) => setStep(next), signal)(previous, form);
      } finally {
        current.current = null;
      }
    },
    initialState,
  );

  useEffect(() => () => current.current?.abort(), []);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    // The ref catches a second submit that comes before the button is disabled.
    if (pending || current.current) {
      return;
    }

    const form = new FormData(event.currentTarget);
    const controller = new AbortController();
    current.current = controller;
    // Outside the transition, or it would not show until the upload is over.
    setStep({ phase: "sending", percent: 0 });
    startTransition(() => run({ form, signal: controller.signal }));
  }

  return { state, submit, pending, step: pending ? step : null };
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
