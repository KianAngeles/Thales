// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { SectionBrief } from "@/src/features/research/domain/outline";
import type { ClaimSourceLabel } from "@/src/features/research/ui/claim-chip";
import { SectionBriefCard } from "@/src/features/research/ui/section-brief-card";
import { UnassignedWarnings } from "@/src/features/research/ui/unassigned-warnings";
import { BriefEditor } from "@/src/features/research/ui/brief-editor";
import { NoteAssignment } from "@/src/features/research/ui/note-assignment";
import { SourceAssignment } from "@/src/features/research/ui/source-assignment";
import { SectionRow } from "@/src/features/research/ui/section-row";

// The editor reaches a Server Action, which jsdom cannot run. Stubbed so the
// form renders and its fields can be inspected — what these tests assert is which
// values the form would submit, which is exactly where the grounding separation
// has to hold.
vi.mock("@/src/features/research/actions/outline", () => ({
  editBriefAction: vi.fn(),
  assignNoteAction: vi.fn(),
  assignSourceAction: vi.fn(),
  regenerateBriefAction: vi.fn(),
  deleteSectionAction: vi.fn(),
  renameSectionAction: vi.fn(),
  reorderSectionsAction: vi.fn(),
  setWordTargetAction: vi.fn(),
}));

// The rendered brief.
//
// **No raw `[Sn]` reaches a student. Ever, in any field.** This is the guard
// `research-synthesis-markers.test.tsx` established after the R3-19 pass found
// markers rendering as literal text, and R4 adds three more fields that can carry
// them — the argument, a literature point, and five methodology fields. A
// whole-subtree assertion rather than a per-field one, so a field added later is
// covered by this test before anyone remembers it exists.
//
// The second thing asserted here is §4's rendering rule: an interpretation is
// visually distinct and labelled, and never renders looking like a finding.

const projectId = "p1";

const sources = new Map<string, ClaimSourceLabel>([
  ["src-a", { id: "src-a", label: "Hartwell 2011" }],
  ["src-b", { id: "src-b", label: "Bennett 2012" }],
]);

function brief(overrides: Partial<SectionBrief> = {}): SectionBrief {
  return {
    purpose: "Organise the literature by theme.",
    avoid: "A chain of one-paragraph summaries.",
    argument: "Establish that the field is unsettled.",
    literaturePoints: [],
    methodology: null,
    generic: false,
    genericReason: null,
    scope: "project",
    packSourceIds: ["src-a", "src-b"],
    ...overrides,
  };
}

/** Every marker in the DOM the student actually sees. */
function renderedMarkers() {
  return (document.body.textContent ?? "").match(/\[\s*S\d+\s*\]/gi) ?? [];
}

afterEach(cleanup);

