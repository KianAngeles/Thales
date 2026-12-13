// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

const actions = vi.hoisted(() => ({ listLibraryForProjectAction: vi.fn(), addFromLibraryAction: vi.fn() }));
vi.mock("@/src/features/research/actions/library-sources", () => actions);
vi.mock("@/src/features/research/actions/sources", () => ({ addUploadedSourceAction: vi.fn(), addManualSourceAction: vi.fn() }));
vi.mock("@/src/features/research/actions/scholar", () => ({ resolveScholarUploadAction: vi.fn() }));

import { AddFromLibrary } from "@/src/features/research/ui/add-from-library";
import { AddSourceDialog } from "@/src/features/research/ui/add-source-dialog";

const item = (id: string, title: string, extra = {}) => ({
  id, title, addedOn: "Jan 2, 2026", looksLikePaper: false, state: "addable", ...extra,
});

beforeEach(() => {
  actions.listLibraryForProjectAction.mockResolvedValue([
    item("p", "Sleep and memory", { looksLikePaper: true }),
    item("scan", "Scanned handout"),
    item("wait", "Fresh upload", { state: "still-reading" }),
    item("in", "Already here", { state: "in-project" }),
  ]);
});
afterEach(() => { cleanup(); vi.resetAllMocks(); });

function renderPicker() {
  render(<AddFromLibrary projectId="p1" state={{}} formAction={vi.fn()} pending={false} />);
}

describe("AddFromLibrary", () => {
  it("shows the tag only on papers, and a scanned PDF is addable", async () => {
    renderPicker();
    await screen.findByText("Sleep and memory");
    expect(screen.getAllByText("Looks like a paper")).toHaveLength(1);
    expect((screen.getByLabelText(/Scanned handout/) as HTMLInputElement).disabled).toBe(false);
  });

  it("shows the server's added-on label as given", async () => {
    actions.listLibraryForProjectAction.mockResolvedValue([item("z", "Zoned", { addedOn: "Mar 3, 2026" })]);
    renderPicker();
    expect(await screen.findByText("Added to your Library Mar 3, 2026")).toBeTruthy();
  });

  it("disables a pending row with Still being read, and locks an in-project row", async () => {
    renderPicker();
    await screen.findByText("Fresh upload");
    expect((screen.getByLabelText(/Fresh upload/) as HTMLInputElement).disabled).toBe(true);
    expect(screen.getByText("Still being read")).toBeTruthy();
    expect((screen.getByLabelText(/Already here/) as HTMLInputElement).disabled).toBe(true);
    expect(screen.getByText("In project")).toBeTruthy();
  });

  it("filters by title, case-insensitively", async () => {
    renderPicker();
    await screen.findByText("Sleep and memory");
    fireEvent.change(screen.getByLabelText(/search/i), { target: { value: "SLEEP" } });
    expect(screen.getByText("Sleep and memory")).toBeTruthy();
    expect(screen.queryByText("Scanned handout")).toBeNull();
  });

  it("submits ticked documents as documentId fields, surviving a search", async () => {
    renderPicker();
    await screen.findByText("Sleep and memory");
    fireEvent.click(screen.getByLabelText(/Sleep and memory/));
    fireEvent.click(screen.getByLabelText(/Scanned handout/));
    fireEvent.change(screen.getByLabelText(/search/i), { target: { value: "sleep" } });
    const form = screen.getByLabelText(/Sleep and memory/).closest("form")!;
    const data = new FormData(form);
    expect(data.getAll("documentId")).toEqual(["p", "scan"]);
    expect(data.get("projectId")).toBe("p1");
    expect(screen.getByRole("button", { name: /add 2/i })).toBeTruthy();
  });

  it("says when the Library has nothing to add", async () => {
    actions.listLibraryForProjectAction.mockResolvedValue([]);
    renderPicker();
    await waitFor(() => expect(screen.getByText(/nothing in your library/i)).toBeTruthy());
  });
});

describe("the dialog route", () => {
  it("offers Add from Library beside the other routes", async () => {
    render(<AddSourceDialog projectId="p1" atCap={false} sourceCount={2} maxSources={50} />);
    fireEvent.click(screen.getByRole("button", { name: "Add a source" }));
    fireEvent.click(await screen.findByRole("radio", { name: "Add from Library" }));
    await screen.findByText("Sleep and memory");
    expect(actions.listLibraryForProjectAction).toHaveBeenCalledWith("p1");
  });
});
