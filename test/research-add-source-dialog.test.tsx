// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";

// The add-source dialog, and the render-phase state write it used to do.
//
// The first version had each form call a parent `onSaved` while rendering,
// which sets a parent's state during a child's render. React warns about it,
// and `useOpenUntilSaved` exists precisely so nobody has to. These tests hold
// the dialog to the outcome — it closes on a save — and the console spy holds
// it to getting there without the warning.

const actions = vi.hoisted(() => ({
  addUploadedSourceAction: vi.fn(),
  addManualSourceAction: vi.fn(),
}));

const aiActions = vi.hoisted(() => ({
  quoteAiDetailsAction: vi.fn(),
  fillAiDetailsAction: vi.fn(),
}));

vi.mock("@/src/features/research/actions/sources", () => actions);
vi.mock("@/src/features/research/actions/ai-source-details", () => aiActions);
vi.mock("@/src/features/research/actions/scholar", () => ({ resolveScholarUploadAction: vi.fn() }));

import { AddSourceDialog } from "@/src/features/research/ui/add-source-dialog";

function renderDialog(overrides: { sourceCount?: number } = {}) {
  render(
    <AddSourceDialog
      projectId="p1"
      atCap={false}
      sourceCount={overrides.sourceCount ?? 2}
      maxSources={50}
    />,
  );
}

/**
 * Puts files on the picker.
 *
 * jsdom has no file dialog, so the FileList is written onto the input and a
 * change event fired — which is exactly what the component reads.
 */
function pick(...names: string[]) {
  const input = screen.getByLabelText(/the pdfs/i) as HTMLInputElement;

  act(() => {
    fireEvent.change(input, {
      target: {
        files: names.map(
          (name) => new File([new Uint8Array([37])], name, { type: "application/pdf" }),
        ),
      },
    });
  });
}

/** The form, which is the drop target — not just the dashed zone inside it. */
function uploadForm() {
  const input = screen.getByLabelText(/the pdfs/i) as HTMLInputElement;
  const form = input.form;

  if (!form) {
    throw new Error("the file input is not inside a form");
  }

  return form;
}

/** The dashed panel that carries the drag state for CSS. */
function dropZone() {
  const zone = uploadForm().querySelector(".file-drop-zone");

  if (!zone) {
    throw new Error("no drop zone rendered");
  }

  return zone;
}

/**
 * Drags files over the form.
 *
 * The hook ignores anything whose `dataTransfer.types` does not announce
 * files, so a drag of selected text does not arm the zone. That check is the
 * reason this has to be spelled out rather than fired bare.
 */
function dragOver(target: Element, types: string[] = ["Files"]) {
  act(() => {
    fireEvent.dragEnter(target, { dataTransfer: { types } });
  });
}

function dragAway(target: Element, types: string[] = ["Files"]) {
  act(() => {
    fireEvent.dragLeave(target, { dataTransfer: { types } });
  });
}

function open() {
  act(() => {
    screen.getByRole("button", { name: /add a source/i }).click();
  });
}

/**
 * Submits the form the given button belongs to.
 *
 * Dispatching the event rather than pressing the button, because neither
 * route a real user takes survives jsdom. A bare `.click()` skips React
 * entirely and leaves the form carrying the `javascript:` href React parks
 * there, which throws; `requestSubmit` runs constraint validation and refuses,
 * because the file input is `required` and there is no file picker to satisfy
 * it. The submit event is what React's form action actually listens for.
 */
async function submit(name: RegExp) {
  const button = screen.getByRole("button", { name }) as HTMLButtonElement;
  const form = button.form;

  if (!form) {
    throw new Error("that button is not inside a form");
  }

  await act(async () => {
    fireEvent.submit(form);
  });
}

beforeEach(() => {
  actions.addUploadedSourceAction.mockReset();
  actions.addManualSourceAction.mockReset();
  actions.addUploadedSourceAction.mockResolvedValue({});
  actions.addManualSourceAction.mockResolvedValue({});
  aiActions.quoteAiDetailsAction.mockReset();
  aiActions.fillAiDetailsAction.mockReset();
  aiActions.fillAiDetailsAction.mockResolvedValue({});
});

afterEach(cleanup);