describe("no raw source marker survives to the rendered brief", () => {
  it("resolves markers in the argument", () => {
    render(
      <SectionBriefCard
        projectId={projectId}
        sources={sources}
        brief={brief({
          argument: "Build on [S1] and set [S2] against it.",
        })}
      />,
    );

    expect(renderedMarkers()).toEqual([]);
    expect(
      screen.getByRole("link", { name: "Hartwell 2011" }).getAttribute("href"),
    ).toBe(`/research/${projectId}/sources/src-a`);
  });

  it("resolves markers in a literature point", () => {
    render(
      <SectionBriefCard
        projectId={projectId}
        sources={sources}
        brief={brief({
          literaturePoints: [
            {
              text: "[S1] measured attention directly; [S2] did not.",
              sourceIds: ["src-a", "src-b"],
              kind: "finding",
            },
          ],
        })}
      />,
    );

    expect(renderedMarkers()).toEqual([]);
  });

  it("resolves markers in every methodology field", () => {
    render(
      <SectionBriefCard
        projectId={projectId}
        sources={sources}
        brief={brief({
          methodology: {
            design: {
              decision: "A design like the one in [S1]?",
              considerations: ["Weigh it against [S2]."],
              justifyAgainst: "A reader who prefers [S1].",
            },
            sampling: {
              decision: "Sampling as [S2] describes?",
              considerations: ["Weigh what [S1] reports."],
              justifyAgainst: "Why not [S2]'s frame.",
            },
            instrument: {
              decision: "An instrument validated the way [S1] reports?",
              considerations: ["Check [S2]."],
              justifyAgainst: "A reader who doubts [S1].",
            },
            analysis: {
              decision: "The analysis [S2] used?",
              considerations: ["Compare with [S1]."],
              justifyAgainst: "An examiner citing [S2].",
            },
            ethics: {
              decision: "Consent, as in [S1]?",
              considerations: ["Check [S2]."],
              justifyAgainst: "A board reading [S1].",
            },
          },
        })}
      />,
    );

    expect(renderedMarkers()).toEqual([]);
  });

  it("drops a marker that resolves to nothing rather than showing it", () => {
    // The validator removes these at write time. This is the second line, for a
    // brief a student has since edited by hand.
    render(
      <SectionBriefCard
        projectId={projectId}
        sources={sources}
        brief={brief({ argument: "An edited sentence [S9] with no such source." })}
      />,
    );

    expect(renderedMarkers()).toEqual([]);
    expect(document.body.textContent).toContain(
      "An edited sentence with no such source.",
    );
  });

  it("does not chip the same source twice when a point names it inline", () => {
    render(
      <SectionBriefCard
        projectId={projectId}
        sources={sources}
        brief={brief({
          literaturePoints: [
            { text: "[S1] found an association.", sourceIds: ["src-a"], kind: "finding" },
          ],
        })}
      />,
    );

    expect(screen.getAllByRole("link", { name: "Hartwell 2011" })).toHaveLength(1);
  });
});

describe("the grounding separation is visible", () => {
  it("renders structural guidance without source chips", () => {
    // `purpose` and `avoid` are ADVICE-level template constants. A chip beside
    // them would imply a citation that does not exist.
    render(
      <SectionBriefCard projectId={projectId} sources={sources} brief={brief()} />,
    );

    expect(screen.getByText("What this section does")).toBeTruthy();
    expect(screen.getByText("What belongs elsewhere")).toBeTruthy();
    expect(screen.queryAllByRole("link")).toHaveLength(0);
  });

  it("labels an unanchored point as an interpretation, apart from the findings", () => {
    render(
      <SectionBriefCard
        projectId={projectId}
        sources={sources}
        brief={brief({
          literaturePoints: [
            { text: "Anchored claim.", sourceIds: ["src-a"], kind: "finding" },
            { text: "Unanchored guess.", sourceIds: [], kind: "interpretation" },
          ],
        })}
      />,
    );

    expect(screen.getByText("Not tied to a source")).toBeTruthy();
    expect(screen.getByText("Interpretation")).toBeTruthy();
    // Said in words, not only in styling: a student skimming reads the sentence
    // rather than the border around it.
    expect(document.body.textContent).toContain(
      "Treat them as prompts to check, not as findings",
    );
  });

  it("labels methodology guidance as process guidance", () => {
    // §3 requires the UI to say this: ADVICE is the level most likely to drift
    // into confident field-specific claims.
    render(
      <SectionBriefCard
        projectId={projectId}
        sources={sources}
        brief={brief({
          methodology: {
            design: {
              decision: "Which design answers the question?",
              considerations: ["Choose one that matches what you are asking."],
              justifyAgainst: "A reader expecting a causal claim.",
            },
            sampling: null,
            instrument: null,
            analysis: null,
            ethics: null,
          },
        })}
      />,
    );

    expect(screen.getByText("Process guidance")).toBeTruthy();
    expect(document.body.textContent).toContain(
      "not a claim about what is true in your field",
    );
  });

  it("omits a methodology field the model left blank", () => {
    render(
      <SectionBriefCard
        projectId={projectId}
        sources={sources}
        brief={brief({
          methodology: {
            design: {
              decision: "Only this one?",
              considerations: ["Yes."],
              justifyAgainst: "Nothing.",
            },
            sampling: null,
            instrument: null,
            analysis: null,
            ethics: null,
          },
        })}
      />,
    );

    expect(screen.getByText("Design")).toBeTruthy();
    expect(screen.queryByText("Sampling")).toBeNull();
  });

  it("says when a brief was written without a synthesis", () => {
    render(
      <SectionBriefCard
        projectId={projectId}
        sources={sources}
        brief={brief({ generic: true, genericReason: "no-synthesis" })}
      />,
    );

    expect(document.body.textContent).toContain(
      "written before you synthesised any sources",
    );
  });

  it("says nothing of the sort when it was grounded", () => {
    render(
      <SectionBriefCard projectId={projectId} sources={sources} brief={brief()} />,
    );

    expect(document.body.textContent).not.toContain(
      "written before you synthesised",
    );
  });
});

