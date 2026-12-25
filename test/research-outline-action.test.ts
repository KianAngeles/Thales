import { beforeEach, describe, expect, it, vi } from "vitest";
import { ResearchTemplate, UsageFeature } from "@prisma/client";

// The outline actions: the two refusals, metering, and which button spends what.
//
// The refusal tests are the ones that matter, per testing.md §5: proof the AI
// call is **not made**, not merely that a message came back. A refusal that still
// spends a request is a bug the error message hides.
//
// The other property asserted here is the cost split. Creating the skeleton is
// free and writing the briefs is metered, and that separation is the reason a
// student can lay out their paper before deciding to pay — so a regression that
// quietly metered the skeleton, or stopped metering the briefs, has to fail.

const mocks = vi.hoisted(() => ({
  requireUser: vi.fn(),
  revalidatePath: vi.fn(),
  readOwnedProject: vi.fn(),
  assembleSourcePack: vi.fn(),
  assembleSectionPack: vi.fn(),
  listArtifacts: vi.fn(),
  getArtifact: vi.fn(async () => null),
  createSkeleton: vi.fn(),
  runOutlineBriefs: vi.fn(),
  runSingleBrief: vi.fn(),
  outlineRequestSize: vi.fn(),
  listSections: vi.fn(),
  saveBriefs: vi.fn(),
  createChapter: vi.fn(),
  renameSection: vi.fn(),
  deleteSection: vi.fn(),
  reorderSections: vi.fn(),
  setSourceAssignment: vi.fn(),
  setNoteAssignment: vi.fn(),
  setWordTarget: vi.fn(),
  updateBrief: vi.fn(),
  runMetered: vi.fn(),
  estimatePromptGeneration: vi.fn(),
  readPreferences: vi.fn(),
  isAnyChatProviderConfigured: vi.fn(),
  count: vi.fn(),
}));

vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidatePath }));
vi.mock("@/src/lib/db/client", () => ({
  prisma: { researchSource: { count: mocks.count } },
}));
vi.mock("@/src/server/auth/session", () => ({
  requireOnboardedAppUser: mocks.requireUser,
}));
vi.mock("@/src/features/research/server/projects", () => ({
  readOwnedProject: mocks.readOwnedProject,
}));
vi.mock("@/src/features/research/server/source-pack", () => ({
  assembleSourcePack: mocks.assembleSourcePack,
  assembleSectionPack: mocks.assembleSectionPack,
}));
vi.mock("@/src/features/research/server/artifacts", () => ({
  listArtifacts: mocks.listArtifacts,
  getArtifact: mocks.getArtifact,
}));
vi.mock("@/src/features/research/server/outline", () => ({
  createSkeleton: mocks.createSkeleton,
  runOutlineBriefs: mocks.runOutlineBriefs,
  runSingleBrief: mocks.runSingleBrief,
  outlineRequestSize: mocks.outlineRequestSize,
}));
vi.mock("@/src/features/research/server/sections", () => ({
  listSections: mocks.listSections,
  saveBriefs: mocks.saveBriefs,
  createChapter: mocks.createChapter,
  renameSection: mocks.renameSection,
  deleteSection: mocks.deleteSection,
  reorderSections: mocks.reorderSections,
  setSourceAssignment: mocks.setSourceAssignment,
  setNoteAssignment: mocks.setNoteAssignment,
  setWordTarget: mocks.setWordTarget,
  updateBrief: mocks.updateBrief,
}));
vi.mock("@/src/features/study-partner/server/chain", () => ({
  isAnyChatProviderConfigured: mocks.isAnyChatProviderConfigured,
}));
vi.mock("@/src/features/settings/server/read", () => ({
  readPreferences: mocks.readPreferences,
}));
vi.mock("@/src/features/usage/domain/estimates", () => ({
  estimatePromptGeneration: mocks.estimatePromptGeneration,
}));
vi.mock("@/src/features/usage/server/meter", async () => {
  const actual = await vi.importActual<
    typeof import("@/src/features/usage/server/meter")
  >("@/src/features/usage/server/meter");

  return { ...actual, runMetered: mocks.runMetered };
});

import { UsageLimitError } from "@/src/features/usage/server/meter";
import { BareCitationError } from "@/src/features/research/server/citation-validation";
import {
  addSectionAction,
  assignNoteAction,
  assignSourceAction,
  createOutlineAction,
  deleteSectionAction,
  editBriefAction,
  generateBriefsAction,
  regenerateBriefAction,
  renameSectionAction,
  reorderSectionsAction,
} from "@/src/features/research/actions/outline";