describe("opening and closing", () => {
  it("stays shut until asked", () => {
    renderDialog();

    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("opens on the upload route", () => {
    renderDialog();
    open();

    expect(screen.getByLabelText(/the pdf/i)).toBeTruthy();
  });

  it("switches to the manual form without closing", () => {
    renderDialog();
    open();

    act(() => {
      screen.getByRole("radio", { name: /enter it by hand/i }).click();
    });

    expect(screen.getByLabelText(/^title$/i)).toBeTruthy();
    expect(screen.queryByLabelText(/the pdf/i)).toBeNull();
  });

  it("leaves the dialog open when an uploaded PDF matches a discovered source", async () => {
    actions.addUploadedSourceAction.mockResolvedValue({
      mergeOffers: [{ sourceId: "source", documentId: "document", title: "A matching study" }],
    });
    renderDialog();
    open();
    pick("matching.pdf");
    await submit(/^add source$/i);

    expect(screen.getByRole("dialog")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Attach to existing source" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Keep as separate source" })).toBeTruthy();
  });
});

describe("closing on a completed save", () => {
  it("closes when the upload reports saved", async () => {
    actions.addUploadedSourceAction.mockResolvedValue({
      saved: true,
      sourceId: "s1",
    });

    renderDialog();
    open();

    await submit(/^add source$/i);

    expect(screen.queryByLabelText(/the pdf/i)).toBeNull();
  });

  it("closes when the manual form reports saved", async () => {
    actions.addManualSourceAction.mockResolvedValue({
      saved: true,
      sourceId: "s1",
    });

    renderDialog();
    open();
    act(() => {
      screen.getByRole("radio", { name: /enter it by hand/i }).click();
    });

    await submit(/^add source$/i);

    expect(screen.queryByLabelText(/^title$/i)).toBeNull();
  });

  it("stays open when the action reports a problem", async () => {
    // A duplicate PDF is information, not a dismissal: the dialog holds so
    // the student can read what happened and pick another file.
    actions.addUploadedSourceAction.mockResolvedValue({
      message: "That PDF is already a source in this project.",
    });

    renderDialog();
    open();

    await submit(/^add source$/i);

    expect(screen.getByLabelText(/the pdf/i)).toBeTruthy();
    expect(screen.getByText(/already a source/i)).toBeTruthy();
  });

  it("never writes state during another component's render", async () => {
    // The finding this file was written for. React logs
    // "Cannot update a component ... while rendering a different component"
    // as an error, so any recurrence fails here rather than in a console
    // nobody is watching.
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});

    actions.addUploadedSourceAction.mockResolvedValue({ saved: true });

    renderDialog();
    open();

    await submit(/^add source$/i);

    const messages = errors.mock.calls.map((call) => String(call[0]));
    expect(messages.filter((entry) => /while rendering a different component/i.test(entry))).toEqual([]);

    errors.mockRestore();
  });
});

describe("taking more than one PDF", () => {
  it("lets the picker take a batch", () => {
    renderDialog();
    open();

    expect(
      (screen.getByLabelText(/the pdfs/i) as HTMLInputElement).multiple,
    ).toBe(true);
  });

  it("lists every name rather than a count", () => {
    // Which file was left out of a batch is the one thing a student cannot
    // reconstruct afterwards.
    renderDialog();
    open();
    pick("burnout.pdf", "workload.pdf", "region-iv-a.pdf");

    expect(screen.getByText("burnout.pdf")).toBeTruthy();
    expect(screen.getByText("workload.pdf")).toBeTruthy();
    expect(screen.getByText("region-iv-a.pdf")).toBeTruthy();
  });

  it("counts the batch on the button", () => {
    renderDialog();
    open();
    pick("a.pdf", "b.pdf", "c.pdf");

    expect(screen.getByRole("button", { name: /add 3 sources/i })).toBeTruthy();
  });

  it("stops a batch over the limit before it is submitted", () => {
    // Caught here so nobody waits on twenty uploads for a no. The action
    // checks it again, because a form control is not a guard.
    renderDialog();
    open();
    pick(...Array.from({ length: 11 }, (_, index) => `p${index}.pdf`));

    // "Add up to 10..." is the warning; the zone's standing hint reads
    // "Up to 10 at a time, 20 MB each" and is not what this asserts.
    expect(screen.getByText(/add up to 10 at a time/i)).toBeTruthy();
    expect(
      (screen.getByRole("button", {
        name: /add 11 sources/i,
      }) as HTMLButtonElement).disabled,
    ).toBe(true);
  });

  it("counts against the room left in the project, not the batch limit", () => {
    // 48 of 50 used, so two is the number that will actually go through —
    // showing ten there would promise eight the server then refuses. Asserted
    // on the standing hint rather than the over-limit warning, because the
    // ceiling has to be readable before anything is picked.
    renderDialog({ sourceCount: 48 });
    open();

    expect(screen.getByText(/room for 2 more in this project/i)).toBeTruthy();
  });

  it("says nothing about a batch until one is picked", () => {
    renderDialog();
    open();

    expect(screen.getByRole("button", { name: /^add source$/i })).toBeTruthy();
  });
});

