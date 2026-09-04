"use client";

import type { ResearchPhase } from "@prisma/client";
import { getPhases } from "@/src/features/research/domain/phases";
import { Tabs, type TabItem } from "@/src/ui/tabs";

// The six phase tabs.
//
// Thin on purpose: `src/ui/tabs.tsx` already owns the tablist semantics and
// the arrow-key behaviour, and the phase order and labels already live in
// `domain/phases.ts`. What is left is joining the two, which is why this is a
// separate file from the workspace rather than a block inside it — the
// workspace decides what is selected, this decides what the choices are.

export const PHASE_TAB_ID_PREFIX = "research-phase";

const items: TabItem<ResearchPhase>[] = getPhases().map((descriptor) => ({
  value: descriptor.phase,
  label: descriptor.label,
}));

export function PhaseTabs({
  value,
  onChange,
  className,
}: {
  value: ResearchPhase;
  onChange: (phase: ResearchPhase) => void;
  className?: string;
}) {
  return (
    <Tabs
      label="Research phases"
      idPrefix={PHASE_TAB_ID_PREFIX}
      items={items}
      value={value}
      onChange={onChange}
      className={className}
    />
  );
}
