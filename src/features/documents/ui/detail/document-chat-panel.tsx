"use client";

import { useState } from "react";
import Link from "next/link";
import { useAskWidget } from "@/src/features/study-partner/ui/widget/ask-widget-context";
import { Mascot } from "@/src/features/study-partner/ui/widget/mascot";
import { DocumentIcon, ExternalLinkIcon, SendIcon } from "@/src/ui/icons";
import { buttonVariants } from "@/src/ui/button";

// The sidebar's way into Thales.
//
// Deliberately not a second chat. The floating helper is already mounted by the
// app shell, already grounded in whatever page you are on, and already holds
// the conversation — so this panel is the composer and the openers, and the
// answer appears where every other answer on every other page appears. Two
// live threads about the same document, kept in two places, is the version of
// this that goes wrong.
//
// It only works while that helper exists. With the floating-widget preference
// off, nothing is mounted to receive the text, so the panel drops the composer
// and points at the full study partner instead of offering controls that
// silently do nothing.

const openers = [
  { label: "Explain this simply", prompt: "Explain this in simple terms." },
  { label: "What are the key points?", prompt: "What are the key points here?" },
  { label: "Quiz me on this", prompt: "Quiz me on this." },
];

type DocumentChatPanelProps = {
  documentTitle: string;
  studyPartnerHref: string;
  /** The floating helper is mounted, so there is something to hand text to. */
  widgetAvailable: boolean;
};

export function DocumentChatPanel({
  documentTitle,
  studyPartnerHref,
  widgetAvailable,
}: DocumentChatPanelProps) {
  const askWidget = useAskWidget();
  const [draft, setDraft] = useState("");

  function send(message: string) {
    const trimmed = message.trim();

    if (!trimmed) {
      return;
    }

    askWidget(trimmed);
    setDraft("");
  }

  return (
    <section>
      <h2 className="text-[11px] font-sans font-semibold uppercase tracking-[0.18em] text-muted">
        Study with Thales
      </h2>

      <div className="mt-3.5 flex flex-col overflow-hidden rounded-2xl border border-border bg-surface/70">
        <div className="flex items-center gap-2.5 border-b border-border/70 px-4 py-3.5">
          <Mascot className="size-7 shrink-0" />
          <div className="min-w-0 flex-1">
            <p className="text-sm font-semibold text-foreground">Thales</p>
            <p className="text-xs text-muted">Answering from this document</p>
          </div>
          <Link
            href={studyPartnerHref}
            aria-label="Open the full study partner"
            className="inline-flex size-[30px] items-center justify-center rounded-full text-muted transition-colors hover:bg-surface-strong hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <ExternalLinkIcon className="size-[15px]" />
          </Link>
        </div>

        <div className="px-4 pt-3">
          <p className="inline-flex max-w-full items-center gap-2 rounded-[10px] bg-primary/10 px-2.5 py-1.5 text-xs font-medium text-primary">
            <DocumentIcon className="size-[13px] shrink-0" />
            <span className="truncate">{documentTitle}</span>
          </p>
        </div>

        {widgetAvailable ? (
          <>
            <div className="flex flex-col gap-3.5 px-4 py-3.5">
              <p className="text-[13px] leading-6 text-muted">
                Ask anything about this document. Answers are grounded in this
                file and its saved study material.
              </p>
              <div className="grid gap-1.5">
                {openers.map((opener) => (
                  <button
                    key={opener.label}
                    type="button"
                    onClick={() => send(opener.prompt)}
                    className="rounded-xl border border-border/60 px-3 py-2.5 text-left text-[13px] font-medium leading-5 text-muted transition-colors hover:border-primary/25 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    {opener.label}
                  </button>
                ))}
              </div>
            </div>

            <form
              onSubmit={(event) => {
                event.preventDefault();
                send(draft);
              }}
              className="flex items-end gap-2 border-t border-border/70 p-3"
            >
              <textarea
                rows={1}
                value={draft}
                onChange={(event) => setDraft(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" && !event.shiftKey) {
                    event.preventDefault();
                    send(draft);
                  }
                }}
                placeholder="Ask about this document"
                aria-label="Message Thales"
                className="max-h-28 min-w-0 flex-1 resize-none rounded-2xl border border-border bg-background/70 px-3.5 py-2.5 text-[13px] leading-[22px] text-foreground outline-none focus:border-primary focus:ring-4 focus:ring-ring"
              />
              <button
                type="submit"
                aria-label="Send message"
                disabled={draft.trim().length === 0}
                className="grid size-10 shrink-0 place-items-center rounded-full bg-primary text-on-primary transition-colors hover:bg-primary-strong disabled:cursor-not-allowed disabled:opacity-55 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <SendIcon className="size-4" />
              </button>
            </form>
          </>
        ) : (
          <div className="flex flex-col gap-3.5 px-4 py-3.5">
            <p className="text-[13px] leading-6 text-muted">
              The floating helper is switched off in your settings. Open the full
              study partner to ask about this document.
            </p>
            <Link
              href={studyPartnerHref}
              className={buttonVariants({ variant: "secondary", size: "sm" })}
            >
              Open study partner
            </Link>
          </div>
        )}
      </div>

      <p className="mt-2.5 text-xs leading-5 text-muted">
        This chat clears itself after a day.{" "}
        <Link
          href={studyPartnerHref}
          className="rounded-sm font-semibold text-primary transition-colors hover:text-primary-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          Open full study partner
        </Link>
      </p>
    </section>
  );
}
