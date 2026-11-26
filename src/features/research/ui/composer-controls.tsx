import type { KeyboardEvent } from "react";
import { Button } from "@/src/ui/button";
import { SendIcon } from "@/src/ui/icons";
import { Spinner } from "@/src/ui/spinner";

export const composerSurfaceClass = "rounded-[26px] border border-border bg-surface px-4 py-3 shadow-[var(--shadow-soft)] transition-[border-color,box-shadow] focus-within:border-primary/60 focus-within:ring-4 focus-within:ring-ring motion-reduce:transition-none sm:px-5";
export const composerTextareaClass = "block field-sizing-content min-h-12 max-h-48 w-full resize-none overflow-y-auto bg-transparent py-0.5 text-base leading-6 text-foreground caret-primary outline-none placeholder:text-muted";

export function submitComposerOnEnter(event: KeyboardEvent<HTMLTextAreaElement>) {
  if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
    event.preventDefault();
    event.currentTarget.form?.requestSubmit();
  }
}

export function ComposerSendButton({ label, pending, disabled }: { label: string; pending: boolean; disabled: boolean }) {
  return (
    <Button type="submit" size="sm" className="size-10 shrink-0 px-0" disabled={disabled} aria-label={label}>
      {pending ? <Spinner className="size-4" /> : <SendIcon className="size-5 -rotate-90" />}
    </Button>
  );
}
