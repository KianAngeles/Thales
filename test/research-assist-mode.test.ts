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
//   coach    → Coach only
//   off      → Coach and Structure; full drafting is what "off" turns off
//   assisted → all three, Draft opted into per section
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
  ["coach", true, COACH, OK],
  ["coach", true, STRUCTURE, PREFERENCE],
  ["coach", true, DRAFT, PREFERENCE],
  ["coach", false, COACH, OK],
  ["coach", false, STRUCTURE, PREFERENCE],
  ["coach", false, DRAFT, PREFERENCE],

  ["off", true, COACH, OK],
  ["off", true, STRUCTURE, OK],
  ["off", true, DRAFT, PREFERENCE],
  ["off", false, COACH, OK],
  ["off", false, STRUCTURE, NO_SOURCES],
  ["off", false, DRAFT, PREFERENCE],

  ["assisted", true, COACH, OK],
  ["assisted", true, STRUCTURE, OK],
  ["assisted", true, DRAFT, OK],
  ["assisted", false, COACH, OK],
  ["assisted", false, STRUCTURE, NO_SOURCES],
  ["assisted", false, DRAFT, NO_SOURCES],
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
      offeredModes({ preference: "coach", hasAssignedSources: true }),
    ).toEqual([{ mode: COACH, available: true }]);
  });

  it("leaves Draft out under off, rather than showing it disabled", () => {
    expect(
      offeredModes({ preference: "off", hasAssignedSources: true }),
    ).toEqual([
      { mode: COACH, available: true },
      { mode: STRUCTURE, available: true },
    ]);
  });

  it("shows Structure and Draft disabled, with the reason, when a section has no source", () => {
    expect(
      offeredModes({ preference: "assisted", hasAssignedSources: false }),
    ).toEqual([
      { mode: COACH, available: true },
      { mode: STRUCTURE, available: false, reason: "no-sources" },
      { mode: DRAFT, available: false, reason: "no-sources" },
    ]);
  });
});

describe("a preference it does not recognise", () => {
  // The column defaults to "assisted", so falling back to the default would
  // hand Draft to any value this code cannot read — a hand-edited row, or a
  // value a later release adds that an older deploy still serves. It is read
  // as the strictest preference instead. "constructor" is the key a plain
  // object lookup would resolve on Object's prototype.
  it.each(["institution", "constructor"])("%s is read as coach", (value) => {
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
  // The stored values do not read in order — `off` sits between `coach` and
  // `assisted`, because what it turns off is full drafting, not the AI. The
  // settings copy explains the setting as a ladder where each option includes
  // the one before it, so that is what is checked here: against the matrix,
  // not against the wording.
  it("lists every preference once, strictest first", () => {
    expect(RESEARCH_DRAFT_MODE_OPTIONS.map((option) => option.value)).toEqual([
      "coach",
      "off",
      "assisted",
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
