"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { WarningIcon } from "@/src/features/study-partner/ui/icons";
import { MoreHorizontalIcon, PaperclipIcon } from "@/src/ui/icons";
import { Menu, MenuItem, MenuSeparator } from "@/src/ui/menu";
import type { DocumentContextResources } from "@/src/features/study-partner/domain/types";

export type StudyContextDocument = {
  id: string;
  title: string;
  sourceType: "PDF" | "MANUAL";
  resources: DocumentContextResources;
};

/**
 * Everything here is counted from saved records — a summary row, the cards
 * in a set, the questions in a quiz, the most recent attempt. A resource
 * the student has not made yet is left out rather than shown as zero, so
 * the line never implies Thales has material it does not have.
 */
export function describeResources(document: StudyContextDocument) {
  const { resources } = document;
  const facts: string[] = [document.sourceType === "PDF" ? "PDF" : "Notes"];

  if (resources.hasSummary) {
    facts.push("Summary saved");
  }

  if (resources.flashcardCount > 0) {
    facts.push(
      `${resources.flashcardCount} flashcard${resources.flashcardCount === 1 ? "" : "s"}`,
    );
  }

  if (resources.quizQuestionCount > 0) {
    facts.push(
      `${resources.quizQuestionCount} quiz question${
        resources.quizQuestionCount === 1 ? "" : "s"
      }`,
    );
  }

  if (resources.lastScorePercent !== null) {
    facts.push(`Last quiz ${resources.lastScorePercent}%`);
  }

  if (facts.length === 1) {
    facts.push("Nothing generated yet");
  }

  return facts;
}

type StudyContextHeaderProps = {
  /** The conversation's saved title; a new chat has none yet. */
  title?: string | null;
  document: StudyContextDocument | null;
  /**
   * A document this conversation used earlier but that is no longer
   * grounding it. Reopening a saved chat deliberately starts unattached, so
   * without this the student would have to remember what it was about and
   * find it again in the picker.
   */
  previousDocument?: StudyContextDocument | null;
  /**
   * Set while a send is in flight: grounding must not change mid-turn. The
   * controls stay in place and go inert rather than disappearing, which
   * would reflow the bar on every message.
   */
  disabled?: boolean;
  onDetach?: () => void;
  onAttach?: () => void;
  onReattach?: (document: StudyContextDocument) => void;
};

/**
 * The chat's top bar: its title, what the next answer will be grounded in,
 * and the controls that change that. The pill states a fact and is never a
 * control, so it reads the same whether or not the menu is open.
 */
export function StudyContextHeader({
  title,
  document,
  previousDocument = null,
  disabled = false,
  onDetach,
  onAttach,
  onReattach,
}: StudyContextHeaderProps) {
  const router = useRouter();
  const facts = document ? describeResources(document) : [];

  return (
    <>
      <header className="flex h-14 shrink-0 items-center gap-3 border-b border-border px-4 lg:px-6">
        <h1 className="min-w-0 flex-1 truncate text-reading font-medium text-foreground">
          {title?.trim() || "New chat"}
        </h1>

        {document ? (
          <Link
            key={document.id}
            href={`/documents/${document.id}`}
            title={`${document.title} · ${facts.join(" · ")}`}
            className="study-context-swap flex h-[26px] min-w-0 max-w-[45%] items-center gap-1.5 rounded-full border border-border-strong px-2.5 text-meta text-muted transition-colors hover:border-border-stronger hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:max-w-[18rem]"
          >
            <span aria-hidden="true" className="size-[7px] shrink-0 rounded-full bg-foreground" />
            <span className="truncate">Using {document.title}</span>
          </Link>
        ) : (
          <span className="flex h-[26px] min-w-0 items-center gap-1.5 rounded-full border border-border-strong px-2.5 text-meta text-muted">
            <span
              aria-hidden="true"
              className="size-[7px] shrink-0 rounded-full border-[1.5px] border-faint"
            />
            <span className="truncate">
              General knowledge<span className="hidden sm:inline"> · no document</span>
            </span>
          </span>
        )}

        {onAttach ? (
          <button
            type="button"
            onClick={onAttach}
            disabled={disabled}
            aria-label={document ? "Change the attached document" : "Attach document"}
            className="flex h-[30px] shrink-0 items-center gap-1.5 rounded-control border border-border-strong px-2.5 text-meta font-medium text-foreground transition-colors hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50 sm:px-3"
          >
            <PaperclipIcon className="size-[13px]" />
            <span className="hidden sm:inline">
              {document ? "Change document" : "Attach document"}
            </span>
          </button>
        ) : null}

        <Menu
          triggerLabel="Chat options"
          trigger={<MoreHorizontalIcon className="size-4" />}
          triggerClassName="flex size-[30px] items-center justify-center rounded-control text-muted transition-colors hover:bg-surface-2 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          align="end"
          portal
        >
          {document && onDetach ? (
            <MenuItem onSelect={onDetach} disabled={disabled}>
              Detach {document.title}
            </MenuItem>
          ) : null}
          {!document && previousDocument && onReattach ? (
            <MenuItem onSelect={() => onReattach(previousDocument)} disabled={disabled}>
              Reattach {previousDocument.title}
            </MenuItem>
          ) : null}
          {document || (previousDocument && onReattach) ? <MenuSeparator /> : null}
          <MenuItem onSelect={() => router.push("/study-partner")}>New chat</MenuItem>
        </Menu>
      </header>

      {document?.resources.needsGeminiToRead ? (
        <p className="flex shrink-0 items-start gap-2 border-b border-border px-4 py-2 text-meta text-warning lg:px-6">
          <WarningIcon className="mt-0.5 size-3.5 shrink-0" />
          <span>
            No text could be extracted from this PDF, so only Gemini can read
            it. If a backup model answers, it will say what it could not see.
          </span>
        </p>
      ) : null}
    </>
  );
}