describe("the coverage flags", () => {
  it("names the sections with no source behind them", () => {
    render(
      <UnassignedWarnings
        projectId={projectId}
        unsupportedSections={[{ id: "sec1", title: "Methodology" }]}
        unassignedSources={[]}
        totalSections={4}
      />,
    );

    expect(document.body.textContent).toContain(
      "1 of 4 parts have no source assigned",
    );
    expect(screen.getByText("Methodology")).toBeTruthy();
  });

  it("phrases an unassigned source as worth a look, not as an error", () => {
    // Background reading is real. A warning that treated every unassigned source
    // as an omission would train a student to assign things to silence it.
    render(
      <UnassignedWarnings
        projectId={projectId}
        unsupportedSections={[]}
        unassignedSources={[{ id: "s1", label: "Hartwell 2011" }]}
        totalSections={4}
      />,
    );

    expect(document.body.textContent).toContain(
      "background reading does not have to appear",
    );
    expect(
      screen.getByRole("link", { name: "Hartwell 2011" }).getAttribute("href"),
    ).toBe(`/research/${projectId}/sources/s1`);
  });

  it("says so plainly when everything lines up", () => {
    render(
      <UnassignedWarnings
        projectId={projectId}
        unsupportedSections={[]}
        unassignedSources={[]}
        totalSections={4}
      />,
    );

    expect(document.body.textContent).toContain(
      "Every part has at least one source behind it",
    );
  });

  it("renders nothing at all before there is an outline", () => {
    const { container } = render(
      <UnassignedWarnings
        projectId={projectId}
        unsupportedSections={[]}
        unassignedSources={[]}
        totalSections={0}
      />,
    );

    // jest-dom matchers are not registered in this suite, so this asserts the
    // DOM directly rather than through toBeEmptyDOMElement.
    expect(container.innerHTML).toBe("");
  });
});

