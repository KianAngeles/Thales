"use client";

import Link from "next/link";
import type { NoSourcesCard } from "@/src/features/research/domain/chat-reply";
import { Button, buttonVariants } from "@/src/ui/button";

function noteText(sourceCount: number) {
  if (sourceCount === 1) {
    return "Your 1 source hasn't been read yet, so I can't answer from it. Add its PDF and read it in Sources, then ask again.";
  }
  if (sourceCount > 1) {
    return `None of your ${sourceCount} sources has been read yet, so I can't answer from them. Add their PDFs and read them in Sources, then ask again.`;
  }
  return "Add a few papers first so I can answer from them.";
}

// The text is UI-owned, so the stored card only carries the suggested query
// and, when the project has sources that cannot be read yet, how many.
export function ChatNoSourcesCard({ card, onSearch, disabled, sourcesHref }: {
  card: NoSourcesCard;
  onSearch: (query: string) => void;
  disabled?: boolean;
  /** Where the Sources panel tab lives. */
  sourcesHref?: string;
}) {
  const sourceCount = card.sourceCount ?? 0;
  const query = card.suggestQuery.trim();
  return (
    <div className="flex min-w-0 flex-col items-start gap-2.5">
      <p className="text-reading leading-[1.7] text-body">{noteText(sourceCount)}</p>
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        {sourceCount > 0 && sourcesHref ? (
          <Link href={sourcesHref} className={buttonVariants({ variant: "primary", size: "sm", className: "min-h-11" })}>
            Open Sources
          </Link>
        ) : null}
        {query.length >= 3 ? (
          <Button type="button" variant="secondary" size="sm" className="min-h-11 max-w-full wrap-anywhere text-left"
            disabled={disabled} onClick={() => onSearch(card.suggestQuery)}>
            {`Find papers on "${card.suggestQuery}"`}
          </Button>
        ) : null}
      </div>
    </div>
  );
}
