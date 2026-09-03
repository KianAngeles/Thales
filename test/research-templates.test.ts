import { describe, expect, it } from "vitest";
import { ResearchTemplate } from "@prisma/client";

import {
  RESEARCH_TEMPLATES,
  getTemplateSlots,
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
    });
  }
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
