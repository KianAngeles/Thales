import { describe, expect, it } from "vitest";
import {
  ResearchLevel,
  ResearchPaperType,
  ResearchTemplate,
} from "@prisma/client";

import {
  METHODOLOGY_SLOT,
  RESEARCH_TEMPLATES,
  defaultWordTarget,
  getTemplateSlots,
  isMethodologySlot,
  sectionWordTarget,
} from "@/src/features/research/domain/templates";

describe("template coverage", () => {
  it("defines slots for every template the schema offers", () => {
    expect(Object.keys(RESEARCH_TEMPLATES).sort()).toEqual(
      Object.values(ResearchTemplate).sort(),
    );
  });
});

describe("slot integrity", () => {
  for (const template of Object.values(ResearchTemplate)) {
    describe(template, () => {
      it("has at least one slot", () => {
        expect(getTemplateSlots(template).length).toBeGreaterThan(0);
      });

      it("orders slots consecutively from zero", () => {
        // R4 creates these rows with createMany behind @@unique([projectId,
        // order]); a duplicate or a gap here becomes a failed insert or a
        // hole in the outline.
        const orders = getTemplateSlots(template).map((slot) => slot.order);

        expect(orders).toEqual(orders.map((_, index) => index));
      });

      it("keeps slot keys unique", () => {
        const keys = getTemplateSlots(template).map((slot) => slot.slot);

        expect(new Set(keys).size).toBe(keys.length);
      });

      it("gives every slot a key and a title", () => {
        for (const slot of getTemplateSlots(template)) {
          expect(slot.slot).toMatch(/^[a-z][a-z0-9-]*$/);
          expect(slot.title.length).toBeGreaterThan(0);
        }
      });

      it("gives every slot a purpose and something to avoid", () => {
        // These are what a brief is generated *against*. A slot with an empty
        // purpose would produce a brief the model invented wholesale, which is
        // the ADVICE-level drift §3 warns about.
        for (const slot of getTemplateSlots(template)) {
          expect(slot.purpose.length).toBeGreaterThan(20);
          expect(slot.avoid.length).toBeGreaterThan(20);
        }
      });

      it("splits the word target into shares that sum to one", () => {
        // The per-section targets are shown as adding up to the project total.
        // If the shares do not sum to 1, they visibly do not.
        const total = getTemplateSlots(template).reduce(
          (sum, slot) => sum + slot.wordShare,
          0,
        );

        expect(total).toBeCloseTo(1, 5);
      });

      it("gives every slot a positive share", () => {
        for (const slot of getTemplateSlots(template)) {
          expect(slot.wordShare).toBeGreaterThan(0);
        }
      });

      it("has exactly one methodology slot", () => {
        const methodology = getTemplateSlots(template).filter((slot) =>
          isMethodologySlot(slot.slot),
        );

        expect(methodology).toHaveLength(1);
      });
    });
  }
});

describe("the methodology slot key", () => {
  it("is the constant the guidance lookup uses", () => {
    expect(isMethodologySlot(METHODOLOGY_SLOT)).toBe(true);
  });

  it("does not match a section a student renamed", () => {
    // A student may add a section the template never named. Guidance attaches
    // to the slot key, not to a title that happens to contain "method".
    expect(isMethodologySlot("my-methods-notes")).toBe(false);
    expect(isMethodologySlot("")).toBe(false);
  });
});

describe("word targets", () => {
  it("scales with academic level", () => {
    const senior = defaultWordTarget(
      ResearchLevel.SENIOR_HIGH,
      ResearchPaperType.THESIS,
    );
    const undergrad = defaultWordTarget(
      ResearchLevel.UNDERGRADUATE,
      ResearchPaperType.THESIS,
    );
    const graduate = defaultWordTarget(
      ResearchLevel.GRADUATE,
      ResearchPaperType.THESIS,
    );

    expect(senior).toBeLessThan(undergrad);
    expect(undergrad).toBeLessThan(graduate);
  });

  it("makes a proposal shorter than the thesis it proposes", () => {
    // A proposal is chapters 1-3. Handing it a full thesis target would ask a
    // student to write twice what the document contains.
    expect(
      defaultWordTarget(
        ResearchLevel.UNDERGRADUATE,
        ResearchPaperType.RESEARCH_PROPOSAL,
      ),
    ).toBeLessThan(
      defaultWordTarget(ResearchLevel.UNDERGRADUATE, ResearchPaperType.THESIS),
    );
  });

  it("returns round numbers, not calculations", () => {
    for (const level of Object.values(ResearchLevel)) {
      for (const paperType of Object.values(ResearchPaperType)) {
        expect(defaultWordTarget(level, paperType) % 100).toBe(0);
      }
    }
  });

  it("splits a total across a template without losing much of it", () => {
    const total = defaultWordTarget(
      ResearchLevel.UNDERGRADUATE,
      ResearchPaperType.THESIS,
    );
    const sum = getTemplateSlots(ResearchTemplate.FIVE_CHAPTER)
      .map((slot) => sectionWordTarget(slot.wordShare, total) ?? 0)
      .reduce((a, b) => a + b, 0);

    // Rounding to fifty per section is the only permitted drift.
    expect(Math.abs(sum - total)).toBeLessThanOrEqual(5 * 25);
  });

  it("carries no target at all when there is no total", () => {
    // Null rather than 0: a section showing "0 words" reads as an instruction
    // to write nothing.
    expect(sectionWordTarget(0.25, 0)).toBeNull();
    expect(sectionWordTarget(0.25, -1)).toBeNull();
  });

  it("never returns a target below a floor a student could write to", () => {
    expect(sectionWordTarget(0.001, 100)).toBe(50);
  });
});

describe("the shapes themselves", () => {
  it("gives IMRaD its four canonical sections in order", () => {
    expect(getTemplateSlots(ResearchTemplate.IMRAD).map((s) => s.slot)).toEqual([
      "introduction",
      "methodology",
      "results",
      "discussion",
    ]);
  });

  it("names the methodology slot identically across every template", () => {
    // slot is the data contract: R4 writes it with createMany and R5's briefs
    // read it. A per-tradition key for one concept means a methodology lookup
    // silently misses whichever template spelled it differently. The display
    // title carries the tradition; the key never does.
    const methodologyKeys = Object.values(ResearchTemplate)
      .flatMap((template) => getTemplateSlots(template))
      .filter((slot) => slot.title.toLowerCase().includes("method"))
      .map((slot) => slot.slot);

    expect(methodologyKeys.length).toBeGreaterThan(1);
    expect(new Set(methodologyKeys)).toEqual(new Set(["methodology"]));
  });

  it("gives the five-chapter format five chapters", () => {
    expect(getTemplateSlots(ResearchTemplate.FIVE_CHAPTER)).toHaveLength(5);
  });

  it("stops a proposal at chapter three", () => {
    // A proposal is written before the study runs, so it has no results and
    // no conclusions to draw.
    const slots = getTemplateSlots(ResearchTemplate.PROPOSAL).map((s) => s.slot);

    expect(slots).toContain("methodology");
    expect(slots).not.toContain("results");
    expect(slots).not.toContain("conclusion");
  });

  it("hands back a copy, so a caller cannot mutate the shared template", () => {
    const slots = getTemplateSlots(ResearchTemplate.IMRAD);
    slots.pop();

    expect(getTemplateSlots(ResearchTemplate.IMRAD)).toHaveLength(4);
  });
});
