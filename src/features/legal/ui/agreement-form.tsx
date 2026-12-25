"use client";

import { useActionState, useEffect, useId, useRef } from "react";
import { agreeAction } from "@/src/features/auth/actions/onboarding";
import { AGREEMENT_VERSION, TICKED, type AgreementBox } from "@/src/features/legal/domain/agreement";
import { legalLinkClassName } from "@/src/features/legal/ui/legal-links";
import { Button } from "@/src/ui/button";

export function AgreementForm({ next }: { next: string }) {
  const [state, formAction, pending] = useActionState(agreeAction, {});
  const form = useRef<HTMLFormElement>(null);
  const headingId = useId();
  const messageId = useId();
  const newTabId = useId();

  // Goes to the first box that's missing, which also reads the message out
  // again after a second miss.
  useEffect(() => {
    if (state.message) {
      form.current?.querySelector<HTMLInputElement>('input[type="checkbox"]:not(:checked)')?.focus();
    }
  }, [state]);

  const box = (name: AgreementBox) => {
    const ticked = state.ticked?.includes(name) ?? false;
    const missed = Boolean(state.message) && !ticked;

    return (
      <input
        type="checkbox"
        name={name}
        value={TICKED}
        defaultChecked={ticked}
        aria-invalid={missed || undefined}
        aria-describedby={missed ? messageId : undefined}
        className="mt-0.5 size-4 shrink-0 accent-primary"
      />
    );
  };

  // A new tab, so what was ticked here stays.
  const page = (href: string, name: string) => (
    <a href={href} target="_blank" rel="noopener noreferrer" aria-describedby={newTabId} className={legalLinkClassName}>
      {name}
    </a>
  );

  const label = "flex cursor-pointer items-start gap-3 px-3.5 py-3 text-ui text-foreground";

  return (
    <form ref={form} action={formAction} className="mt-6">
      {/* Imported here, not passed in, so it always comes with the words below. */}
      <input type="hidden" name="version" value={AGREEMENT_VERSION} />
      {next ? <input type="hidden" name="next" value={next} /> : null}
      <h2 id={headingId} className="text-reading font-semibold text-foreground">
        Before you start
      </h2>

      <fieldset aria-labelledby={headingId} className="mt-3 min-w-0">
        <div className="divide-y divide-border rounded-panel border border-border">
          <label className={label}>
            {box("adult")}
            <span>{"I'm 18 or older."}</span>
          </label>
          <label className={label}>
            {box("terms")}
            <span>
              I agree to the {page("/terms", "Terms")} and have read the {page("/privacy", "Privacy")} page.
            </span>
          </label>
          <label className={label}>
            {box("ai")}
            <span>
              {"I understand that Google and Groq process what I send to the AI, and that people at Google may read it. I won't add private details about myself or others."}
            </span>
          </label>
        </div>
        <span id={newTabId} hidden>
          Opens in a new tab
        </span>
        {state.message ? (
          <p id={messageId} role="alert" className="mt-2 text-ui text-warning">
            {state.message}
          </p>
        ) : null}
      </fieldset>

      <p className="mt-4 text-ui text-muted">
        {"Not 18 yet? You can't use Thales, because the AI services it uses are for adults only."}
      </p>

      <Button type="submit" size="lg" disabled={pending} className="mt-5 w-full">
        Continue
      </Button>
    </form>
  );
}