describe("the brief editor", () => {
  const editable = brief({
    literaturePoints: [
      { text: "A resolved claim.", sourceIds: ["src-a"], kind: "finding" },
      { text: "An unanchored one.", sourceIds: [], kind: "interpretation" },
    ],
  });

  /** Opens the editor and returns the form's named fields. */
  function openEditor(value: SectionBrief = editable) {
    const view = render(
      <BriefEditor
        projectId={projectId}
        sectionId="sec1"
        brief={value}
        sources={sources}
        briefEdited={false}
      >
        <div>rendered brief</div>
      </BriefEditor>,
    );

    fireEvent.click(screen.getByRole("button", { name: "Correct this brief" }));

    const form = view.container.querySelector("form")!;
    const named = new Map<string, string>();

    for (const field of form.querySelectorAll<HTMLInputElement>("[name]")) {
      named.set(field.getAttribute("name")!, field.value);
    }

    return { form, named };
  }

  it("shows the rendered brief until the student opens the editor", () => {
    render(
      <BriefEditor
        projectId={projectId}
        sectionId="sec1"
        brief={editable}
        sources={sources}
        briefEdited={false}
      >
        <div>rendered brief</div>
      </BriefEditor>,
    );

    expect(screen.getByText("rendered brief")).toBeTruthy();
  });

  it("says an edited brief is the student's once, whether or not its AI is named above", () => {
    const edited = (named: boolean) => render(
      <BriefEditor projectId={projectId} sectionId="sec1" brief={editable} sources={sources} briefEdited named={named}>
        <div>rendered brief</div>
      </BriefEditor>,
    );

    edited(true);
    expect(screen.getByText("Kept when the whole outline is regenerated.")).toBeTruthy();
    expect(screen.queryByText(/Corrected by you/)).toBeNull();
    cleanup();
    edited(false);
    expect(screen.getByText("Corrected by you — kept when the whole outline is regenerated.")).toBeTruthy();
  });

  it("never submits purpose or avoid", () => {
    // The structural half is ADVICE-level template text. A student editing it into
    // a claim about their field would produce a sentence that never passed a
    // citation check — so the field is not offered at all, and the action re-reads
    // both from the stored brief regardless.
    const { named } = openEditor();

    expect(named.has("argument")).toBe(true);
    expect(named.has("purpose")).toBe(false);
    expect(named.has("avoid")).toBe(false);
  });

  it("carries each point's resolved sourceIds through unchanged", () => {
    const { named } = openEditor();

    expect(JSON.parse(named.get("literaturePoints")!)).toEqual([
      { text: "A resolved claim.", sourceIds: ["src-a"] },
      { text: "An unanchored one.", sourceIds: [] },
    ]);
  });

  it("offers no way to type a source id", () => {
    // A citation a student could retype is a citation they could fabricate. The
    // source names render as static chips, not inputs.
    const { form } = openEditor();

    const inputNames = [...form.querySelectorAll("input[name]")].map((field) =>
      field.getAttribute("name"),
    );

    expect(inputNames).not.toContain("sourceIds");
    expect(screen.getByText("Hartwell 2011").tagName).not.toBe("INPUT");
  });

  it("says which source a point rests on, and when it rests on none", () => {
    openEditor();

    expect(screen.getByText("Hartwell 2011")).toBeTruthy();
    expect(
      screen.getByText("No source — shown as your interpretation"),
    ).toBeTruthy();
  });

  it("drops a point the student removed from what would be submitted", () => {
    const view = render(
      <BriefEditor
        projectId={projectId}
        sectionId="sec1"
        brief={editable}
        sources={sources}
        briefEdited={false}
      >
        <div>rendered brief</div>
      </BriefEditor>,
    );

    fireEvent.click(screen.getByRole("button", { name: "Correct this brief" }));
    fireEvent.click(screen.getAllByRole("button", { name: "Remove" })[0]);

    const field = view.container.querySelector<HTMLInputElement>(
      '[name="literaturePoints"]',
    )!;

    expect(JSON.parse(field.value)).toEqual([
      { text: "An unanchored one.", sourceIds: [] },
    ]);
  });

  it("drops a point the student emptied rather than submitting a blank claim", () => {
    const view = render(
      <BriefEditor
        projectId={projectId}
        sectionId="sec1"
        brief={editable}
        sources={sources}
        briefEdited={false}
      >
        <div>rendered brief</div>
      </BriefEditor>,
    );

    fireEvent.click(screen.getByRole("button", { name: "Correct this brief" }));
    fireEvent.change(
      screen.getByRole("textbox", { name: "Literature point 1" }),
      { target: { value: "   " } },
    );

    const field = view.container.querySelector<HTMLInputElement>(
      '[name="literaturePoints"]',
    )!;

    expect(JSON.parse(field.value)).toEqual([
      { text: "An unanchored one.", sourceIds: [] },
    ]);
  });

  it("offers nothing to edit when there is no brief yet", () => {
    render(
      <BriefEditor
        projectId={projectId}
        sectionId="sec1"
        brief={null}
        sources={sources}
        briefEdited={false}
      >
        <div>rendered brief</div>
      </BriefEditor>,
    );

    expect(screen.getByText("rendered brief")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Correct this brief" })).toBeNull();
  });

  it("says an edited brief survives a whole-outline regeneration", () => {
    render(
      <BriefEditor
        projectId={projectId}
        sectionId="sec1"
        brief={editable}
        sources={sources}
        briefEdited
      >
        <div>rendered brief</div>
      </BriefEditor>,
    );

    expect(document.body.textContent).toContain(
      "kept when the whole outline is regenerated",
    );
  });
});

describe("filing notes under a section", () => {
  const notes = [
    {
      id: "n1",
      kind: "QUOTE",
      preview: "Workload correlated with exhaustion.",
      sectionId: "sec1",
      sectionTitle: null,
      sourceTitle: "Hartwell 2011",
    },
    {
      id: "n2",
      kind: "IDEA",
      preview: "Worth checking the rural sample.",
      sectionId: "sec2",
      sectionTitle: "Methodology",
      sourceTitle: null,
    },
    {
      id: "n3",
      kind: "GAP",
      preview: "Nobody measures this directly.",
      sectionId: null,
      sectionTitle: null,
      sourceTitle: null,
    },
  ];

  /** Opens the dialog and returns the destination each row would submit. */
  function openAndReadDestinations() {
    const view = render(
      <NoteAssignment
        projectId={projectId}
        sectionId="sec1"
        sectionTitle="Introduction"
        notes={notes}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: /note/i }));

    return [...view.container.querySelectorAll("form")].map((form) => ({
      noteId: form.querySelector<HTMLInputElement>('[name="noteId"]')!.value,
      sectionId: form.querySelector<HTMLInputElement>('[name="sectionId"]')!.value,
    }));
  }

  it("counts only the notes filed under this section", () => {
    render(
      <NoteAssignment
        projectId={projectId}
        sectionId="sec1"
        sectionTitle="Introduction"
        notes={notes}
      />,
    );

    // n1 is here; n2 is under another section; n3 is unfiled.
    expect(screen.getByRole("button", { name: "1 note" })).toBeTruthy();
  });

  it("submits an empty destination for a note already filed here", () => {
    // Unfiling. The form states where the note should end up rather than
    // toggling, so a double-submit lands on the same value.
    const destinations = openAndReadDestinations();

    expect(destinations[0]).toEqual({ noteId: "n1", sectionId: "" });
  });

  it("submits this section as the destination for a note filed elsewhere", () => {
    const destinations = openAndReadDestinations();

    expect(destinations[1]).toEqual({ noteId: "n2", sectionId: "sec1" });
    expect(destinations[2]).toEqual({ noteId: "n3", sectionId: "sec1" });
  });

  it("says where a note is currently filed, because filing it here moves it", () => {
    // A note sits under one section at a time. A student who did not know it was
    // somewhere else would experience this as a note going missing from another
    // section.
    openAndReadDestinations();

    expect(document.body.textContent).toContain("filed under Methodology");
  });

  it("says a note moves rather than copies", () => {
    openAndReadDestinations();

    expect(document.body.textContent).toContain(
      "filing it here moves it off any section it is under now",
    );
  });

  it("marks the notes filed here as pressed, and the others not", () => {
    openAndReadDestinations();

    const toggles = screen.getAllByRole("button", { pressed: true });
    const unpressed = screen.getAllByRole("button", { pressed: false });

    expect(toggles).toHaveLength(1);
    expect(unpressed).toHaveLength(2);
  });

  it("offers nothing to file when the project has no notes", () => {
    render(
      <NoteAssignment
        projectId={projectId}
        sectionId="sec1"
        sectionTitle="Introduction"
        notes={[]}
      />,
    );

    // jest-dom matchers are not registered in this suite, so this reads the DOM
    // property rather than using toBeDisabled.
    expect(
      screen.getByRole<HTMLButtonElement>("button", { name: "File notes" })
        .disabled,
    ).toBe(true);
  });
});

