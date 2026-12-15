"use client";

import { AskQuote, type AskAgainRequest } from "@/src/features/research/ui/ask-quote";

// "Answered from 4 of 12 papers · Ask again using all", under a reply that was
// given only the relevant papers. Asking again with all of them costs credits,
// so it goes through the same quote and confirm as Ask again after a flag.

type AnsweredFromLineProps = {
  projectId: string;
  sessionId: string;
  messageId: string;
  givenCount: number;
  availableCount: number;
  busy: boolean;
  onAskAll: (request: AskAgainRequest) => Promise<{ quote?: number } | undefined>;
};

export function AnsweredFromLine({ projectId, sessionId, messageId, givenCount, availableCount, busy, onAskAll }: AnsweredFromLineProps) {
  return (
    <div className="mt-2 flex min-w-0 flex-col gap-1.5">
      <AskQuote projectId={projectId} sessionId={sessionId} messageId={messageId} mode="all" busy={busy} onAskAgain={onAskAll}
        triggerLabel="Ask again using all" priceLabel="Ask again using all"
        triggerClassName="min-h-11 h-auto min-w-0 whitespace-normal px-1 py-1.5 text-left text-meta"
        renderTrigger={(button) => (
          <p className="flex min-w-0 flex-wrap items-center gap-x-1 gap-y-0 text-meta text-muted">
            <span className="min-w-0">Answered from {givenCount} of {availableCount} papers ·</span>
            {button}
          </p>
        )} />
    </div>
  );
}
