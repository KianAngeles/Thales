import type { SVGProps } from "react";
import { ResearchPhase } from "@prisma/client";
import { getPhase } from "@/src/features/research/domain/phases";
import { EmptyState } from "@/src/ui/empty-state";

// What five of the six tabs are, for the whole of R0.
//
// The copy is driven by `domain/phases.ts` rather than written here: the
// prerequisite sentence is the same one the roadmap specifies and the same one
// the phase descriptor already holds, so a tab cannot end up naming a
// different blocker than the phase model does.
//
// A tab is never disabled. Every phase is navigable at any time — the empty
// state explains what is missing instead of the tab strip refusing to open,
// because a student who cannot see what synthesis will ask of them cannot
// plan for it.

function QuestionIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" {...props}>
      <circle cx="12" cy="12" r="8.5" stroke="currentColor" strokeWidth="1.5" />
      <path
        d="M9.75 9.5a2.25 2.25 0 1 1 2.9 2.15c-.5.16-.9.6-.9 1.13v.47"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
      <circle cx="11.75" cy="16.25" r="0.9" fill="currentColor" />
    </svg>
  );
}

function SourcesIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" {...props}>
      <path
        d="M5 6.5A1.5 1.5 0 0 1 6.5 5h11A1.5 1.5 0 0 1 19 6.5v11a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 5 17.5v-11Z"
        stroke="currentColor"
        strokeWidth="1.5"
      />
      <path
        d="M9 5v14"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
      <path
        d="M12 9.5h4M12 13h4"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
    </svg>
  );
}

function SynthesisIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" {...props}>
      <circle cx="9.25" cy="12" r="4.75" stroke="currentColor" strokeWidth="1.5" />
      <circle cx="14.75" cy="12" r="4.75" stroke="currentColor" strokeWidth="1.5" />
    </svg>
  );
}

function OutlineIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" {...props}>
      <path
        d="M5 7h3M5 12h3M5 17h3"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
      <path
        d="M11 7h8M11 12h8M11 17h5"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
    </svg>
  );
}

function DraftIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" {...props}>
      <path
        d="M15.5 4.5l4 4L9 19H5v-4L15.5 4.5Z"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
      <path
        d="M13.5 6.5l4 4"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
    </svg>
  );
}

function ReviewIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" {...props}>
      <path
        d="M7 3.5h6.5L18 8v12a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V4.5a1 1 0 0 1 1-1Z"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
      <path
        d="M13.5 3.5V8H18"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
      <path
        d="M9 14.25 10.75 16 15 11.75"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

const phaseIcons: Record<
  ResearchPhase,
  (props: SVGProps<SVGSVGElement>) => React.JSX.Element
> = {
  [ResearchPhase.QUESTION]: QuestionIcon,
  [ResearchPhase.SOURCES]: SourcesIcon,
  [ResearchPhase.SYNTHESIS]: SynthesisIcon,
  [ResearchPhase.OUTLINE]: OutlineIcon,
  [ResearchPhase.DRAFT]: DraftIcon,
  [ResearchPhase.REVIEW]: ReviewIcon,
};

/**
 * Turns "Build your literature matrix" into "…this is where you'll build your
 * literature matrix."
 *
 * Only the first character changes. Every `nextStep` in `phases.ts` opens with
 * an ordinary verb, so nothing here has to know about proper nouns or
 * acronyms — and a phase whose step began with one would still read correctly
 * everywhere else it is shown.
 */
function toClause(nextStep: string) {
  return nextStep.charAt(0).toLowerCase() + nextStep.slice(1);
}

export function PhaseEmptyState({ phase }: { phase: ResearchPhase }) {
  const descriptor = getPhase(phase);
  const Icon = phaseIcons[phase];

  // The first phase has no prerequisite — nothing precedes it, so an empty
  // state naming one would have to invent a blocker. It says what the tab is
  // for and admits the tool is not built yet, which is the honest version of
  // the same sentence.
  if (phase === ResearchPhase.QUESTION) {
    return (
      <EmptyState
        icon={<Icon className="size-6" />}
        title="This is where the paper starts"
        description="The question coach is not built yet. When it lands, this tab is where you'll turn a topic into a question narrow enough to answer — and every other tab in this workspace builds on what you settle on here."
      />
    );
  }

  return (
    <EmptyState
      icon={<Icon className="size-6" />}
      title={descriptor.prerequisite}
      description={`Once that's done, this is where you'll ${toClause(
        descriptor.nextStep,
      )}.`}
    />
  );
}
