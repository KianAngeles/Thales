import { beforeEach, describe, expect, it, vi } from "vitest";
import { ProgressEventType, ResearchSourceState } from "@prisma/client";

// R2-19: RESEARCH_SOURCE_READ, and the streak narrowing D6 approved.
//
// D6 says research activity counts under `streakCountsAs = "any"` and never
// under `"review"`, because silently changing what "review" means would
// rewrite streaks students already earned. `STREAK_EVENT_TYPES` is a
// `Record<StreakCountsAs, ProgressEventType[]>` — the lists are hand-written,
// so nothing in the type system fails a build when a member is added. These
// tests are what make its comment ("a sixth event type added later has to be
// classified on purpose") true rather than aspirational.

const mocks = vi.hoisted(() => ({
  requireUser: vi.fn(),
  revalidatePath: vi.fn(),
  readOwnedSource: vi.fn(),
  setTriage: vi.fn(),
  recordProgressEvent: vi.fn(),
  prisma: {},
}));

vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidatePath }));
vi.mock("@/src/lib/db/client", () => ({ prisma: mocks.prisma }));
vi.mock("@/src/server/auth/session", () => ({
  requireOnboardedAppUser: mocks.requireUser,
}));
vi.mock("@/src/server/progress", () => ({
  recordProgressEvent: mocks.recordProgressEvent,
}));
vi.mock("@/src/features/research/server/projects", () => ({
  readOwnedProject: vi.fn(async () => ({ id: "p1" })),
}));
vi.mock("@/src/features/research/server/sources", () => ({
  readOwnedSource: mocks.readOwnedSource,
  setTriage: mocks.setTriage,
  createManualSource: vi.fn(),
  addUploadedSource: vi.fn(),
  applyExtractedMetadata: vi.fn(),
  confirmMetadata: vi.fn(),
  deleteSource: vi.fn(),
  reorderSources: vi.fn(),
}));
vi.mock("@/src/features/research/server/metadata-extraction", () => ({
  extractSourceMetadata: vi.fn(),
}));
vi.mock("@/src/features/settings/server/read", () => ({
  readPreferences: vi.fn(async () => ({ preferredProvider: "GROQ" })),
}));
vi.mock("@/src/features/usage/domain/estimates", () => ({
  estimateGeneration: vi.fn(() => ({ credits: 1 })),
}));

import { STREAK_EVENT_TYPES } from "@/src/features/dashboard/server/streak";
import { setSourceTriageAction } from "@/src/features/research/actions/sources";

function form(state: ResearchSourceState, overrides: Record<string, string> = {}) {
  const data = new FormData();
  data.set("sourceId", "s1");
  data.set("state", state);
  for (const [key, value] of Object.entries(overrides)) {
    data.set(key, value);
  }
  return data;
}

beforeEach(() => {
  mocks.requireUser.mockReset();
  mocks.revalidatePath.mockReset();
  mocks.readOwnedSource.mockReset();
  mocks.setTriage.mockReset();
  mocks.recordProgressEvent.mockReset();

  mocks.requireUser.mockResolvedValue({ id: "user-1", timeZone: "Asia/Manila" });
  mocks.readOwnedSource.mockResolvedValue({
    id: "s1",
    projectId: "p1",
    state: ResearchSourceState.TO_READ,
  });
  mocks.setTriage.mockResolvedValue(true);
});

describe("the streak narrowing D6 approved", () => {
  it("counts a source read under any, and not under review", () => {
    expect(STREAK_EVENT_TYPES.any).toContain(
      ProgressEventType.RESEARCH_SOURCE_READ,
    );
    expect(STREAK_EVENT_TYPES.review).not.toContain(
      ProgressEventType.RESEARCH_SOURCE_READ,
    );
  });

  it("classifies every event type that exists", () => {
    // The list is hand-written, so nothing fails a build when an event is
    // added — this is what stops a new one silently missing from the grid.
    for (const type of Object.values(ProgressEventType)) {
      expect(STREAK_EVENT_TYPES.any).toContain(type);
    }
  });

  it("leaves review as the two events that are a study session", () => {
    // Adding to this list would rewrite streaks students already earned,
    // which is the whole reason D6 drew the line where it did.
    expect([...STREAK_EVENT_TYPES.review].sort()).toEqual(
      [
        ProgressEventType.FLASHCARDS_REVIEWED,
        ProgressEventType.QUIZ_COMPLETED,
      ].sort(),
    );
  });
});

describe("recording the transition", () => {
  it("records an event when a source moves to READ", async () => {
    await setSourceTriageAction({}, form(ResearchSourceState.READ));

    expect(mocks.recordProgressEvent).toHaveBeenCalledTimes(1);
    expect(mocks.recordProgressEvent.mock.calls[0][1]).toEqual(
      expect.objectContaining({
        type: ProgressEventType.RESEARCH_SOURCE_READ,
        userId: "user-1",
      }),
    );
  });

  it("records nothing when it was already READ", async () => {
    // The transition is the event, not the state. Re-saving triage on a
    // source read last week is not today's study activity, and would light a
    // square for a day nothing happened.
    mocks.readOwnedSource.mockResolvedValue({
      id: "s1",
      projectId: "p1",
      state: ResearchSourceState.READ,
    });

    await setSourceTriageAction({}, form(ResearchSourceState.READ));

    expect(mocks.recordProgressEvent).not.toHaveBeenCalled();
  });

  it("records nothing for any other destination", async () => {
    for (const state of [
      ResearchSourceState.TO_READ,
      ResearchSourceState.READING,
    ]) {
      mocks.recordProgressEvent.mockReset();

      await setSourceTriageAction({}, form(state));

      expect(mocks.recordProgressEvent).not.toHaveBeenCalled();
    }
  });

  it("records nothing when the source is excluded", async () => {
    await setSourceTriageAction(
      {},
      form(ResearchSourceState.EXCLUDED, {
        exclusionReason: "Population is primary school.",
      }),
    );

    expect(mocks.recordProgressEvent).not.toHaveBeenCalled();
  });

  it("records nothing when the write did not land", async () => {
    // A foreign source id updates no row. Lighting a streak square for it
    // would be recording activity that did not happen.
    mocks.setTriage.mockResolvedValue(false);

    await setSourceTriageAction({}, form(ResearchSourceState.READ));

    expect(mocks.recordProgressEvent).not.toHaveBeenCalled();
  });

  it("does not fail the triage save when the event cannot be written", async () => {
    // The student marked a source read; that is the thing they asked for. A
    // progress row is bookkeeping and must not take it down.
    mocks.recordProgressEvent.mockRejectedValue(new Error("write failed"));

    const state = await setSourceTriageAction({}, form(ResearchSourceState.READ));

    expect(state.saved).toBe(true);
  });
});