const project = {
  id: "p1",
  researchQuestion: "How does A relate to B?",
  field: "Education",
  level: "UNDERGRADUATE",
  paperType: "THESIS",
  template: ResearchTemplate.IMRAD,
};

const section = {
  id: "sec1",
  slot: "introduction",
  title: "Introduction",
  order: 0,
  brief: null,
  wordTarget: 2400,
  generationCount: 0,
  briefEditedAt: null,
  projectId: "p1",
  // A chapter row: briefs, the section cap and word-target averaging all
  // count chapters (piece 2a).
  parentId: null,
  format: null,
  sourceIds: [],
  createdAt: new Date(),
  updatedAt: new Date(),
};

function form(entries: Record<string, string>) {
  const data = new FormData();
  data.set("quotedCredits", "200");

  for (const [key, value] of Object.entries(entries)) {
    data.set(key, value);
  }

  return data;
}

function briefRun() {
  return {
    briefs: new Map([
      [
        "sec1",
        {
          purpose: "p",
          avoid: "a",
          argument: "arg",
          literaturePoints: [],
          methodology: null,
          generic: false,
          packSourceIds: ["s1"],
        },
      ],
    ]),
    provider: "GROQ",
    model: "groq-test",
    degradedGrounding: false,
    generic: false,
  };
}

beforeEach(() => {
  for (const mock of Object.values(mocks)) {
    mock.mockReset();
  }

  mocks.requireUser.mockResolvedValue({
    id: "u1",
    timeZone: "Asia/Manila",
  });
  mocks.readOwnedProject.mockResolvedValue(project);
  mocks.isAnyChatProviderConfigured.mockReturnValue(true);
  mocks.listSections.mockResolvedValue([section]);
  mocks.assembleSourcePack.mockResolvedValue({
    packed: [{ index: 1, id: "s1", title: "Paper", text: "text" }],
    excluded: [],
    pack: { byIndex: new Map([[1, "s1"]]), allowed: new Set(["s1"]) },
    rows: [],
    sourceIds: ["s1"],
  });
  mocks.assembleSectionPack.mockResolvedValue({
    packed: [{ index: 1, id: "s1", title: "Paper", text: "text" }],
    excluded: [],
    pack: { byIndex: new Map([[1, "s1"]]), allowed: new Set(["s1"]) },
    rows: [],
    sourceIds: ["s1"],
    assignedCount: 1,
  });
  mocks.listArtifacts.mockResolvedValue([]);
  mocks.count.mockResolvedValue(0);
  mocks.createSkeleton.mockResolvedValue({ created: 4, alreadyPresent: false });
  mocks.runOutlineBriefs.mockResolvedValue(briefRun());
  mocks.runSingleBrief.mockResolvedValue(briefRun());
  mocks.saveBriefs.mockResolvedValue(1);
  mocks.readPreferences.mockResolvedValue({ preferredProvider: null });
  mocks.estimatePromptGeneration.mockReturnValue({ credits: 200 });
  mocks.outlineRequestSize.mockReturnValue({
    promptChars: 31_000,
    maxOutputTokens: 8_192,
  });
  mocks.runMetered.mockImplementation(async (_config: unknown, run: () => unknown) => ({
    value: await run(),
  }));
  // A hand-added section is a chapter plus its opening part (piece 2a); the
  // action hands back the opening, which is where the student writes.
  mocks.createChapter.mockResolvedValue({ chapter: { ...section, id: "chap1" }, opening: section });
  mocks.renameSection.mockResolvedValue(true);
  mocks.deleteSection.mockResolvedValue(true);
  mocks.reorderSections.mockResolvedValue(true);
  mocks.setSourceAssignment.mockResolvedValue({ ok: true });
  mocks.setNoteAssignment.mockResolvedValue({ ok: true });
  mocks.setWordTarget.mockResolvedValue(true);
  mocks.updateBrief.mockResolvedValue(true);
});

