"use client";

import Link from "next/link";
import { Mascot } from "@/src/features/study-partner/ui/widget/mascot";
import {
  DocumentIcon,
  PlusIcon,
  WarningIcon,
  XIcon,
} from "@/src/features/study-partner/ui/icons";
import type { DocumentContextResources } from "@/src/features/study-partner/server/sessions";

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
 * the strip never implies Thales has material it does not have.
 */
function describeResources(document: StudyContextDocument) {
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

function FactList({ items }: { items: string[] }) {
  return (
    <>
      {items.map((item, index) => (
        <span key={item} className="flex items-center gap-1.5">
          {index > 0 ? (
            <span aria-hidden="true" className="text-border">
              &middot;
            </span>
          ) : null}
          {item}
        </span>
      ))}
    </>
  );
}

const actionClassName =
  "inline-flex shrink-0 items-center gap-1.5 rounded-full border border-border/70 px-3 py-1.5 text-xs font-semibold text-muted transition-colors hover:border-primary/30 hover:bg-surface-strong hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-55";

type StudyContextHeaderProps = {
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
   * would reflow the header on every message.
   */
  disabled?: boolean;
  onDetach?: () => void;
  onAttach?: () => void;
  onReattach?: (document: StudyContextDocument) => void;
};

export function StudyContextHeader({
  document,
  previousDocument = null,
  disabled = false,
  onDetach,
  onAttach,
  onReattach,
}: StudyContextHeaderProps) {
  return (
    <header className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-border/50 px-4 py-3 lg:px-8 lg:py-4">
      <p className="flex shrink-0 items-center gap-2.5">
        <Mascot className="size-7 shrink-0" />
        <span className="text-sm font-semibold text-foreground">Thales</span>
      </p>

      <span
        aria-hidden="true"
        className="hidden h-7 w-px shrink-0 bg-border sm:block"
      />

      {document ? (
        <div
          key={document.id}
          className="study-context-swap flex min-w-0 flex-1 items-center gap-3"
        >
          <span className="hidden size-9 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary sm:flex">
            <DocumentIcon className="size-[18px]" />
          </span>

          <div className="min-w-0 flex-1">
            <Link
              href={`/documents/${document.id}`}
              title={`Open ${document.title}`}
              className="block truncate text-sm font-semibold text-foreground underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              {document.title}
            </Link>

            <p className="mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs leading-5 text-muted">
              {/* The dot carries the colour; the words stay on the
                  foreground token, which is the only one that clears 4.5:1
                  at this size in both themes. */}
              <span className="flex items-center gap-1.5 font-medium text-foreground">
                <span
                  aria-hidden="true"
                  className="size-1.5 rounded-full bg-success"
                />
                Answering from this document
              </span>
              <span aria-hidden="true" className="text-border">
                &middot;
              </span>
              <FactList items={describeResources(document)} />
            </p>
          </div>

          {onDetach ? (
            <button
              type="button"
              onClick={onDetach}
              disabled={disabled}
              className={actionClassName}
            >
              <XIcon className="size-3.5" />
              <span className="hidden sm:inline">Detach</span>
              <span className="sr-only sm:hidden">
                Detach {document.title}
              </span>
            </button>
          ) : null}
        </div>
      ) : (
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1">
          <p className="min-w-0 flex-1 text-xs leading-5 text-muted">
            <span className="font-semibold text-foreground">General study</span>
            <span aria-hidden="true" className="mx-1.5 text-border">
              &middot;
            </span>
            No document attached, so answers come from general knowledge.
          </p>

          {previousDocument && onReattach ? (
            <button
              type="button"
              onClick={() => onReattach(previousDocument)}
              disabled={disabled}
              title={`Ground this conversation in ${previousDocument.title} again`}
              className={`${actionClassName} max-w-full`}
            >
              <DocumentIcon className="size-3.5 shrink-0" />
              <span className="truncate">
                Reattach {previousDocument.title}
              </span>
            </button>
          ) : null}

          {onAttach ? (
            <button
              type="button"
              onClick={onAttach}
              disabled={disabled}
              className={actionClassName}
            >
              <PlusIcon className="size-3.5" />
              {previousDocument ? "Pick another" : "Attach a document"}
            </button>
          ) : null}
        </div>
      )}

      {document?.resources.needsGeminiToRead ? (
        <p className="flex w-full items-start gap-2 rounded-xl border border-warning/40 bg-warning/10 px-3 py-2 text-xs leading-5 text-foreground">
          <WarningIcon className="mt-0.5 size-3.5 shrink-0 text-warning" />
          <span>
            No text could be extracted from this PDF, so only Gemini can read
            it. If a backup model answers, it will say what it could not see.
          </span>
        </p>
      ) : null}
    </header>
  );
}
