import { describe, expect, it } from "vitest";
import { ResearchPhase } from "@prisma/client";

import {
  RESEARCH_PHASE_ORDER,
  getNextStep,
  getPhase,
  getPhaseAfter,
} from "@/src/features/research/domain/phases";

describe("research phase order", () => {
  it("runs question through review, in the order a paper is written", () => {
    expect(RESEARCH_PHASE_ORDER).toEqual([
      ResearchPhase.QUESTION,
      ResearchPhase.SOURCES,
      ResearchPhase.SYNTHESIS,
      ResearchPhase.OUTLINE,
      ResearchPhase.DRAFT,
      ResearchPhase.REVIEW,
    ]);
  });

  it("covers every phase the schema defines", () => {
    // Guards the gap that a migration adding a seventh phase would open: the
    // tabs render from this list, so a phase missing here is a phase with no
    // way to reach it.
    expect([...RESEARCH_PHASE_ORDER].sort()).toEqual(
      Object.values(ResearchPhase).sort(),
    );
  });
});

describe("phase descriptors", () => {
  it("gives every phase a label, a next step, and a prerequisite", () => {
    for (const phase of RESEARCH_PHASE_ORDER) {
      const descriptor = getPhase(phase);

      expect(descriptor.label.length).toBeGreaterThan(0);
      expect(descriptor.nextStep.length).toBeGreaterThan(0);
      expect(descriptor.prerequisite.length).toBeGreaterThan(0);
    }
  });

  it("describes the question phase as the place a project starts", () => {
    const descriptor = getPhase(ResearchPhase.QUESTION);

    expect(descriptor.label).toBe("Question");
    expect(descriptor.nextStep).toBe("Turn your topic into a research question");
  });

  it("names the prerequisite a later phase is waiting on", () => {
    // This is the empty-state copy: a tab that cannot do anything yet has to
    // say what would unblock it rather than render a blank panel.
    expect(getPhase(ResearchPhase.SYNTHESIS).prerequisite).toBe(
      "Add sources before synthesising",
    );
  });

  it("uses distinct next-step copy for every phase", () => {
    const steps = RESEARCH_PHASE_ORDER.map((phase) => getPhase(phase).nextStep);

    expect(new Set(steps).size).toBe(RESEARCH_PHASE_ORDER.length);
  });
});

describe("advancing through the phases", () => {
  it("moves to the following phase", () => {
    expect(getPhaseAfter(ResearchPhase.QUESTION)).toBe(ResearchPhase.SOURCES);
    expect(getPhaseAfter(ResearchPhase.OUTLINE)).toBe(ResearchPhase.DRAFT);
  });

  it("has nothing after review", () => {
    expect(getPhaseAfter(ResearchPhase.REVIEW)).toBeNull();
  });
});

describe("next step for a project", () => {
  it("reads the current phase's step while the project is active", () => {
    expect(getNextStep({ phase: ResearchPhase.SOURCES, archivedAt: null })).toBe(
      getPhase(ResearchPhase.SOURCES).nextStep,
    );
  });

  it("says an archived project is archived rather than nagging about work", () => {
    // The dashboard card reads this. Telling someone to keep drafting a paper
    // they deliberately shelved is the wrong prompt.
    expect(
      getNextStep({
        phase: ResearchPhase.DRAFT,
        archivedAt: new Date("2026-01-01T00:00:00.000Z"),
      }),
    ).toBe("Archived");
  });
});