describe("creating the outline is free", () => {
  it("never touches the meter", async () => {
    // The whole point of splitting the two buttons: a student sees the shape of
    // their paper without spending anything.
    const state = await createOutlineAction({}, form({ projectId: "p1" }));

    expect(state.saved).toBe(true);
    expect(mocks.runMetered).not.toHaveBeenCalled();
    expect(mocks.runOutlineBriefs).not.toHaveBeenCalled();
  });

  it("passes the project's own template through", async () => {
    await createOutlineAction({}, form({ projectId: "p1" }));

    expect(mocks.createSkeleton).toHaveBeenCalledWith(
      "u1",
      expect.objectContaining({ projectId: "p1", template: ResearchTemplate.IMRAD }),
    );
  });

  it("gives the literature chapter the Synthesis themes when there is a theme map (piece 2b)", async () => {
    mocks.getArtifact.mockResolvedValueOnce({ content: { themes: [{ name: "Sleep", claims: [] }, { name: "Mediation", claims: [] }] } } as never);
    await createOutlineAction({}, form({ projectId: "p1" }));

    expect(mocks.getArtifact).toHaveBeenCalledWith("u1", "p1", "THEME_MAP");
    expect(mocks.createSkeleton).toHaveBeenCalledWith("u1", expect.objectContaining({ themeNames: ["Sleep", "Mediation"] }));
  });

  it("works before a question is saved", async () => {
    // Structure first, briefs later — the structure does not depend on the
    // question the way a brief does.
    mocks.readOwnedProject.mockResolvedValue({ ...project, researchQuestion: null });

    expect((await createOutlineAction({}, form({ projectId: "p1" }))).saved).toBe(
      true,
    );
  });

  it("says so quietly when the outline was already there", async () => {
    mocks.createSkeleton.mockResolvedValue({ created: 0, alreadyPresent: true });

    const state = await createOutlineAction({}, form({ projectId: "p1" }));

    expect(state.alreadyPresent).toBe(true);
  });

  it("refuses a project that is not the caller's", async () => {
    mocks.readOwnedProject.mockResolvedValue(null);

    const state = await createOutlineAction({}, form({ projectId: "p1" }));

    expect(state.message).toBe("That project could not be found.");
    expect(mocks.createSkeleton).not.toHaveBeenCalled();
  });
});

describe("the refusals spend nothing", () => {
  it("refuses to write briefs with no research question, and makes no call", async () => {
    mocks.readOwnedProject.mockResolvedValue({ ...project, researchQuestion: null });

    const state = await generateBriefsAction({}, form({ projectId: "p1" }));

    expect(state.message).toContain("Save a research question first");
    expect(mocks.runMetered).not.toHaveBeenCalled();
    expect(mocks.runOutlineBriefs).not.toHaveBeenCalled();
    expect(mocks.saveBriefs).not.toHaveBeenCalled();
  });

  it("refuses to write briefs with no sections, and makes no call", async () => {
    mocks.listSections.mockResolvedValue([]);

    const state = await generateBriefsAction({}, form({ projectId: "p1" }));

    expect(state.message).toContain("Create the outline first");
    expect(mocks.runMetered).not.toHaveBeenCalled();
    expect(mocks.runOutlineBriefs).not.toHaveBeenCalled();
  });

  it("refuses when no provider is configured, before the meter", async () => {
    mocks.isAnyChatProviderConfigured.mockReturnValue(false);

    const state = await generateBriefsAction({}, form({ projectId: "p1" }));

    expect(state.message).toBe("Thales can't reach its AI right now. Nothing was saved. Please try again later.");
    expect(mocks.runMetered).not.toHaveBeenCalled();
  });

  it("refuses a single-brief regeneration with no question", async () => {
    mocks.readOwnedProject.mockResolvedValue({ ...project, researchQuestion: null });

    const state = await regenerateBriefAction(
      {},
      form({ projectId: "p1", sectionId: "sec1" }),
    );

    expect(state.message).toContain("Save a research question first");
    expect(mocks.runSingleBrief).not.toHaveBeenCalled();
  });

  it("refuses a section that is not in this project", async () => {
    // A sectionId from another of the student's papers would otherwise have its
    // brief rewritten from this project's sources.
    const state = await regenerateBriefAction(
      {},
      form({ projectId: "p1", sectionId: "sec-other" }),
    );

    expect(state.message).toBe("That section could not be found.");
    expect(mocks.runSingleBrief).not.toHaveBeenCalled();
  });
});

