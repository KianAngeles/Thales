import { describe, expect, it } from "vitest";

import {
  PREFERENCE_DEFAULTS,
  normalizeResearchDraftMode,
} from "@/src/features/settings/domain/defaults";

// Two different situations, and they must never resolve to the same answer:
//
// - No preference row. The student never opened settings and never chose.
//   They get D4's default, the most permissive rung — Draft still opted into
//   per section, never a whole paper. settings/server/read.ts returns
//   PREFERENCE_DEFAULTS for a missing row without calling a normalizer.
// - A row holding a value this code does not recognise. Something is wrong —
//   a hand edit, a pre-rename spelling, a value from a later release — so it
//   falls to the safest rung.
//
// Every other normalizer in defaults.ts falls back to PREFERENCE_DEFAULTS.
// Copying that pattern here would collapse the second case into the first
// and hand Draft to a value nobody chose.

describe("a student with no preference row", () => {
  it("gets up_to_draft", () => {
    expect(PREFERENCE_DEFAULTS.researchDraftMode).toBe("up_to_draft");
  });
});

describe("normalizeResearchDraftMode, for a row that exists", () => {
  it.each(["coach_only", "up_to_structure", "up_to_draft"])(
    "keeps %s",
    (value) => {
      expect(normalizeResearchDraftMode(value)).toBe(value);
    },
  );

  it.each(["assisted", "off", "coach"])(
    "reads the pre-rename spelling %s as coach_only",
    (value) => {
      expect(normalizeResearchDraftMode(value)).toBe("coach_only");
    },
  );

  it.each([["Up_To_Draft"], [""], [null], [7]])(
    "reads %s as coach_only",
    (value) => {
      expect(normalizeResearchDraftMode(value)).toBe("coach_only");
    },
  );

  it("reads undefined as coach_only, not as a missing row", () => {
    // A row's column is NOT NULL, so undefined here means a caller that
    // forgot to select the field, or passed `pref?.researchDraftMode` for a
    // missing row. The first must not grant Draft; the second must branch on
    // the missing row before it gets here, as readPreferences does.
    expect(normalizeResearchDraftMode(undefined)).toBe("coach_only");
  });
});
