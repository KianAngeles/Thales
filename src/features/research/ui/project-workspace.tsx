"use client";

import { useState, type ReactNode } from "react";
import type { ResearchPhase } from "@prisma/client";
import {
  RESEARCH_PHASE_ORDER,
  getPhases,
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
// All six are mounted at once, unlike the document workspace next door, which
// defers each panel until first opened because its PDF viewer has to measure a
// laid-out container. Nothing here is expensive to render — in R0 five of the
// six are a paragraph — and mounting them together keeps the panels plain
// server-rendered markup that is present for search and for a screen reader
// walking the page rather than the tab strip.

/** The phase a bare `/research/[id]` opens on, and so the one `?tab=` omits. */
const DEFAULT_PHASE = RESEARCH_PHASE_ORDER[0];

export function ProjectWorkspace({
  initialPhase,
  panels,
}: {
  /** Resolved on the server from `?tab=`, so the first paint is the real tab. */
  initialPhase: ResearchPhase;
  panels: Record<ResearchPhase, ReactNode>;
}) {
  const [phase, setPhase] = useState<ResearchPhase>(initialPhase);

  function selectPhase(next: ResearchPhase) {
    setPhase(next);

    // replaceState rather than router.replace: the URL only needs to stay
    // shareable and survive a reload, and going through the router would re-run
    // the server render to produce panels this page is already holding. The
    // server still reads `?tab=` — that is what a fresh load or a shared link
    // arrives through, and this keeps the two in step without a round trip.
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