describe("brief generation is metered", () => {
  it("runs under RESEARCH_WRITING", async () => {
    await generateBriefsAction({}, form({ projectId: "p1" }));

    expect(mocks.runMetered).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: "u1",
        feature: UsageFeature.RESEARCH_WRITING,
      }),
      expect.any(Function),
    );
  });

  it("holds for the prompt the run sends, not a flat overhead — #101", async () => {
    // Measured at 81 reserved against 189 spent: `documents: []` priced a
    // 1,200-character prompt against a ~31,000-character request.
    mocks.estimatePromptGeneration.mockReturnValue({ credits: 190 });

    await generateBriefsAction({}, form({ projectId: "p1" }));

    const sent = mocks.runOutlineBriefs.mock.calls[0][0];

    expect(mocks.outlineRequestSize).toHaveBeenCalledWith(sent);
    expect(mocks.estimatePromptGeneration).toHaveBeenCalledWith({
      promptChars: 31_000,
      maxOutputTokens: 8_192,
    });
    expect(mocks.runMetered.mock.calls[0][0].estimate).toEqual({ credits: 190 });
  });

  it("sizes a single-section regenerate from its own request", async () => {
    await regenerateBriefAction({}, form({ projectId: "p1", sectionId: "sec1" }));

    expect(mocks.outlineRequestSize).toHaveBeenCalledWith(
      mocks.runSingleBrief.mock.calls[0][0],
    );
  });

  it("makes the provider call inside the metered callback, not beside it", async () => {
    // Called next to runMetered, the allowance would be checked while the request
    // was already away.
    let ranInside = false;

    mocks.runMetered.mockImplementation(async (_c: unknown, run: () => unknown) => {
      expect(mocks.runOutlineBriefs).not.toHaveBeenCalled();
      const value = await run();
      ranInside = mocks.runOutlineBriefs.mock.calls.length === 1;

      return { value };
    });

    await generateBriefsAction({}, form({ projectId: "p1" }));

    expect(ranInside).toBe(true);
  });

  it("surfaces a usage limit as the form's normal message, writing nothing", async () => {
    // The error builds its own message from a UsageSnapshot, as the synthesis
    // action's test does — what matters here is that it arrives as a message
    // rather than a crash, and that nothing was written.
    mocks.runMetered.mockRejectedValue(new UsageLimitError({} as never));

    const state = await generateBriefsAction({}, form({ projectId: "p1" }));

    expect(state.message).toBeTruthy();
    expect(state.saved).toBeUndefined();
    expect(mocks.saveBriefs).not.toHaveBeenCalled();
  });

  it("surfaces a fabricated citation as a message, leaving the outline untouched", async () => {
    mocks.runMetered.mockRejectedValue(new BareCitationError(["Reyes (2021)"]));

    const state = await generateBriefsAction({}, form({ projectId: "p1" }));

    expect(state.message).toBeTruthy();
    expect(state.saved).toBeUndefined();
    expect(mocks.saveBriefs).not.toHaveBeenCalled();
  });

  it("regenerating one brief is also metered", async () => {
    await regenerateBriefAction({}, form({ projectId: "p1", sectionId: "sec1" }));

    expect(mocks.runMetered).toHaveBeenCalledWith(
      expect.objectContaining({ feature: UsageFeature.RESEARCH_WRITING }),
      expect.any(Function),
    );
    expect(mocks.runSingleBrief).toHaveBeenCalledTimes(1);
  });

  it("sends exactly one section to the single-brief path", async () => {
    await regenerateBriefAction({}, form({ projectId: "p1", sectionId: "sec1" }));

    expect(mocks.runSingleBrief.mock.calls[0][0].sections).toHaveLength(1);
  });
});

describe("regeneration and student edits", () => {
  it("preserves edited briefs by default", async () => {
    await generateBriefsAction({}, form({ projectId: "p1" }));

    expect(mocks.saveBriefs).toHaveBeenCalledWith(
      "u1",
      expect.any(Array),
      { preserveEdited: true },
    );
  });

  it("replaces them only when the student opted in", async () => {
    await generateBriefsAction(
      {},
      form({ projectId: "p1", replaceEdits: "on" }),
    );

    expect(mocks.saveBriefs).toHaveBeenCalledWith("u1", expect.any(Array), {
      preserveEdited: false,
    });
  });

  it("reports how many edits were preserved", async () => {
    // Two briefs returned, one written, so one was kept.
    const run = briefRun();
    run.briefs.set("sec2", run.briefs.get("sec1")!);
    mocks.runOutlineBriefs.mockResolvedValue(run);
    mocks.saveBriefs.mockResolvedValue(1);

    const state = await generateBriefsAction({}, form({ projectId: "p1" }));

    expect(state.preservedEdits).toBe(1);
  });

  describe("when the student edited every brief", () => {
    const edited = { ...section, briefEditedAt: new Date() };

    it("calls no AI and takes no hold, and says why", async () => {
      mocks.listSections.mockResolvedValue([edited, { ...edited, id: "sec2" }, { ...section, id: "part", parentId: "sec1" }]);

      const state = await generateBriefsAction({}, form({ projectId: "p1" }));

      expect(state).toEqual({
        message: "You edited every brief, so your versions were kept and nothing was spent. To write new ones, tick “Replace the briefs I edited too”, or regenerate one section.",
      });
      expect(mocks.runMetered).not.toHaveBeenCalled();
      expect(mocks.runOutlineBriefs).not.toHaveBeenCalled();
      expect(mocks.saveBriefs).not.toHaveBeenCalled();
    });

    it("runs when they ticked the box", async () => {
      mocks.listSections.mockResolvedValue([edited]);

      expect(await generateBriefsAction({}, form({ projectId: "p1", replaceEdits: "on" }))).toMatchObject({ saved: true });
    });

    it("runs when one brief is still the AI's", async () => {
      mocks.listSections.mockResolvedValue([edited, { ...section, id: "sec2" }]);

      expect(await generateBriefsAction({}, form({ projectId: "p1" }))).toMatchObject({ saved: true });
    });
  });

  it("replaces the brief when regenerating that one section explicitly", async () => {
    // The student pressed the button on that section, which is consent the
    // whole-outline path cannot assume.
    await regenerateBriefAction({}, form({ projectId: "p1", sectionId: "sec1" }));

    expect(mocks.saveBriefs).toHaveBeenCalledWith("u1", expect.any(Array), {
      preserveEdited: false,
    });
  });
});

