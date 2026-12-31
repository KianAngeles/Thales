"use client";

import { useActionState, useEffect, useId, useRef, useState } from "react";
import type { ChatReplyFlagReason } from "@prisma/client";
import { flagReplyAction, unflagReplyAction, type ReplyFlagFormState } from "@/src/features/research/actions/reply-flags";
import { MAX_FLAG_NOTE, REPLY_FLAG_LABELS, REPLY_FLAG_REASONS } from "@/src/features/research/domain/reply-flags";
import { ReportProblemLink } from "@/src/features/support/ui/report-problem-link";
import { Button } from "@/src/ui/button";
import { AskQuote, type AskAgainRequest } from "@/src/features/research/ui/ask-quote";

export type { AskAgainRequest };

// Flag a finished model reply, take the flag back, and ask again once flagged.
// Flagging is free. Ask again spends credits, so its price is only fetched on
// a click and the student confirms the number they saw.

export type ReplyFlagValue = { reason: ChatReplyFlagReason; note: string | null };

type ReplyFlagProps = {
  projectId: string;
  sessionId: string;
  messageId: string;
  flag?: ReplyFlagValue;
  canAskAgain?: boolean;
  busy: boolean;
  onFlagChange: (flag: ReplyFlagValue | undefined) => void;
  /** Resolves with a higher price when the server refused to run at the quoted one. */
  onAskAgain: (request: AskAgainRequest) => Promise<{ quote?: number } | undefined>;
};

const noState: ReplyFlagFormState = {};
const note = "text-meta text-muted";
const quietClass =
  "min-h-11 rounded-control px-1 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring " + note;

export function ReplyFlag({ projectId, sessionId, messageId, flag, canAskAgain, busy, onFlagChange, onAskAgain }: ReplyFlagProps) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState<ChatReplyFlagReason | null>(null);
  const [text, setText] = useState("");
  const flagButton = useRef<HTMLButtonElement>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const undoButton = useRef<HTMLButtonElement>(null);
  // Which control should take focus once the next render has mounted it.
  const pendingFocus = useRef<"form" | "flag" | "undo" | null>(null);

  const [flagState, flagAction, flagging] = useActionState(async (prev: ReplyFlagFormState, formData: FormData) => {
    const result = await flagReplyAction(prev, formData);
    if (result.saved) {
      const chosen = String(formData.get("reason"));
      const typed = String(formData.get("note") ?? "").trim();
      pendingFocus.current = "undo";
      setOpen(false);
      setText("");
      setReason(null);
      onFlagChange({ reason: chosen as ChatReplyFlagReason, note: typed || null });
    }
    return result;
  }, noState);
  const [unflagState, unflagAction, unflagging] = useActionState(async (prev: ReplyFlagFormState, formData: FormData) => {
    const result = await unflagReplyAction(prev, formData);
    if (result.saved) {
      pendingFocus.current = "flag";
      onFlagChange(undefined);
    }
    return result;
  }, noState);

  useEffect(() => {
    const target = pendingFocus.current;
    if (!target) return;
    const element = target === "form" ? formRef.current?.querySelector<HTMLElement>("input[type=radio]")
      : target === "undo" ? undoButton.current
      : flagButton.current;
    if (element) {
      pendingFocus.current = null;
      element.focus();
    }
  }, [open, flag]);

  function openForm() {
    pendingFocus.current = "form";
    setOpen(true);
  }

  function close() {
    pendingFocus.current = "flag";
    setOpen(false);
  }

  const report = (
    <ReportProblemLink label="Report" messageId={messageId} className={"inline-flex items-center " + quietClass} />
  );

  if (flag) {
    return (
      <div className="mt-2 flex min-w-0 flex-col gap-1.5">
        <form action={unflagAction} className={"flex min-w-0 flex-wrap items-center gap-x-1 gap-y-1 " + note}>
          <input type="hidden" name="messageId" value={messageId} />
          <span className="min-w-0 wrap-anywhere">You flagged this: {REPLY_FLAG_LABELS[flag.reason].toLowerCase()} · </span>
          <button ref={undoButton} type="submit" disabled={unflagging}
            className="min-h-11 rounded-control px-1 text-foreground underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50">
            Undo
          </button>
          {report}
        </form>
        {flag.note ? <p className={"wrap-anywhere whitespace-pre-wrap " + note}>{flag.note}</p> : null}
        {unflagState.message ? <p role="alert" className="text-meta text-warning">{unflagState.message}</p> : null}
        {canAskAgain ? (
          <AskQuote projectId={projectId} sessionId={sessionId} messageId={messageId} busy={busy} onAskAgain={onAskAgain}
            triggerLabel="Ask again, sticking to the papers" priceLabel="Ask again" />
        ) : null}
      </div>
    );
  }

  if (!open) {
    return (
      <div className="mt-1 flex gap-1">
        <button ref={flagButton} type="button" onClick={openForm}
          className={quietClass}>
          Flag
        </button>
        {report}
      </div>
    );
  }

  return (
    <form ref={formRef} action={flagAction} onKeyDown={(event) => { if (event.key === "Escape") { event.stopPropagation(); close(); } }}
      className="mt-2 flex min-w-0 flex-col gap-3 rounded-panel border border-border p-3">
      <input type="hidden" name="messageId" value={messageId} />
      <fieldset className="min-w-0">
        <legend className="mb-1.5 text-ui font-medium text-foreground">What&apos;s wrong?</legend>
        <div className="flex min-w-0 flex-col gap-1">
          {REPLY_FLAG_REASONS.map((value) => (
            <label key={value} className="flex min-h-11 min-w-0 items-center gap-2 text-ui text-body">
              <input type="radio" name="reason" value={value} checked={reason === value} required
                onChange={() => setReason(value)} className="size-4 shrink-0 accent-current" />
              <span className="min-w-0 wrap-anywhere">{REPLY_FLAG_LABELS[value]}</span>
            </label>
          ))}
        </div>
      </fieldset>
      <div className="flex min-w-0 flex-col gap-1">
        <label htmlFor={id + "-note"} className="text-ui text-body">Add a note (optional)</label>
        <textarea id={id + "-note"} name="note" rows={2} maxLength={MAX_FLAG_NOTE} value={text} aria-describedby={id + "-count"}
          onChange={(event) => setText(event.target.value)}
          className="w-full min-w-0 resize-y rounded-control border border-border-strong bg-transparent px-2.5 py-2 text-ui text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" />
        <span id={id + "-count"} className="font-mono text-label tabular-nums text-faint">{text.length} / {MAX_FLAG_NOTE}</span>
      </div>
      {flagState.message ? <p role="alert" className="text-meta text-warning">{flagState.message}</p> : null}
      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" size="sm" className="min-h-11" disabled={flagging || !reason} aria-describedby={id + "-kept"}>Flag</Button>
        <Button type="button" variant="ghost" size="sm" className="min-h-11" onClick={close}>Cancel</Button>
        {report}
      </div>
      <p id={id + "-kept"} className="text-meta text-faint">Flagged replies are kept so Thales can learn from mistakes.</p>
    </form>
  );
}
