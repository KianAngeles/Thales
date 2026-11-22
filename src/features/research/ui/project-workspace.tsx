"use client";

import { useSearchParams } from "next/navigation";
import type { ReactNode } from "react";
import type { ResearchPhase } from "@prisma/client";
import {
  RESEARCH_PHASE_ORDER,
  getPhases,
  parsePhaseParam,
  toPhaseParam,
} from "@/src/features/research/domain/phases";
import {
  PHASE_TAB_ID_PREFIX,
  PhaseTabs,
} from "@/src/features/research/ui/phase-tabs";
import { tabPanelId } from "@/src/ui/tabs";

// The tabbed shell. Every panel arrives already rendered from the server, so
// this component only decides which one is visible.
//
// All six panels stay mounted so switching tabs keeps editor state.

/** The phase a bare `/research/[id]` opens on, and so the one `?tab=` omits. */
const DEFAULT_PHASE = RESEARCH_PHASE_ORDER[0];

export function ProjectWorkspace({
  panels,
}: {
  panels: Record<ResearchPhase, ReactNode>;
}) {
  const tabs = useSearchParams().getAll("tab");
  const phase = parsePhaseParam(tabs.length === 1 ? tabs[0] : tabs);

  function selectPhase(next: ResearchPhase) {
    // replaceState rather than router.replace: the URL only needs to stay
    // shareable and survive a reload, and going through the router would re-run
    // the server render to produce panels this page is already holding. The
    // search params also drive links between panels and direct navigation.
    const url = new URL(window.location.href);

    if (next === DEFAULT_PHASE) {
      url.searchParams.delete("tab");
    } else {
      url.searchParams.set("tab", toPhaseParam(next));
    }

    window.history.replaceState(window.history.state, "", url);
  }

  return (
    <div>
      <PhaseTabs value={phase} onChange={selectPhase} />

      <div className="mt-8">
        {getPhases().map((descriptor) => (
          <div
            key={descriptor.phase}
            id={tabPanelId(PHASE_TAB_ID_PREFIX, descriptor.phase)}
            role="tabpanel"
            aria-labelledby={`${PHASE_TAB_ID_PREFIX}-tab-${descriptor.phase}`}
            tabIndex={0}
            hidden={descriptor.phase !== phase}
            className="focus-visible:outline-none"
          >
            {panels[descriptor.phase]}
          </div>
        ))}
      </div>
    </div>
  );
}