describe("the free operations never meter", () => {
  it("renames without spending", async () => {
    const state = await renameSectionAction(
      {},
      form({ projectId: "p1", sectionId: "sec1", title: "Chapter One" }),
    );

    expect(state.saved).toBe(true);
    expect(mocks.runMetered).not.toHaveBeenCalled();
  });

  it("rejects an empty title", async () => {
    const state = await renameSectionAction(
      {},
      form({ projectId: "p1", sectionId: "sec1", title: "   " }),
    );

    expect(state.message).toBe("Give the section a title.");
    expect(mocks.renameSection).not.toHaveBeenCalled();
  });

  it("deletes without spending", async () => {
    const state = await deleteSectionAction(
      {},
      form({ projectId: "p1", sectionId: "sec1" }),
    );

    expect(state.saved).toBe(true);
    expect(mocks.runMetered).not.toHaveBeenCalled();
  });

  it("reorders without spending", async () => {
    await reorderSectionsAction(
      {},
      form({ projectId: "p1", orderedIds: "sec2,sec1" }),
    );

    expect(mocks.reorderSections).toHaveBeenCalledWith("u1", "p1", [
      "sec2",
      "sec1",
    ]);
    expect(mocks.runMetered).not.toHaveBeenCalled();
  });

  it("ignores empty ids in a submitted order", async () => {
    await reorderSectionsAction(
      {},
      form({ projectId: "p1", orderedIds: "sec1,,sec2," }),
    );

    expect(mocks.reorderSections).toHaveBeenCalledWith("u1", "p1", [
      "sec1",
      "sec2",
    ]);
  });

  it("assigns a source without spending, and surfaces a refusal", async () => {
    mocks.setSourceAssignment.mockResolvedValue({
      ok: false,
      message: "A source can only be assigned to a section of the same project.",
    });

    const state = await assignSourceAction(
      {},
      form({
        projectId: "p1",
        sectionId: "sec1",
        sourceId: "s9",
        assigned: "on",
      }),
    );

    expect(state.message).toContain("same project");
    expect(mocks.runMetered).not.toHaveBeenCalled();
  });

  it("files a note under a section without spending", async () => {
    const state = await assignNoteAction(
      {},
      form({ projectId: "p1", noteId: "n1", sectionId: "sec1" }),
    );

    expect(state.saved).toBe(true);
    expect(mocks.setNoteAssignment).toHaveBeenCalledWith("u1", {
      noteId: "n1",
      sectionId: "sec1",
    });
    expect(mocks.runMetered).not.toHaveBeenCalled();
  });

  it("returns a note to the project list when the section is empty", async () => {
    // An empty value is "no section", which is how unfiling is expressed — a note
    // has one section, so the form states a destination rather than a toggle.
    await assignNoteAction(
      {},
      form({ projectId: "p1", noteId: "n1", sectionId: "" }),
    );

    expect(mocks.setNoteAssignment).toHaveBeenCalledWith("u1", {
      noteId: "n1",
      sectionId: null,
    });
  });

  it("surfaces the cross-project refusal for a note", async () => {
    mocks.setNoteAssignment.mockResolvedValue({
      ok: false,
      message: "A note can only be filed under a section of the same project.",
    });

    const state = await assignNoteAction(
      {},
      form({ projectId: "p1", noteId: "n9", sectionId: "sec1" }),
    );

    expect(state.message).toContain("same project");
    expect(state.saved).toBeUndefined();
  });

  it("rejects a missing note reference without calling the server", async () => {
    const state = await assignNoteAction(
      {},
      form({ projectId: "p1", noteId: "", sectionId: "sec1" }),
    );

    expect(state.message).toBe("That note could not be filed.");
    expect(mocks.setNoteAssignment).not.toHaveBeenCalled();
  });

  it("adds a section with a derived slot, never a typed one", async () => {
    await addSectionAction(
      {},
      form({ projectId: "p1", title: "Definition of Terms" }),
    );

    const input = mocks.createChapter.mock.calls[0][1];

    expect(input.title).toBe("Definition of Terms");
    // Prefixed, so naming a section "Methodology" cannot acquire the methodology
    // slot's guidance.
    expect(input.slot).toMatch(/^custom-definition-of-terms-/);
  });

  it("returns the empty section's id without writing text or generating a brief", async () => {
    const action = await addSectionAction({}, form({
      projectId: "p1", title: "Introduction", studentContent: "ignore me", aiContent: "ignore me",
    }));

    expect(action).toEqual({ saved: true, createdSectionId: "sec1" });
    expect(mocks.createChapter).toHaveBeenCalledExactlyOnceWith("u1", {
      projectId: "p1", title: "Introduction", slot: expect.stringMatching(/^custom-introduction-/), wordTarget: 2400,
    });
    expect(mocks.runMetered).not.toHaveBeenCalled();
    expect(mocks.runOutlineBriefs).not.toHaveBeenCalled();
    expect(mocks.runSingleBrief).not.toHaveBeenCalled();
    expect(mocks.saveBriefs).not.toHaveBeenCalled();
  });

  it("gives a hand-added section a word target — #109", async () => {
    // The dialog sends a title and nothing else. Before this the action read a
    // wordTarget the form never sent, wrote null, and the row rendered an
    // empty number input on the one section the student created themselves.
    mocks.listSections.mockResolvedValue([
      { ...section, wordTarget: 3_000 },
      { ...section, id: "sec2", wordTarget: 1_000 },
    ]);

    await addSectionAction(
      {},
      form({ projectId: "p1", title: "Definition of Terms" }),
    );

    expect(mocks.createChapter.mock.calls[0][1].wordTarget).toBe(2_000);
  });

  it("keeps a word target the caller did supply", async () => {
    await addSectionAction(
      {},
      form({ projectId: "p1", title: "Appendix", wordTarget: "800" }),
    );

    expect(mocks.createChapter.mock.calls[0][1].wordTarget).toBe(800);
  });

  it("gives distinct slots across add, delete, add", async () => {
    // The collision a review caught. The suffix used to be the section count, so:
    // add "Appendix" to a 4-section outline -> custom-appendix-4; delete any
    // section, count is 4 again; add "Appendix" -> the same slot.
    //
    // That does not error anywhere. `validateBriefs` indexes its targets by slot
    // in a Map, so two sections collapse to one entry and **one section silently
    // never receives a generated brief** while the other is written twice.
    const four = Array.from({ length: 4 }, (_, index) => ({
      ...section,
      id: `sec${index}`,
    }));

    mocks.listSections.mockResolvedValue(four);
    await addSectionAction({}, form({ projectId: "p1", title: "Appendix" }));
    const first = mocks.createChapter.mock.calls[0][1].slot;

    // A section is deleted, so the count returns to what it was.
    mocks.createChapter.mockClear();
    mocks.listSections.mockResolvedValue(four);
    await addSectionAction({}, form({ projectId: "p1", title: "Appendix" }));
    const second = mocks.createChapter.mock.calls[0][1].slot;

    expect(first).not.toBe(second);
    expect(first).toMatch(/^custom-appendix-/);
    expect(second).toMatch(/^custom-appendix-/);
  });

  it("gives distinct slots to two sections added with the same title", async () => {
    // The same hazard without a deletion: titles are not unique, and neither is
    // `slot` in the database, so nothing but the suffix keeps these apart.
    mocks.listSections.mockResolvedValue([section]);
    await addSectionAction({}, form({ projectId: "p1", title: "Appendix" }));
    const first = mocks.createChapter.mock.calls[0][1].slot;

    mocks.createChapter.mockClear();
    await addSectionAction({}, form({ projectId: "p1", title: "Appendix" }));
    const second = mocks.createChapter.mock.calls[0][1].slot;

    expect(first).not.toBe(second);
  });

  it("refuses to add past the section cap", async () => {
    mocks.listSections.mockResolvedValue(
      Array.from({ length: 15 }, (_, index) => ({ ...section, id: `sec${index}` })),
    );

    const state = await addSectionAction({}, form({ projectId: "p1", title: "X" }));

    expect(state.message).toContain("holds up to");
    expect(mocks.createChapter).not.toHaveBeenCalled();
  });
});

