// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { getRedirectError } from "next/dist/client/components/redirect";
import { Component, createRef, startTransition, useState, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Every form that takes a PDF, apart from the Library's (send-pdf.test.tsx):
// the file goes to storage, and the form's action only gets the upload's id.

const mocks = vi.hoisted(() => ({
  start: vi.fn(), addSources: vi.fn(), attach: vi.fn(), compose: vi.fn(), push: vi.fn(), refresh: vi.fn(),
}));

vi.mock("@/src/features/documents/actions/pdf-upload", () => ({ startPdfUploadAction: mocks.start }));
vi.mock("@/src/features/documents/actions/uploads", () => ({ uploadPdfForComposerAction: mocks.compose }));
vi.mock("@/src/features/research/actions/sources", () => ({
  addUploadedSourceAction: mocks.addSources, addManualSourceAction: vi.fn(),
}));
vi.mock("@/src/features/research/actions/scholar", () => ({
  attachScholarPdfAction: mocks.attach, resolveScholarUploadAction: vi.fn(),
}));
vi.mock("@/src/features/research/actions/library-sources", () => ({ addFromLibraryAction: vi.fn() }));
vi.mock("@/src/features/research/actions/ai-source-details", () => ({
  quoteAiDetailsAction: vi.fn(), fillAiDetailsAction: vi.fn(),
}));
vi.mock("@/src/features/study-partner/actions/study-partner", () => ({ sendStudyPartnerMessageAction: vi.fn() }));
vi.mock("next/navigation", async (importActual) => ({
  ...(await importActual<typeof import("next/navigation")>()),
  useRouter: () => ({ push: mocks.push, refresh: mocks.refresh }),
}));

import { AddSourceDialog } from "@/src/features/research/ui/add-source-dialog";
import { AttachScholarPdf } from "@/src/features/research/ui/attach-scholar-pdf";
import { ResearchLandingComposer } from "@/src/features/research/ui/research-landing-composer";
import { AddPdfButton, useRowPdfUploads } from "@/src/features/research/ui/row-pdf-upload";
import {
  StudyPartnerComposer,
  type StudyPartnerComposerHandle,
} from "@/src/features/study-partner/ui/study-partner-composer";
import { ADDRESS, choose, FakeXhr, pdf, settle, tick } from "@/test/support/fake-upload";

const INTERRUPTED = "The upload was interrupted. Check your connection and try again.";
const TOO_MANY = "Too many uploads at once. Wait a few minutes and try again.";

const files = () => document.querySelector('input[type="file"]') as HTMLInputElement;
const bar = () => screen.getByRole("progressbar");
const sent = (action: typeof mocks.attach) => [...(action.mock.calls[0].at(-1) as FormData).entries()];
const progress = (request: FakeXhr, percent: number) => settle(() => request.progress(percent, 100));
const respond = async (index: number, status = 200) => {
  await settle(() => FakeXhr.all[index].respond(status));
  await tick();
};

/** Stands in for Next's redirect boundary. */
class Boundary extends Component<{ children: ReactNode }, { error: unknown }> {
  state = { error: null as unknown };
  static getDerivedStateFromError(error: unknown) {
    return { error };
  }
  render() {
    const { error } = this.state;
    return error ? <p>{String((error as { digest?: string }).digest)}</p> : this.props.children;
  }
}

/** A page that can be left the way the Next.js router leaves it. */
function Page({ children }: { children: ReactNode }) {
  const [left, setLeft] = useState(false);
  return left
    ? <p>Another page</p>
    : <><p onClick={() => startTransition(() => setLeft(true))}>Leave</p>{children}</>;
}

beforeEach(() => {
  FakeXhr.all = [];
  vi.stubGlobal("XMLHttpRequest", FakeXhr);
  let passes = 0;
  mocks.start.mockReset().mockImplementation(async () => ({ uploadId: `up-${(passes += 1)}`, url: ADDRESS }));
  mocks.addSources.mockReset().mockResolvedValue({});
  mocks.attach.mockReset().mockResolvedValue({});
  mocks.compose.mockReset().mockResolvedValue({});
  mocks.push.mockReset();
});

afterEach(() => {
  expect(document.body.innerHTML).not.toContain("secret-token");
  cleanup();
  vi.unstubAllGlobals();
});

describe("the add-source dialog", () => {
  const dialog = (sourceCount = 2) => (
    <AddSourceDialog projectId="p1" atCap={false} sourceCount={sourceCount} maxSources={50} />
  );
  const openDialog = () => fireEvent.click(screen.getByRole("button", { name: "Add a source" }));

  async function submitBatch(chosen: File[], page = dialog()) {
    render(page);
    openDialog();
    choose(files(), ...chosen);
    fireEvent.change(files());
    fireEvent.submit(files().form!);
    await tick();
  }
  const batch = (...names: string[]) => names.map((name) => pdf(name));

  it("sends a batch one after another, then the ids and names, never a file", async () => {
    mocks.addSources.mockResolvedValue({ saved: true });
    await submitBatch(batch("a.pdf", "b.pdf", "c.pdf"));
    expect(mocks.start).toHaveBeenCalledTimes(1);
    const announced = screen.getByRole("status").textContent;

    await respond(0);
    expect(mocks.start).toHaveBeenCalledTimes(2);
    await progress(FakeXhr.all[1], 45);
    expect(screen.getByText("Uploading 2 of 3… 45%")).toBeTruthy();
    expect(bar().getAttribute("aria-valuetext")).toBe("Uploading 2 of 3… 45%");
    // Not announced again for each file.
    expect(screen.getByRole("status").textContent).toBe(announced);

    await respond(1);
    let finish!: (state: object) => void;
    mocks.addSources.mockReturnValue(new Promise((resolve) => { finish = resolve; }));
    await respond(2);
    expect(screen.getByRole("status").textContent).toBe("Reading your PDF…");
    expect(sent(mocks.addSources)).toEqual([
      ["projectId", "p1"],
      ["uploadId", "up-1"], ["fileName", "a.pdf"],
      ["uploadId", "up-2"], ["fileName", "b.pdf"],
      ["uploadId", "up-3"], ["fileName", "c.pdf"],
    ]);
    await settle(() => finish({ saved: true }));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("counts nothing for a single file", async () => {
    await submitBatch(batch("a.pdf"));
    await progress(FakeXhr.all[0], 45);
    expect(screen.getByText("Uploading… 45%")).toBeTruthy();
  });

  it("carries on past a failed file and says so with the server's own result", async () => {
    mocks.addSources.mockResolvedValue({
      sourceId: "s1",
      message: "from the server",
      tally: {
        added: 1, total: 3, duplicateNames: ["c.pdf"], capped: false,
        problems: [{ name: "d.pdf", message: "This file is not a valid PDF." }],
      },
      uploads: [{ name: "a.pdf", sourceId: "s1", details: "doi" }],
    });
    await submitBatch(batch("a.pdf", "b.pdf", "c.pdf", "d.pdf"));
    await respond(0);
    await respond(1, 500);
    await respond(2);
    await respond(3);

    expect((mocks.addSources.mock.calls[0][1] as FormData).getAll("fileName")).toEqual(["a.pdf", "c.pdf", "d.pdf"]);
    expect(screen.getByRole("alert").textContent).toBe(
      `1 of 4 added. c.pdf is already a source in this project. d.pdf: This file is not a valid PDF. b.pdf: ${INTERRUPTED}`,
    );
    expect(screen.getByText("details found from its DOI")).toBeTruthy();
  });

  it("stays open when the server saved all it got but a file was never sent", async () => {
    mocks.addSources.mockResolvedValue({
      saved: true, sourceId: "s1",
      tally: { added: 1, total: 1, duplicateNames: [], problems: [], capped: false },
      uploads: [{ name: "a.pdf", sourceId: "s1", details: "doi" }],
    });
    await submitBatch([pdf("a.pdf"), pdf("notes.docx", "application/msword")]);
    await respond(0);

    expect(screen.getByRole("dialog")).toBeTruthy();
    expect(screen.getByRole("alert").textContent).toBe("1 of 2 added. notes.docx: Only PDF files can be uploaded.");
  });

  it("doesn't call the action when every file fails, names them all, and keeps them chosen", async () => {
    await submitBatch(batch("a.pdf", "b.pdf"));
    await respond(0, 500);
    await respond(1, 500);

    expect(mocks.addSources).not.toHaveBeenCalled();
    expect(screen.getByRole("status").textContent).toBe(`2 files: a.pdf, b.pdf. ${INTERRUPTED}`);
    expect(files().files).toHaveLength(2);
    expect(files().disabled).toBe(false);
  });

  it("stops asking once uploads are refused, and still names the rest", async () => {
    mocks.start.mockResolvedValueOnce({ uploadId: "up-1", url: ADDRESS }).mockResolvedValue({ message: TOO_MANY });
    mocks.addSources.mockResolvedValue({
      saved: true, tally: { added: 1, total: 1, duplicateNames: [], problems: [], capped: false },
    });
    await submitBatch(batch("a.pdf", "b.pdf", "c.pdf"));
    await respond(0);

    expect(mocks.start).toHaveBeenCalledTimes(2);
    expect(screen.getByRole("status").textContent).toBe(`1 of 3 added. 2 files: b.pdf, c.pdf. ${TOO_MANY}`);
  });

  it("names the failed files beside a refusal of the whole batch", async () => {
    mocks.addSources.mockResolvedValueOnce({ message: "That project could not be found." });
    await submitBatch(batch("a.pdf", "b.pdf"));
    await respond(0);
    await respond(1, 500);
    expect(screen.getByRole("status").textContent).toBe(`That project could not be found. b.pdf: ${INTERRUPTED}`);
  });

  it.each([
    [11, 2, "That is 11 files. Add up to 10 at a time."],
    [3, 48, "That is 3 files, and this project has room for 2 more. Remove some, or add them in smaller batches."],
  ])("refuses %i files with %i sources before asking for anything", async (count, sourceCount, message) => {
    await submitBatch(batch(...Array.from({ length: count }, (_, index) => `${index}.pdf`)), dialog(sourceCount));
    expect(screen.getByText(message)).toBeTruthy();
    expect(mocks.start).not.toHaveBeenCalled();
    expect(mocks.addSources).not.toHaveBeenCalled();
  });

  it("looks busy while the server answers a form with no file", async () => {
    let finish!: (state: object) => void;
    mocks.addSources.mockReturnValue(new Promise((resolve) => { finish = resolve; }));
    await submitBatch([]);
    const button = screen.getByRole("button", { name: /^Uploading/ }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    await settle(() => finish({ message: "Choose at least one PDF to upload." }));
    expect(screen.getByText("Choose at least one PDF to upload.")).toBeTruthy();
  });

  it("keeps the address that opened it until the upload ends, because changing it would stop the upload", async () => {
    window.history.replaceState(null, "", "/research/p1?panel=sources&upload=1");
    render(<AddSourceDialog projectId="p1" atCap={false} sourceCount={2} maxSources={50} initiallyOpen />);
    choose(files(), pdf());
    fireEvent.submit(files().form!);
    await tick();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(window.location.search).toContain("upload=1");
    await respond(0);
    expect(window.location.search).toBe("?panel=sources");
  });

  it("carries on when the dialog is closed, and shows how it went when it is opened again", async () => {
    mocks.addSources.mockResolvedValue({ message: "a.pdf: This file is not a valid PDF." });
    await submitBatch(batch("a.pdf"));
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(FakeXhr.all[0].aborted).toBe(false);
    openDialog();
    expect(bar()).toBeTruthy();
    expect(files().disabled).toBe(true);
    await respond(0);
    expect(screen.getByText("a.pdf: This file is not a valid PDF.")).toBeTruthy();
  });
});

describe("attaching a PDF to a source", () => {
  const form = <AttachScholarPdf projectId="p1" sourceId="s1" expanded />;
  async function submitOne() {
    choose(files(), pdf());
    fireEvent.submit(files().form!);
    await tick();
  }

  it("sends the id, shows how far it is, and empties the picker once it is attached", async () => {
    let finish!: (state: object) => void;
    mocks.attach.mockReturnValue(new Promise((resolve) => { finish = resolve; }));
    render(form);
    // jsdom resets a form without emptying its file picker.
    const reset = vi.fn();
    files().form!.addEventListener("reset", reset);
    await submitOne();
    await progress(FakeXhr.all[0], 45);
    expect(screen.getByText("Uploading… 45%")).toBeTruthy();
    expect((screen.getByRole("button", { name: "Attaching…" }) as HTMLButtonElement).disabled).toBe(true);
    expect(files().disabled).toBe(true);

    await respond(0);
    expect(screen.getByText("Reading your PDF…")).toBeTruthy();
    expect(sent(mocks.attach)).toEqual([
      ["projectId", "p1"], ["sourceId", "s1"], ["uploadId", "up-1"], ["fileName", "thesis.pdf"],
    ]);
    await settle(() => finish({ saved: true, message: "PDF attached." }));
    await tick();
    expect(screen.getByText("PDF attached.").getAttribute("role")).toBe("status");
    expect(reset).toHaveBeenCalledTimes(1);
  });

  it("keeps the file and says why when it can't be sent", async () => {
    render(form);
    await submitOne();
    await respond(0, 500);
    expect(screen.getByRole("alert").textContent).toBe(INTERRUPTED);
    expect(mocks.attach).not.toHaveBeenCalled();
    expect(files().files).toHaveLength(1);
  });
});

describe("the Study Partner composer", () => {
  const attached = vi.fn();
  const composer = (ref?: React.Ref<StudyPartnerComposerHandle>) => (
    <StudyPartnerComposer ref={ref} variant="immersive" returnTo="study-partner" onAttachmentChange={attached} />
  );
  const openMenu = () => fireEvent.click(screen.getByRole("button", { name: "Add a file or document" }));
  async function pick(name = "thesis.pdf") {
    choose(files(), pdf(name));
    fireEvent.change(files());
    await tick();
  }

  it("shows how far it is on the attachment card, then attaches the document", async () => {
    let finish!: (state: object) => void;
    mocks.compose.mockReturnValue(new Promise((resolve) => { finish = resolve; }));
    render(composer());
    openMenu();
    await pick();
    await progress(FakeXhr.all[0], 45);
    expect(screen.getByText("thesis.pdf")).toBeTruthy();
    expect(bar().getAttribute("aria-valuetext")).toBe("Uploading… 45%");
    expect(screen.getAllByText("Uploading… 45%").length).toBeGreaterThan(0);

    await respond(0);
    expect(bar().getAttribute("aria-valuetext")).toBe("Reading your PDF…");
    expect(sent(mocks.compose)).toEqual([["uploadId", "up-1"], ["fileName", "thesis.pdf"]]);
    await settle(() => finish({ document: { id: "d1", title: "Thesis" } }));
    expect(attached).toHaveBeenCalledWith("d1", "Thesis");
    expect(screen.queryByRole("progressbar")).toBeNull();
  });

  it("says why in the menu when it can't be sent, and takes the same file again", async () => {
    render(composer());
    openMenu();
    await pick();
    await respond(0, 500);
    expect(screen.getByRole("alert").textContent).toBe(INTERRUPTED);
    expect(mocks.compose).not.toHaveBeenCalled();
    // A picker that still held the file would not report it being chosen again.
    expect(files().value).toBe("");
    expect(screen.queryByText("thesis.pdf")).toBeNull();
  });

  it("keeps showing the file it is sending when another is dropped", async () => {
    const ref = createRef<StudyPartnerComposerHandle>();
    render(composer(ref));
    await pick("first.pdf");
    await act(async () => { ref.current!.submitFile(pdf("second.pdf")); });
    expect(screen.getByText("first.pdf")).toBeTruthy();
    expect(mocks.start).toHaveBeenCalledTimes(1);
  });
});

describe("the research landing composer", () => {
  const project = {
    id: "p1", title: "Sleep", phaseLabel: "Synthesis", sourceCount: 2, groundedCount: 2, sections: [],
  };
  const composer = <ResearchLandingComposer projects={[project]} />;
  const prompt = () => screen.getByRole("textbox", { name: "Research prompt" }) as HTMLTextAreaElement;
  const status = () => document.getElementById("research-composer-hint")!.textContent;

  async function submitWithPdf() {
    fireEvent.change(files(), { target: { files: [pdf()] } });
    fireEvent.change(prompt(), { target: { value: "Compare the methods" } });
    fireEvent.click(screen.getByRole("button", { name: "Send (Ask)" }));
    await tick();
  }

  it("shows how far it is on the attachment, then adds the source and opens the project", async () => {
    let finish!: (state: object) => void;
    mocks.addSources.mockReturnValue(new Promise((resolve) => { finish = resolve; }));
    render(composer);
    await submitWithPdf();
    expect(status()).toBe("Adding your PDF…");
    await progress(FakeXhr.all[0], 45);
    expect(screen.getByText("Uploading… 45%")).toBeTruthy();
    expect(bar().getAttribute("aria-valuenow")).toBe("45");
    expect(prompt().disabled).toBe(true);
    // The hint is a live region, so it doesn't count.
    expect(status()).toBe("Adding your PDF…");

    await respond(0);
    expect(screen.getByText("Reading your PDF…")).toBeTruthy();
    expect(prompt().disabled).toBe(true);
    expect(sent(mocks.addSources)).toEqual([["projectId", "p1"], ["uploadId", "up-1"], ["fileName", "thesis.pdf"]]);
    await settle(() => finish({ saved: true, sourceId: "s1" }));
    await tick();
    expect(mocks.push).toHaveBeenCalledTimes(1);
  });

  it("keeps the prompt and the attachment when it can't be sent", async () => {
    render(composer);
    await submitWithPdf();
    await respond(0, 500);
    expect(screen.getByRole("alert").textContent).toBe(INTERRUPTED);
    expect(prompt().value).toBe("Compare the methods");
    expect(prompt().disabled).toBe(false);
    expect(screen.getByText("thesis.pdf")).toBeTruthy();
    expect(mocks.addSources).not.toHaveBeenCalled();
    expect(mocks.push).not.toHaveBeenCalled();
  });
});

describe("Add PDF on a row", () => {
  const saved = vi.fn();
  function Rows() {
    const { uploads, upload } = useRowPdfUploads("p1", saved);
    return ["s1", "s2"].map((id) => (
      <div key={id} data-testid={id}>
        <AddPdfButton title={id} upload={uploads.get(id)} disabled={false} onFile={(file) => upload(id, id, file)} />
      </div>
    ));
  }
  const row = (id: string) => within(screen.getByTestId(id));
  const pick = async (id: string) => {
    fireEvent.change(screen.getByLabelText(`Choose a PDF for ${id}`), { target: { files: [pdf(`${id}.pdf`)] } });
    await tick();
  };

  it("sends two rows at once, each with its own percentage and result", async () => {
    saved.mockReset().mockReturnValue(null);
    mocks.attach.mockResolvedValueOnce({ saved: true, textExtracted: true }).mockResolvedValueOnce({ message: "Source not found." });
    render(<Rows />);
    await pick("s1");
    await pick("s2");
    await progress(FakeXhr.all[0], 45);
    await progress(FakeXhr.all[1], 10);
    expect(row("s1").getByText("Uploading… 45%")).toBeTruthy();
    expect(row("s2").getByText("Uploading… 10%")).toBeTruthy();
    expect(row("s1").getByRole("progressbar").getAttribute("aria-valuenow")).toBe("45");

    await respond(0);
    expect(sent(mocks.attach)).toEqual([["projectId", "p1"], ["sourceId", "s1"], ["uploadId", "up-1"]]);
    expect(saved).toHaveBeenCalledWith("s1", true);
    expect(row("s1").getByText("Add PDF")).toBeTruthy();
    expect(row("s2").getByText("Uploading… 10%")).toBeTruthy();
    await respond(1);
    expect(row("s2").getByRole("alert").textContent).toBe("Source not found.");
  });

  it("says why when it can't be sent, and sends a row only once at a time", async () => {
    render(<Rows />);
    await pick("s1");
    await pick("s1");
    expect(mocks.start).toHaveBeenCalledTimes(1);
    await respond(0, 500);
    expect(row("s1").getByRole("alert").textContent).toBe(INTERRUPTED);
    expect(mocks.attach).not.toHaveBeenCalled();
  });
});

describe("every form", () => {
  function OneRow() {
    const { uploads, upload } = useRowPdfUploads("p1", () => null);
    return <AddPdfButton title="s1" upload={uploads.get("s1")} disabled={false} onFile={(file) => upload("s1", "s1", file)} />;
  }
  const project = { id: "p1", title: "Sleep", phaseLabel: "", sourceCount: 2, groundedCount: 2, sections: [] };
  const submitForm = () => {
    choose(files(), pdf());
    fireEvent.submit(files().form!);
  };

  const forms: [string, ReactNode, () => void, typeof mocks.attach][] = [
    ["the add-source dialog", <AddSourceDialog key="1" projectId="p1" atCap={false} sourceCount={2} maxSources={50} />, () => {
      fireEvent.click(screen.getByRole("button", { name: "Add a source" }));
      submitForm();
    }, mocks.addSources],
    ["attaching to a source", <AttachScholarPdf key="2" projectId="p1" sourceId="s1" expanded />, submitForm, mocks.attach],
    ["the Study Partner composer", <StudyPartnerComposer key="3" variant="immersive" returnTo="study-partner" />, () => {
      choose(files(), pdf());
      fireEvent.change(files());
    }, mocks.compose],
    ["the landing composer", <ResearchLandingComposer key="4" projects={[project]} />, () => {
      fireEvent.change(files(), { target: { files: [pdf()] } });
      fireEvent.change(screen.getByRole("textbox", { name: "Research prompt" }), { target: { value: "Compare" } });
      fireEvent.click(screen.getByRole("button", { name: "Send (Ask)" }));
    }, mocks.addSources],
    ["a row", <OneRow key="5" />, () => {
      fireEvent.change(files(), { target: { files: [pdf()] } });
    }, mocks.attach],
  ];

  it.each(forms)("%s lets the student leave while it sends, and stops the upload", async (_name, form, begin, action) => {
    render(<Page>{form}</Page>);
    begin();
    await tick();
    await progress(FakeXhr.all[0], 45);
    await settle(() => fireEvent.click(screen.getByText("Leave")));

    expect(screen.getByText("Another page")).toBeTruthy();
    expect(FakeXhr.all[0].aborted).toBe(true);
    await tick();
    expect(action).not.toHaveBeenCalled();
  });

  it.each(forms)("%s sends a signed-out student to sign in, from either step", async (_name, form, begin, action) => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    mocks.start.mockRejectedValueOnce(getRedirectError("/sign-in", "push"));
    const { unmount } = render(<Boundary>{form}</Boundary>);
    begin();
    await tick();
    await tick();
    expect(screen.getByText(/\/sign-in/)).toBeTruthy();
    expect(action).not.toHaveBeenCalled();
    unmount();

    action.mockRejectedValueOnce(getRedirectError("/sign-in", "push"));
    render(<Boundary>{form}</Boundary>);
    begin();
    await tick();
    await respond(0);
    await tick();
    expect(screen.getByText(/\/sign-in/)).toBeTruthy();
  });
});