// #108, approved: "Write/Regenerate this brief" grounds only on the section's
// assigned sources; "Regenerate all briefs" keeps the project pack. The copy
// #122 added said the opposite and is replaced here.
describe("assigning sources to a section — #108", () => {
  it("says the assignment is what this section's own brief draws on", () => {
    render(
      <SourceAssignment
        projectId={projectId}
        sectionId="sec-1"
        sectionTitle="Introduction"
        sources={[{ id: "src-a", label: "Hartwell 2011", qualifies: true }]}
        assignedIds={["src-a"]}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "1 source" }));

    const text = document.body.textContent ?? "";

    expect(text).toContain("only the sources assigned here");
    expect(text).toContain("Regenerate all briefs");
    expect(text).toContain("whole project");
    expect(text).not.toContain("not from each section's assigned sources");
    // Still no claim that the whole-outline run uses every source: before a
    // synthesis it uses none, and above the pack cap only some (#122 review).
    expect(text).not.toMatch(/every qualifying source|all your qualifying sources/);
  });
});

describe("what a single-section brief will draw on, said before spending — #108", () => {
  function row(
    overrides: {
      sourceIds?: string[];
      sources?: Array<{ id: string; label: string; qualifies: boolean }>;
      hasSynthesis?: boolean;
    } = {},
  ) {
    render(
      <SectionRow
        projectId={projectId}
        briefPrice={4}
        section={{
          id: "sec-1",
          title: "Introduction",
          order: 0,
          wordTarget: 1200,
          sourceIds: overrides.sourceIds ?? [],
        }}
        number="1.1"
        moveUp={null}
        moveDown={null}
        sources={
          overrides.sources ?? [
            { id: "src-a", label: "Hartwell 2011", qualifies: true },
            { id: "src-b", label: "Bennett 2012", qualifies: false },
          ]
        }
        notes={[]}
        hasBrief={false}
        briefEdited={false}
        hasSynthesis={overrides.hasSynthesis ?? true}
      >
        {null}
      </SectionRow>,
    );

    return document.body.textContent ?? "";
  }

  it("warns that a section with no sources gets structural guidance only", () => {
    const text = row();

    expect(text).toContain("No sources are assigned to this section");
    expect(text).toContain("shape only");
  });

  it("warns when the assigned sources cannot ground a brief", () => {
    const text = row({ sourceIds: ["src-b"] });

    expect(text).toContain("None of the sources assigned here");
    expect(text).toContain("shape only");
  });

  it("names how many assigned sources it will draw on", () => {
    const text = row({ sourceIds: ["src-a", "src-b"] });

    expect(text).toContain("Drawn only from the 1 source assigned here");
    expect(text).not.toContain("shape only");
  });

  it("says a synthesis is missing before it says anything about assignment", () => {
    const text = row({ sourceIds: ["src-a"], hasSynthesis: false });

    expect(text).toContain("not synthesised");
    expect(text).toContain("shape only");
  });

  it("caps the count at what one pack can hold, and says so", () => {
    // `assembleSectionPack` applies the same MAX_SYNTHESIS_SOURCES cap as the
    // project pack, earliest sources first. The disclosure before spending
    // must not promise the ones past it (#124 review).
    const many = Array.from({ length: 30 }, (_, index) => ({
      id: `src-${index}`,
      label: `Paper ${index}`,
      qualifies: true,
    }));

    const text = row({ sources: many, sourceIds: many.map((source) => source.id) });

    expect(text).toContain("the first 25 of the 30 sources assigned here");
    expect(text).not.toContain("Drawn only from the 30");
  });

  it("no longer calls one section the cheaper default", () => {
    expect(row({ sourceIds: ["src-a"] })).not.toContain("cheaper");
  });
});

describe("a brief says what it was grounded on — #108", () => {
  it("names a missing assignment as the reason a section brief is structural", () => {
    render(
      <SectionBriefCard
        projectId={projectId}
        sources={sources}
        brief={brief({
          generic: true,
          genericReason: "no-section-sources",
          scope: "section",
          packSourceIds: [],
        })}
      />,
    );

    const text = document.body.textContent ?? "";

    expect(text).toContain("no source assigned to this section");
    expect(text).not.toContain("before you synthesised");
  });

  it("says a section brief drew only on that section's sources", () => {
    render(
      <SectionBriefCard
        projectId={projectId}
        sources={sources}
        brief={brief({ scope: "section", packSourceIds: ["src-a"] })}
      />,
    );

    expect(document.body.textContent).toContain(
      "Drawn only from the 1 source assigned to this section",
    );
  });

  it("says a whole-outline brief drew on the whole project", () => {
    render(
      <SectionBriefCard projectId={projectId} sources={sources} brief={brief()} />,
    );

    expect(document.body.textContent).toContain("whole project");
  });
});