describe("editing a brief by hand", () => {
  const edited = {
    ...section,
    brief: {
      purpose: "From the template.",
      avoid: "Also from the template.",
      argument: "The model wrote this.",
      literaturePoints: [],
      methodology: null,
      generic: false,
      packSourceIds: ["s1", "s2"],
    },
  };

  beforeEach(() => {
    mocks.listSections.mockResolvedValue([edited]);
  });

  it("is free", async () => {
    const state = await editBriefAction(
      {},
      form({
        projectId: "p1",
        sectionId: "sec1",
        argument: "Mine now.",
        literaturePoints: "[]",
      }),
    );

    expect(state.saved).toBe(true);
    expect(mocks.runMetered).not.toHaveBeenCalled();
  });

  it("keeps purpose and avoid from the stored brief, not the form", async () => {
    // The structural half is not editable into a claim about the literature that
    // never passed a citation check.
    await editBriefAction(
      {},
      form({
        projectId: "p1",
        sectionId: "sec1",
        argument: "Mine now.",
        literaturePoints: "[]",
        purpose: "Screen time reduces attention.",
      }),
    );

    const written = mocks.updateBrief.mock.calls[0][2];

    expect(written.purpose).toBe("From the template.");
    expect(written.avoid).toBe("Also from the template.");
  });

  it("preserves packSourceIds, so markers stay resolvable", async () => {
    await editBriefAction(
      {},
      form({
        projectId: "p1",
        sectionId: "sec1",
        argument: "Still mentions [S1].",
        literaturePoints: "[]",
      }),
    );

    expect(mocks.updateBrief.mock.calls[0][2].packSourceIds).toEqual([
      "s1",
      "s2",
    ]);
  });

  it("keeps the brief's grounding scope and generic reason — #108", async () => {
    // An edit does not change what the brief was generated from, so the
    // banner and the provenance line must survive it.
    mocks.listSections.mockResolvedValue([
      {
        ...edited,
        brief: {
          ...edited.brief,
          generic: true,
          genericReason: "no-section-sources",
          scope: "section",
          packSourceIds: [],
        },
      },
    ]);

    await editBriefAction(
      {},
      form({
        projectId: "p1",
        sectionId: "sec1",
        argument: "Mine now.",
        literaturePoints: "[]",
      }),
    );

    const written = mocks.updateBrief.mock.calls[0][2];

    expect(written.scope).toBe("section");
    expect(written.genericReason).toBe("no-section-sources");
  });

  it("sets kind from the sourceIds rather than trusting the client", async () => {
    // §4 puts this in code. A client that could send kind: "finding" could dress
    // an unanchored sentence as a cited one.
    await editBriefAction(
      {},
      form({
        projectId: "p1",
        sectionId: "sec1",
        argument: "x",
        literaturePoints: JSON.stringify([
          { text: "Anchored.", sourceIds: ["s1"], kind: "interpretation" },
          { text: "Unanchored.", sourceIds: [], kind: "finding" },
        ]),
      }),
    );

    const points = mocks.updateBrief.mock.calls[0][2].literaturePoints;

    expect(points[0].kind).toBe("finding");
    expect(points[1].kind).toBe("interpretation");
  });

  it("rejects unreadable JSON without writing", async () => {
    const state = await editBriefAction(
      {},
      form({
        projectId: "p1",
        sectionId: "sec1",
        argument: "x",
        literaturePoints: "{not json",
      }),
    );

    expect(state.message).toContain("could not be read");
    expect(mocks.updateBrief).not.toHaveBeenCalled();
  });

  it("refuses a section that is not the caller's", async () => {
    mocks.listSections.mockResolvedValue([]);

    const state = await editBriefAction(
      {},
      form({
        projectId: "p1",
        sectionId: "sec1",
        argument: "x",
        literaturePoints: "[]",
      }),
    );

    expect(state.message).toBe("That section could not be found.");
    expect(mocks.updateBrief).not.toHaveBeenCalled();
  });
});

