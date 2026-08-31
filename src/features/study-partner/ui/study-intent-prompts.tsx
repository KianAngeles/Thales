"use client";

import type { ComponentType, SVGProps } from "react";
import {
  ReviewIcon,
  StudyIcon,
  UnderstandIcon,
} from "@/src/features/study-partner/ui/icons";

/**
 * Openers grouped by what the student is actually trying to do, rather than
 * by what the model can be told to output.
 *
 * All but one resolve to a plain grounded answer. "Quiz me" is the
 * exception: it goes through the same path as typing the words, which
 * generates and saves a real quiz and answers with a "Start quiz" action —
 * see src/features/study-partner/domain/quiz-intent.ts. Nothing here saves a deck or claims any
 * other capability that lives on the document page instead.
 *
 * With a document attached the prompt is a complete question, so it sends on
 * click. Without one there is no "this" to ask about, so the same intent
 * hands the student an opening they finish themselves.
 */
type IntentGroup = {
  id: string;
  label: string;
  icon: ComponentType<SVGProps<SVGSVGElement>>;
  prompts: Array<{
    /** Shown on the button. */
    label: string;
    /** Sent as-is when a document is attached. */
    grounded: string;
    /** Prefilled for the student to complete when nothing is attached. */
    open: string;
  }>;
};

const intentGroups: IntentGroup[] = [
  {
    id: "understand",
    label: "Understand",
    icon: UnderstandIcon,
    prompts: [
      {
        label: "Explain this simply",
        grounded: "Explain this in simple terms.",
        open: "Explain this in simple terms: ",
      },
      {
        label: "Start me from the beginning",
        grounded: "Walk me through this as if I'm a complete beginner.",
        open: "Walk me through this as if I'm a complete beginner: ",
      },
      {
        label: "Give me an example",
        grounded: "Give me a concrete example of the main idea here.",
        open: "Give me a concrete example of ",
      },
    ],
  },
  {
    id: "study",
    label: "Study",
    icon: StudyIcon,
    prompts: [
      {
        label: "Pull out the key concepts",
        grounded: "What are the key concepts I need to know from this?",
        open: "What are the key concepts I need to know about ",
      },
      {
        label: "Quiz me",
        grounded: "Quiz me on this.",
        open: "Quiz me on ",
      },
      {
        label: "Build a study plan",
        grounded: "Turn this into a study plan I can work through.",
        open: "Help me build a study plan for ",
      },
    ],
  },
  {
    id: "review",
    label: "Review",
    icon: ReviewIcon,
    prompts: [
      {
        label: "What will I forget?",
        grounded: "Which parts of this am I most likely to forget, and why?",
        open: "What am I most likely to forget about ",
      },
      {
        label: "Find the definitions",
        grounded: "List the important definitions from this material.",
        open: "List the important definitions I should know for ",
      },
      {
        label: "One-minute review",
        grounded: "Give me a one-minute review of this before I close it.",
        open: "Give me a one-minute review of ",
      },
    ],
  },
];

type StudyIntentPromptsProps = {
  /** "grounded" sends on click; "open" prefills an opening to finish. */
  mode: "grounded" | "open";
  onSend: (prompt: string) => void;
  onPrefill: (opening: string) => void;
  disabled?: boolean;
};

export function StudyIntentPrompts({
  mode,
  onSend,
  onPrefill,
  disabled = false,
}: StudyIntentPromptsProps) {
  const grounded = mode === "grounded";

  return (
    <div className="grid w-full gap-x-6 gap-y-5 text-left sm:grid-cols-3">
      {intentGroups.map((group) => {
        const Icon = group.icon;

        return (
          <section key={group.id} aria-labelledby={`intent-${group.id}`}>
            <h3
              id={`intent-${group.id}`}
              className="flex items-center gap-2 px-2 font-sans text-[11px] font-semibold uppercase tracking-[0.18em] text-muted"
            >
              <Icon className="size-3.5 shrink-0" />
              {group.label}
            </h3>

            <div className="mt-1.5 grid">
              {group.prompts.map((prompt) => (
                <button
                  key={prompt.label}
                  type="button"
                  disabled={disabled}
                  onClick={() =>
                    grounded ? onSend(prompt.grounded) : onPrefill(prompt.open)
                  }
                  title={grounded ? prompt.grounded : undefined}
                  className="rounded-xl px-2 py-2 text-left text-sm leading-6 text-muted transition-colors hover:bg-surface-strong hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-55"
                >
                  {prompt.label}
                </button>
              ))}
            </div>
          </section>
        );
      })}
    </div>
  );
}
