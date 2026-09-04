import { describe, expect, it } from "vitest";
import { ResearchPhase } from "@prisma/client";

import {
  RESEARCH_PHASE_ORDER,
  getNextStep,
  getPhase,
  getPhaseAfter,
  parsePhaseParam,
  toPhaseParam,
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

describe("the tab search param", () => {
  it("round-trips every phase", () => {
    // The workspace reads `?tab=` on the server to pick the active panel, so
    // a phase that cannot survive the trip is a tab a shared link cannot open.
    for (const phase of RESEARCH_PHASE_ORDER) {
      expect(parsePhaseParam(toPhaseParam(phase))).toBe(phase);
    }
  });

  it("writes the param in lower case", () => {
    expect(toPhaseParam(ResearchPhase.SOURCES)).toBe("sources");
    expect(toPhaseParam(ResearchPhase.QUESTION)).toBe("question");
  });

  it("opens on the question tab when no param is given", () => {
    expect(parsePhaseParam(undefined)).toBe(ResearchPhase.QUESTION);
    expect(parsePhaseParam(null)).toBe(ResearchPhase.QUESTION);
    expect(parsePhaseParam("")).toBe(ResearchPhase.QUESTION);
  });

  it("falls back rather than throwing on a hand-edited param", () => {
    // The value comes off the URL, so it is attacker-controlled in the sense
    // that matters here: it must never reach a record lookup as a key.
    expect(parsePhaseParam("nonsense")).toBe(ResearchPhase.QUESTION);
    expect(parsePhaseParam("__proto__")).toBe(ResearchPhase.QUESTION);
    expect(parsePhaseParam("constructor")).toBe(ResearchPhase.QUESTION);
  });

  it("accepts the param in any case", () => {
    expect(parsePhaseParam("SOURCES")).toBe(ResearchPhase.SOURCES);
    expect(parsePhaseParam("Outline")).toBe(ResearchPhase.OUTLINE);
  });

  it("survives a repeated param, which Next hands back as an array", () => {
    // `?tab=sources&tab=draft` arrives as string[], not string. Calling a
    // string method on it would throw during the server render and answer a
    // hand-edited URL with a 500 rather than a tab.
    expect(parsePhaseParam(["sources", "draft"] as unknown as string)).toBe(
      ResearchPhase.QUESTION,
    );
    expect(parsePhaseParam([] as unknown as string)).toBe(
      ResearchPhase.QUESTION,
    );
  });
});