describe("dragging files onto the form", () => {
  it("arms the zone when a file drag arrives", () => {
    renderDialog();
    open();

    expect(dropZone().getAttribute("data-dragging")).toBe("false");

    dragOver(uploadForm());

    expect(dropZone().getAttribute("data-dragging")).toBe("true");
  });

  it("says what releasing will do", () => {
    // The state change is carried in words as well as colour, so it survives
    // a monochrome display and reduced motion.
    renderDialog();
    open();

    expect(screen.getByText(/drop pdfs here, or click to browse/i)).toBeTruthy();

    dragOver(uploadForm());

    expect(screen.getByText(/release to add them/i)).toBeTruthy();
    expect(screen.queryByText(/click to browse/i)).toBeNull();
  });

  it("takes the whole form as the target, not just the dashed panel", () => {
    // A PDF let go two centimetres outside the zone would otherwise reach the
    // browser's own handler, which navigates the tab to the file and takes
    // the dialog with it.
    renderDialog();
    open();

    dragOver(screen.getByRole("button", { name: /^add source$/i }));

    expect(dropZone().getAttribute("data-dragging")).toBe("true");
  });

  it("ignores a drag that is not carrying files", () => {
    // Dragging selected text across the dialog must not light up a drop
    // target that would do nothing with it.
    renderDialog();
    open();

    dragOver(uploadForm(), ["text/plain"]);

    expect(dropZone().getAttribute("data-dragging")).toBe("false");
  });

  it("stays armed while the pointer crosses a child element", () => {
    // dragleave fires on every boundary inside the target, so a depth count
    // is what stops the zone flickering as the pointer moves over the icon
    // and back onto the panel.
    renderDialog();
    open();

    dragOver(uploadForm());
    dragOver(dropZone());
    dragAway(dropZone());

    expect(dropZone().getAttribute("data-dragging")).toBe("true");
  });

  it("disarms once the drag actually leaves", () => {
    renderDialog();
    open();

    dragOver(uploadForm());
    dragAway(uploadForm());

    expect(dropZone().getAttribute("data-dragging")).toBe("false");
  });

  it("disarms on release", () => {
    renderDialog();
    open();

    dragOver(uploadForm());

    act(() => {
      fireEvent.drop(uploadForm(), { dataTransfer: { types: ["Files"], files: [] } });
    });

    expect(dropZone().getAttribute("data-dragging")).toBe("false");
  });
});

describe("the zone stays operable without a pointer", () => {
  it("keeps the file input in the tab order", () => {
    // Visually hidden, not `hidden`: hiding it outright would make the only
    // way to add a PDF a drag, which is not a keyboard gesture.
    renderDialog();
    open();

    const input = screen.getByLabelText(/the pdfs/i) as HTMLInputElement;

    expect(input.type).toBe("file");
    expect(input.hidden).toBe(false);
    expect(input.disabled).toBe(false);
  });

  it("names the field rather than the instruction inside it", () => {
    // The visible prompt changes under a drag; the accessible name must not,
    // so it is pinned to the field heading with aria-labelledby.
    renderDialog();
    open();

    const input = screen.getByLabelText(/the pdfs/i);

    dragOver(uploadForm());

    expect(screen.getByLabelText(/the pdfs/i)).toBe(input);
  });
});

