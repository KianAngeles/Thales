"use client";

import type { NoSourcesCard } from "@/src/features/research/domain/chat-reply";
import { Button } from "@/src/ui/button";

// The text is UI-owned, so the stored card only carries the suggested query.
export function ChatNoSourcesCard({ card, onSearch, disabled }: {
  card: NoSourcesCard;
  onSearch: (query: string) => void;
  disabled?: boolean;
}) {
  return (
    <div className="flex min-w-0 flex-col items-start gap-2.5">
      <p className="text-reading leading-[1.7] text-body">Add a few papers first so I can answer from them.</p>
      {card.suggestQuery ? (
        <Button type="button" variant="secondary" size="sm" className="min-h-11 max-w-full wrap-anywhere text-left"
          disabled={disabled} onClick={() => onSearch(card.suggestQuery)}>
          {`Find papers on "${card.suggestQuery}"`}
        </Button>
      ) : null}
    </div>
  );
}
