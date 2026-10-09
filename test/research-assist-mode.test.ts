import { describe, expect, it } from "vitest";
import { DraftAssistMode } from "@prisma/client";

import {
  modeAvailability,
  offeredModes,
} from "@/src/features/research/domain/assist-mode";
import {
  RESEARCH_DRAFT_MODE_OPTIONS,
  type ResearchDraftMode,
} from "@/src/features/settings/domain/defaults";

// The permission matrix behind D4, written out by hand rather than derived:
// every preference × whether the section has an assigned source × every mode.
//
//   coach_only      → Coach
//   up_to_structure → Coach and Structure
//   up_to_draft     → all three, Draft opted into per section
//
// and in every case a section with no assigned source loses Structure and
// Draft (roadmap.md §8, error states). Where both rules exclude a mode, the
// preference is the reason: a mode the preference excludes is not offered at
// all, so whether the section has sources is beside the point.

const { COACH, STRUCTURE, DRAFT } = DraftAssistMode;

const OK = { available: true } as const;
const PREFERENCE = { available: false, reason: "preference" } as const;
const NO_SOURCES = { available: false, reason: "no-sources" } as const;

const MATRIX = [
  ["coach_only", true, COACH, OK],
  ["coach_only", true, STRUCTURE, PREFERENCE],
  ["coach_only", true, DRAFT, PREFERENCE],
  ["coach_only", false, COACH, OK],
  ["coach_only", false, STRUCTURE, PREFERENCE],
  ["coach_only", false, DRAFT, PREFERENCE],

  ["up_to_structure", true, COACH, OK],
  ["up_to_structure", true, STRUCTURE, OK],
  ["up_to_structure", true, DRAFT, PREFERENCE],
  ["up_to_structure", false, COACH, OK],
  ["up_to_structure", false, STRUCTURE, NO_SOURCES],
  ["up_to_structure", false, DRAFT, PREFERENCE],

  ["up_to_draft", true, COACH, OK],
  ["up_to_draft", true, STRUCTURE, OK],
  ["up_to_draft", true, DRAFT, OK],
  ["up_to_draft", false, COACH, OK],
  ["up_to_draft", false, STRUCTURE, NO_SOURCES],
  ["up_to_draft", false, DRAFT, NO_SOURCES],
] as const;

describe("the permission matrix", () => {
  it.each(MATRIX)(
    "%s, sources assigned: %s → %s",
    (preference, hasAssignedSources, mode, expected) => {
      expect(
        modeAvailability(mode, { preference, hasAssignedSources }),
      ).toEqual(expected);
    },
  );
});

describe("what the picker offers", () => {
  it("offers Coach alone under coach", () => {
    expect(
      offeredModes({ preference: "coach_only", hasAssignedSources: true }),
    ).toEqual([{ mode: COACH, available: true }]);
  });

  it("leaves Draft out under off, rather than showing it disabled", () => {
    expect(
      offeredModes({ preference: "up_to_structure", hasAssignedSources: true }),
    ).toEqual([
      { mode: COACH, available: true },
      { mode: STRUCTURE, available: true },
    ]);
  });

  it("shows Structure and Draft disabled, with the reason, when a section has no source", () => {
    expect(
      offeredModes({ preference: "up_to_draft", hasAssignedSources: false }),
    ).toEqual([
      { mode: COACH, available: true },
      { mode: STRUCTURE, available: false, reason: "no-sources" },
      { mode: DRAFT, available: false, reason: "no-sources" },
    ]);
  });
});

describe("a preference it does not recognise", () => {
  // The column defaults to "up_to_draft", so falling back to the default would
  // hand Draft to any value this code cannot read — a hand-edited row, or a
  // value a later release adds that an older deploy still serves. It is read
  // as the strictest preference instead. "constructor" is the key a plain
  // object lookup would resolve on Object's prototype; "assisted" is the
  // pre-rename spelling of up_to_draft, which a row the rename missed would
  // still hold — something is wrong, so it falls to the safest mode.
  it.each(["institution", "constructor", "assisted"])("%s is read as coach_only", (value) => {
    const preference = value as ResearchDraftMode;

    expect(offeredModes({ preference, hasAssignedSources: true })).toEqual([
      { mode: COACH, available: true },
    ]);
    expect(
      modeAvailability(DRAFT, { preference, hasAssignedSources: true }),
    ).toEqual(PREFERENCE);
  });
});

describe("the settings options", () => {
  // The settings copy explains the setting as a ladder where each option
  // includes the one before it, and each stored value is its label spelled
  // as an identifier. The ladder is what is checked here, against the
  // matrix rather than the wording.
  it("lists every preference once, strictest first", () => {
    expect(RESEARCH_DRAFT_MODE_OPTIONS.map((option) => option.value)).toEqual([
      "coach_only",
      "up_to_structure",
      "up_to_draft",
    ]);
  });

  it("lets each option do everything the one before it does, and more", () => {
    const offered = RESEARCH_DRAFT_MODE_OPTIONS.map(({ value }) =>
      offeredModes({ preference: value, hasAssignedSources: true }).map(
        ({ mode }) => mode,
      ),
    );

    for (let i = 1; i < offered.length; i += 1) {
      expect(offered[i]).toEqual(expect.arrayContaining(offered[i - 1]));
      expect(offered[i].length).toBeGreaterThan(offered[i - 1].length);
    }
  });
});
