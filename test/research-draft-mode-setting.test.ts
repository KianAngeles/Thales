import { beforeEach, describe, expect, it, vi } from "vitest";

// R5-3: researchDraftMode from the settings row to the row in the database and
// back. The real read path and the real action; Prisma and the session are the
// only doubles.
//
// The read mock honours `select` — it returns only the columns asked for — so a
// read that forgot to select researchDraftMode gets undefined back, exactly as
// it would from Prisma, rather than a value the mock handed it anyway.

const mocks = vi.hoisted(() => ({
  findUnique: vi.fn(),
  upsert: vi.fn(),
  revalidatePath: vi.fn(),
  requireOnboardedAppUser: vi.fn(),
}));

vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidatePath }));
vi.mock("@/src/lib/db/client", () => ({
  prisma: {
    userPreference: { findUnique: mocks.findUnique, upsert: mocks.upsert },
  },
}));
vi.mock("@/src/server/auth/session", () => ({
  requireOnboardedAppUser: mocks.requireOnboardedAppUser,
  getOptionalOnboardedAppUser: vi.fn(),
}));
vi.mock("@/src/features/settings/server/appearance-cookie", () => ({
  writeAppearanceCookie: vi.fn(),
}));

import { updatePreferenceAction } from "@/src/features/settings/actions/preferences";
import { readPreferences } from "@/src/features/settings/server/read";

/** A complete stored row, as `loadPreferences` selects it. */
const STORED_ROW = {
  language: "en",
  startPage: "dashboard",
  weekStartsOn: "mon",
  timeZoneAuto: true,
  theme: "system",
  density: "comfortable",
  reduceMotion: false,
  dailyReviewReminder: true,
  reminderHour: 19,
  streakAtRisk: true,
  weeklySummary: false,
  productUpdates: false,
  dailyReviewTarget: 20,
  newCardsPerDay: 10,
  defaultQuizMode: "standard",
  defaultQuizLength: "all",
  shuffleQuestions: true,
  revealAnswers: false,
  weeklyGoalDays: 5,
  streakCountsAs: "any",
  preferredProvider: "GEMINI",
  floatingAskWidget: true,
  askAboutSelection: true,
  grounding: "balanced",
  researchCitationStyle: "APA7",
  researchDraftMode: "up_to_draft",
};

/** A stored row holding `researchDraftMode`, returned the way Prisma would. */
function storeRow(researchDraftMode: string) {
  const row: Record<string, unknown> = { ...STORED_ROW, researchDraftMode };

  mocks.findUnique.mockImplementation(
    async ({ select }: { select: Record<string, boolean> }) =>
      Object.fromEntries(
        Object.keys(select)
          .filter((key) => select[key])
          .map((key) => [key, row[key]]),
      ),
  );
}

describe("reading the preference", () => {
  // A different user each time: readPreferences is wrapped in React's cache.
  it("gives a student with no preference row up_to_draft", async () => {
    mocks.findUnique.mockResolvedValue(null);

    const preferences = await readPreferences("user-no-row");

    expect(preferences.researchDraftMode).toBe("up_to_draft");
  });

  it("keeps the value a row holds", async () => {
    storeRow("up_to_structure");

    const preferences = await readPreferences("user-structure");

    expect(preferences.researchDraftMode).toBe("up_to_structure");
  });

  it("reads a row holding the pre-rename spelling as coach_only", async () => {
    storeRow("assisted");

    const preferences = await readPreferences("user-old-spelling");

    expect(preferences.researchDraftMode).toBe("coach_only");
  });
});

describe("saving the preference", () => {
  beforeEach(() => {
    mocks.requireOnboardedAppUser.mockResolvedValue({ id: "u1" });
    mocks.upsert.mockResolvedValue({});
  });

  it.each(["coach_only", "up_to_structure", "up_to_draft"])(
    "stores %s as chosen",
    async (value) => {
      const result = await updatePreferenceAction("researchDraftMode", value);

      expect(result).toEqual({});
      expect(mocks.upsert).toHaveBeenCalledWith({
        where: { userId: "u1" },
        create: { userId: "u1", researchDraftMode: value },
        update: { researchDraftMode: value },
      });
    },
  );

  it("stores a value it does not recognise as coach_only, not the default", async () => {
    await updatePreferenceAction("researchDraftMode", "assisted");

    expect(mocks.upsert).toHaveBeenCalledWith(
      expect.objectContaining({ update: { researchDraftMode: "coach_only" } }),
    );
  });

  it("refreshes the research pages, which offer modes from it", async () => {
    await updatePreferenceAction("researchDraftMode", "up_to_structure");

    expect(mocks.revalidatePath).toHaveBeenCalledWith("/research", "layout");
  });
});