// #108: "Regenerate/Write this brief" grounds only on the section's assigned
// sources; "Write/Regenerate all briefs" keeps the project pack.
describe("which pack each button grounds on — #108", () => {
  const themeMap = {
    kind: "THEME_MAP",
    content: {
      themes: [
        {
          name: "Measurement",
          claims: [
            { text: "Across both papers.", sourceIds: ["s1", "s2"], kind: "finding" },
            { text: "In the first alone.", sourceIds: ["s1"], kind: "finding" },
          ],
        },
      ],
      unthemedSourceIds: [],
    },
  };

  it("regenerates one brief from that section's pack, never the project's", async () => {
    await regenerateBriefAction({}, form({ projectId: "p1", sectionId: "sec1" }));

    expect(mocks.assembleSectionPack).toHaveBeenCalledWith("u1", "p1", "sec1");
    expect(mocks.assembleSourcePack).not.toHaveBeenCalled();
    expect(mocks.runSingleBrief.mock.calls[0][0].sectionScope).toEqual({
      hasSynthesis: false,
    });
  });

  it("writes every brief from the whole project pack", async () => {
    await generateBriefsAction({}, form({ projectId: "p1" }));

    expect(mocks.assembleSourcePack).toHaveBeenCalledWith("u1", "p1");
    expect(mocks.assembleSectionPack).not.toHaveBeenCalled();
    expect(mocks.runOutlineBriefs.mock.calls[0][0].sectionScope).toBeUndefined();
  });

  it("gives a section only the synthesis claims its own sources wholly support", async () => {
    mocks.listArtifacts.mockResolvedValue([themeMap]);

    await regenerateBriefAction({}, form({ projectId: "p1", sectionId: "sec1" }));

    const input = mocks.runSingleBrief.mock.calls[0][0];

    expect(input.sectionScope).toEqual({ hasSynthesis: true });
    expect(input.synthesisDigest).toContain("In the first alone. [S1]");
    expect(input.synthesisDigest).not.toContain("Across both papers.");
  });

  it("holds for the section's prompt", async () => {
    await regenerateBriefAction({}, form({ projectId: "p1", sectionId: "sec1" }));

    expect(mocks.outlineRequestSize.mock.calls[0][0].packed).toEqual(
      (await mocks.assembleSectionPack.mock.results[0].value).packed,
    );
  });
});

