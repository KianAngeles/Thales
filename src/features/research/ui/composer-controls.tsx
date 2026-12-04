import type { KeyboardEvent } from "react";
import { Spinner } from "@/src/ui/spinner";

/**
 * The composer shape every chat in the app shares, Study Partner included: a
 * bordered box with the text on top and a row of controls under it, the send
 * button last and the only filled thing in it.
 */
export const composerSurfaceClass = "flex flex-col gap-2 rounded-card border border-border-stronger bg-surface py-2.5 pl-3.5 pr-2.5 transition-colors focus-within:border-faint";
export const composerTextareaClass = "block field-sizing-content min-h-[42px] pointer-coarse:min-h-11 max-h-48 w-full resize-none overflow-y-auto bg-transparent p-0 text-reading text-foreground outline-none placeholder:text-faint disabled:text-faint";
/** A secondary control in the composer's bottom row: a picker, or the + button. */
export const composerControlClass = "inline-flex h-[30px] min-w-0 items-center gap-1.5 rounded-control border border-border-strong px-2.5 text-meta font-medium text-foreground transition-colors hover:bg-surface-2 focus-visible:outline-2 focus-visible:outline-ring disabled:cursor-not-allowed disabled:text-faint";

export function submitComposerOnEnter(event: KeyboardEvent<HTMLTextAreaElement>) {
  if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
    event.preventDefault();
    event.currentTarget.form?.requestSubmit();
  }
}

export function ComposerSendButton({ label, pending, disabled }: { label: string; pending: boolean; disabled: boolean }) {
  return (
    <button type="submit" disabled={disabled} aria-label={label}
      className="flex size-8 shrink-0 items-center justify-center rounded-control bg-primary text-on-primary transition-[background-color,opacity] hover:bg-primary-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-40">
      {pending ? <Spinner className="size-4" /> : (
        <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" className="size-[15px]">
          <path d="M12 19V5M5 12l7-7 7 7" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      )}
    </button>
  );
}