describe("the upload result view", () => {
  const uploads = [
    { name: "a.pdf", sourceId: "s1", details: "doi" },
    { name: "b.pdf", sourceId: "s2", details: "none" },
    { name: "c.pdf", sourceId: "s3", details: "arxiv" },
    { name: "d.pdf", sourceId: "s4", details: "none" },
  ];

  async function uploadAndShowResult(list = uploads) {
    actions.addUploadedSourceAction.mockResolvedValue({ saved: true, uploads: list });
    renderDialog();
    open();
    pick(...list.map((entry) => entry.name));
    await submit(/^add \d+ sources$|^add source$/i);
  }

  async function askForPrice() {
    await act(async () => {
      screen.getByRole("button", { name: "Fill in details with AI for 2 papers" }).click();
    });
  }

  it("stays open and lists each file with its details line", async () => {
    await uploadAndShowResult();

    expect(screen.getByRole("dialog")).toBeTruthy();
    expect(screen.getByText("a.pdf")).toBeTruthy();
    expect(screen.getByText("details found from its DOI")).toBeTruthy();
    expect(screen.getByText("details found from its arXiv ID")).toBeTruthy();
    expect(screen.getAllByText("details not confirmed")).toHaveLength(2);
  });

  it("offers the combined button, counted, only when some are not confirmed", async () => {
    await uploadAndShowResult();

    expect(screen.getByRole("button", { name: "Fill in details with AI for 2 papers" })).toBeTruthy();
  });

  it("offers no AI button when every file found its details", async () => {
    await uploadAndShowResult([
      { name: "a.pdf", sourceId: "s1", details: "doi" },
      { name: "b.pdf", sourceId: "s2", details: "arxiv" },
    ]);

    expect(screen.queryByRole("button", { name: /fill in details with ai/i })).toBeNull();
  });

  it("closes from Done", async () => {
    await uploadAndShowResult();

    act(() => {
      screen.getByRole("button", { name: "Done" }).click();
    });

    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("first click asks for a price and runs nothing", async () => {
    aiActions.quoteAiDetailsAction.mockResolvedValue({ credits: 6, sourceIds: ["s2", "s4"] });
    await uploadAndShowResult();

    await askForPrice();

    expect(aiActions.quoteAiDetailsAction).toHaveBeenCalledWith({ projectId: "p1", sourceIds: ["s2", "s4"] });
    expect(aiActions.fillAiDetailsAction).not.toHaveBeenCalled();
    expect(screen.getByText("Fill in details with AI for 2 papers · up to 6 credits")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Confirm" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Cancel" })).toBeTruthy();
  });

  it("uses the eligible count the quote returned", async () => {
    aiActions.quoteAiDetailsAction.mockResolvedValue({ credits: 3, sourceIds: ["s2"] });
    await uploadAndShowResult();

    await askForPrice();

    expect(screen.getByText("Fill in details with AI · up to 3 credits")).toBeTruthy();
  });

  it("cancel brings the button back", async () => {
    aiActions.quoteAiDetailsAction.mockResolvedValue({ credits: 6, sourceIds: ["s2", "s4"] });
    await uploadAndShowResult();
    await askForPrice();

    act(() => {
      screen.getByRole("button", { name: "Cancel" }).click();
    });

    expect(screen.getByRole("button", { name: "Fill in details with AI for 2 papers" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Confirm" })).toBeNull();
  });

  it("confirm posts the quoted ids and credits, then reports the count", async () => {
    aiActions.quoteAiDetailsAction.mockResolvedValue({ credits: 6, sourceIds: ["s2", "s4"] });
    aiActions.fillAiDetailsAction.mockResolvedValue({ filled: 2 });
    await uploadAndShowResult();
    await askForPrice();

    await submit(/^confirm$/i);

    const [, formData] = aiActions.fillAiDetailsAction.mock.calls[0] as [unknown, FormData];
    expect(formData.get("projectId")).toBe("p1");
    expect(formData.getAll("sourceId")).toEqual(["s2", "s4"]);
    expect(formData.get("quotedCredits")).toBe("6");
    expect(screen.getByText("Filled in details for 2 papers.")).toBeTruthy();
  });

  it("moves focus to the result line after a successful fill", async () => {
    aiActions.quoteAiDetailsAction.mockResolvedValue({ credits: 6, sourceIds: ["s2", "s4"] });
    aiActions.fillAiDetailsAction.mockResolvedValue({ filled: 2 });
    await uploadAndShowResult();
    await askForPrice();

    await submit(/^confirm$/i);

    const status = screen.getByText("Filled in details for 2 papers.");
    expect(status.getAttribute("tabindex")).toBe("-1");
    expect(document.activeElement).toBe(status);
  });

  it("says 1 paper when one was filled", async () => {
    aiActions.quoteAiDetailsAction.mockResolvedValue({ credits: 3, sourceIds: ["s2"] });
    aiActions.fillAiDetailsAction.mockResolvedValue({ filled: 1 });
    await uploadAndShowResult();
    await askForPrice();

    await submit(/^confirm$/i);

    expect(screen.getByText("Filled in details for 1 paper.")).toBeTruthy();
  });

  it("replaces the price when the server returns a higher one and ran nothing", async () => {
    aiActions.quoteAiDetailsAction.mockResolvedValue({ credits: 6, sourceIds: ["s2", "s4"] });
    aiActions.fillAiDetailsAction.mockResolvedValue({ quote: 9 });
    await uploadAndShowResult();
    await askForPrice();

    await submit(/^confirm$/i);

    expect(screen.getByText("Fill in details with AI for 2 papers · up to 9 credits")).toBeTruthy();
    expect(screen.queryByText(/^Filled in details/)).toBeNull();
  });

  it("disables Confirm while the fill is running", async () => {
    aiActions.quoteAiDetailsAction.mockResolvedValue({ credits: 6, sourceIds: ["s2", "s4"] });
    let release: (value: object) => void = () => {};
    aiActions.fillAiDetailsAction.mockReturnValue(new Promise((resolve) => { release = resolve; }));
    await uploadAndShowResult();
    await askForPrice();

    const confirm = screen.getByRole("button", { name: "Confirm" }) as HTMLButtonElement;
    await act(async () => {
      fireEvent.submit(confirm.form!);
    });

    expect((screen.getByRole("button", { name: "Confirm" }) as HTMLButtonElement).disabled).toBe(true);

    await act(async () => {
      release({ filled: 2 });
    });
  });

  it("shows a message when no price can be given", async () => {
    aiActions.quoteAiDetailsAction.mockResolvedValue({ message: "These papers already have details, or could not be read." });
    await uploadAndShowResult();

    await askForPrice();

    expect(screen.getByText(/already have details/i)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Confirm" })).toBeNull();
  });

  it("keeps merge offers and a partial-upload message beside the result", async () => {
    actions.addUploadedSourceAction.mockResolvedValue({
      saved: true,
      message: "1 of 2 PDFs were added. x.pdf: Only PDF uploads are supported.",
      uploads: [{ name: "a.pdf", sourceId: "s1", details: "none" }],
      mergeOffers: [{ sourceId: "s1", documentId: "d1", title: "A matching study" }],
    });
    renderDialog();
    open();
    pick("a.pdf", "x.pdf");
    await submit(/^add 2 sources$/i);

    expect(screen.getByText(/x\.pdf: Only PDF/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Attach to existing source" })).toBeTruthy();
    expect(screen.getByText("details not confirmed")).toBeTruthy();
  });
});

describe("reopening after a result", () => {
  const result = { saved: true, uploads: [{ name: "a.pdf", sourceId: "s1", details: "none" }] };

  async function uploadOne() {
    actions.addUploadedSourceAction.mockResolvedValue(result);
    renderDialog();
    open();
    pick("a.pdf");
    await submit(/^add source$/i);
  }

  it("lands on the upload form after Done", async () => {
    await uploadOne();
    act(() => { screen.getByRole("button", { name: "Done" }).click(); });

    open();

    expect(screen.getByLabelText(/the pdfs/i)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Done" })).toBeNull();
  });

  it("lands on the upload form after Escape", async () => {
    await uploadOne();
    act(() => { fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" }); });
    if (screen.queryByRole("dialog")) {
      act(() => { fireEvent.keyDown(document, { key: "Escape" }); });
    }

    open();

    expect(screen.getByLabelText(/the pdfs/i)).toBeTruthy();
  });

  it("shows its own result for a new upload after reopening", async () => {
    await uploadOne();
    act(() => { screen.getByRole("button", { name: "Done" }).click(); });
    open();
    actions.addUploadedSourceAction.mockResolvedValue({
      saved: true,
      uploads: [{ name: "b.pdf", sourceId: "s2", details: "doi" }],
    });
    pick("b.pdf");
    await submit(/^add source$/i);

    expect(screen.getByText("b.pdf")).toBeTruthy();
    expect(screen.getByText("details found from its DOI")).toBeTruthy();
  });
});