// Piece 2a: one brief per chapter, so the outline call does not grow with parts.
describe("briefs for chapters and parts", () => {
  const chapter = { ...section, id: "chap-m", slot: "methodology", title: "Methods" };
  const part = { ...section, id: "part-d", slot: "design", title: "Design", parentId: "chap-m", order: 1 };

  it("outline brief generation targets chapters only", async () => {
    mocks.listSections.mockResolvedValue([chapter, part]);

    await generateBriefsAction({}, form({ projectId: "p1" }));

    expect(mocks.runOutlineBriefs.mock.calls[0][0].sections.map((target: { id: string }) => target.id)).toEqual(["chap-m"]);
  });

  it("says there is nothing to write briefs for when the outline has no chapters", async () => {
    mocks.listSections.mockResolvedValue([]);

    const state = await generateBriefsAction({}, form({ projectId: "p1" }));

    expect(state.message).toMatch(/Create the outline first/);
    expect(mocks.runOutlineBriefs).not.toHaveBeenCalled();
  });

  it("writes a part's brief, on request, with the part's own purpose and avoid", async () => {
    mocks.listSections.mockResolvedValue([chapter, part]);

    await regenerateBriefAction({}, form({ projectId: "p1", sectionId: "part-d" }));

    const [target] = mocks.runSingleBrief.mock.calls[0][0].sections;
    expect(target).toMatchObject({ id: "part-d", title: "Design" });
    expect(target.purpose).toMatch(/study design/);
    expect(mocks.assembleSectionPack).toHaveBeenCalledWith("u1", "p1", "part-d");
  });
});

describe("which AI wrote a brief", () => {
  it.each([
    ["the whole outline", () => generateBriefsAction({}, form({ projectId: "p1" }))],
    ["one brief", () => regenerateBriefAction({}, form({ projectId: "p1", sectionId: "sec1" }))],
  ])("is saved with %s, against the choice the run was given", async (_name, run) => {
    mocks.readPreferences.mockResolvedValue({ preferredProvider: "GEMINI" });
    await run();
    expect(mocks.saveBriefs.mock.calls[0][1]).toEqual([
      expect.objectContaining({ sectionId: "sec1", provider: "GROQ", wasBackup: true }),
    ]);
  });
});
