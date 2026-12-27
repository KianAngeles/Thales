// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { getRedirectError } from "next/dist/client/components/redirect";
import { Component, createRef, startTransition, useState, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Every form that takes a PDF, apart from the Library's (send-pdf.test.tsx):
// the file goes to storage, and the form's action only gets the upload's id.

const mocks = vi.hoisted(() => ({
  start: vi.fn(), addSources: vi.fn(), attach: vi.fn(), compose: vi.fn(), push: vi.fn(), refresh: vi.fn(),
  replace: vi.fn(), reply: vi.fn(), fetch: vi.fn(),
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
  useRouter: () => ({ push: mocks.push, refresh: mocks.refresh, replace: mocks.replace }),
  useSearchParams: () => new URLSearchParams(window.location.search),
}));
vi.mock("@/src/features/study-partner/ui/stream", async (importActual) => ({
  ...(await importActual<typeof import("@/src/features/study-partner/ui/stream")>()),
  streamStudyPartnerMessage: mocks.reply,
}));
vi.mock("@/src/features/auth/ui/sign-in-prompt", () => ({
  useSignInPrompt: () => ({ requireAuth: () => true, promptSignIn: vi.fn() }),
}));
vi.mock("@/src/features/usage/ui/usage-context", () => ({ useUsage: () => ({ applyUsage: vi.fn() }) }));
vi.mock("@/src/features/study-partner/ui/study-partner-message-thread", () => ({ StudyPartnerMessageThread: () => null }));

import { AddSourceDialog, ProjectSourceUpload } from "@/src/features/research/ui/add-source-dialog";
import { AttachScholarPdf } from "@/src/features/research/ui/attach-scholar-pdf";
import { ResearchLandingComposer } from "@/src/features/research/ui/research-landing-composer";
import { AddPdfButton, useRowPdfUploads } from "@/src/features/research/ui/row-pdf-upload";
import {
  StudyPartnerComposer,
  type StudyPartnerComposerHandle,
} from "@/src/features/study-partner/ui/study-partner-composer";
import { StudyPartnerWorkspace } from "@/src/features/study-partner/ui/study-partner-workspace";
import { ADDRESS, choose, FakeDataTransfer, FakeXhr, pdf, settle, tick } from "@/test/support/fake-upload";

const INTERRUPTED = "The upload was interrupted. Check your connection and try again.";
const TOO_MANY = "Too many uploads at once. Wait a few minutes and try again.";

const files = () => document.querySelector('input[type="file"]') as HTMLInputElement;
const bar = () => screen.getByRole("progressbar");
const sent = (action: typeof mocks.attach) => [...(action.mock.calls[0].at(-1) as FormData).entries()];
/** The uploads the browser asked the server to close, one list for each request. */
const closed = () => mocks.fetch.mock.calls
  .filter(([url]) => url === "/api/uploads/close").map(([, init]) => JSON.parse(init.body).uploadIds);
const progress = (request: FakeXhr, percent: number) => settle(() => request.progress(percent, 100));
const respond = async (index: number, status = 200) => {
  await settle(() => FakeXhr.all[index].respond(status));
  await tick();
};

/** What the live regions on the page say now. */
const spoken = () =>
  [...document.querySelectorAll('[role="status"]')].map((region) => region.textContent).filter(Boolean);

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
  vi.stubGlobal("DataTransfer", FakeDataTransfer);
  window.history.replaceState(null, "", "/");
  let passes = 0;
  mocks.start.mockReset().mockImplementation(async () => ({ uploadId: `up-${(passes += 1)}`, url: ADDRESS }));
  mocks.addSources.mockReset().mockResolvedValue({});
  mocks.attach.mockReset().mockResolvedValue({});
  mocks.compose.mockReset().mockResolvedValue({});
  mocks.push.mockReset();
  vi.stubGlobal("fetch", mocks.fetch);
  mocks.fetch.mockReset().mockResolvedValue(new Response(null, { status: 204 }));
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

  it("keeps its result when it was opened by a link and closed during the upload", async () => {
    window.history.replaceState(null, "", "/research/p1?panel=sources&upload=1");
    const linked = () => (
      <ProjectSourceUpload archived={false} projectId="p1" atCap={false} sourceCount={2} maxSources={50} />
    );
    mocks.addSources.mockResolvedValue({
      saved: true, tally: { added: 1, total: 1, duplicateNames: [], problems: [], capped: false },
      uploads: [{ name: "a.pdf", sourceId: "s1", details: "doi" }],
    });
    const { rerender } = render(linked());
    choose(files(), pdf("a.pdf"), pdf("b.pdf"));
    fireEvent.submit(files().form!);
    await tick();
    fireEvent.keyDown(document, { key: "Escape" });
    // Next renders the new address.
    expect(window.location.search).toBe("?panel=sources");
    rerender(linked());
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(FakeXhr.all[0].aborted).toBe(false);

    await respond(0);
    await respond(1, 500);
    // The same link opens it again.
    window.history.replaceState(null, "", "/research/p1?panel=sources&upload=1");
    rerender(linked());
    expect(screen.getByRole("alert").textContent).toBe(`1 of 2 added. b.pdf: ${INTERRUPTED}`);
    expect(screen.getByText("details found from its DOI")).toBeTruthy();
  });

  it("lets the same link open it again when it was clicked while the PDF was read", async () => {
    const address = "/research/p1?panel=sources&upload=1";
    const linked = (openRequested: boolean) => (
      <AddSourceDialog projectId="p1" atCap={false} sourceCount={2} maxSources={50} openRequested={openRequested} />
    );
    let finish!: (state: object) => void;
    mocks.addSources.mockReturnValue(new Promise((resolve) => { finish = resolve; }));
    window.history.replaceState(null, "", address);
    const { rerender } = render(linked(true));
    choose(files(), pdf("a.pdf"));
    fireEvent.submit(files().form!);
    await tick();
    await respond(0);
    fireEvent.keyDown(document, { key: "Escape" });
    expect(window.location.search).toBe("?panel=sources");

    // The router waits for the upload's action, so the page never sees the
    // address change: the request stays as it was.
    window.history.replaceState(null, "", address);
    rerender(linked(true));
    await settle(() => finish({
      saved: true, tally: { added: 1, total: 1, duplicateNames: [], problems: [], capped: false },
      uploads: [{ name: "a.pdf", sourceId: "s1", details: "doi" }],
    }));
    await tick();
    expect(window.location.search).toBe("?panel=sources");

    rerender(linked(false));
    rerender(linked(true));
    expect(screen.getByText("details found from its DOI")).toBeTruthy();
  });

  it("names every file when some fail and then the connection drops", async () => {
    mocks.addSources.mockRejectedValue(new TypeError("Failed to fetch"));
    await submitBatch(batch("a.pdf", "b.pdf", "c.pdf"));
    await respond(0);
    await respond(1, 500);
    await respond(2);
    expect(screen.getByRole("status").textContent).toBe(`3 files: a.pdf, c.pdf, b.pdf. ${INTERRUPTED}`);
    expect(screen.getByRole("dialog")).toBeTruthy();
    expect(files().files).toHaveLength(3);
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

  it("says why when it can't be sent, once, and takes the same file again", async () => {
    render(composer());
    openMenu();
    await pick();
    await respond(0, 500);
    expect(screen.getByRole("alert").textContent).toBe(INTERRUPTED);
    expect(spoken()).toEqual([]);
    expect(mocks.compose).not.toHaveBeenCalled();
    // A picker that still held the file would not report it being chosen again.
    expect(files().value).toBe("");
    expect(screen.queryByText("thesis.pdf")).toBeNull();

    // Out of date once something else is chosen.
    fireEvent.click(screen.getByRole("menuitemradio", { name: /Nothing/ }));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it.each([
    ["a message is sent some other way", { sending: true }],
    ["a document is attached from the header", { groundedDocumentId: "d2", groundedDocumentTitle: "Two" }],
    ["a document is detached from the header", { groundedDocumentId: "" }],
  ])("takes the message away when %s", async (_how, change) => {
    const composing = (props: object = {}) => (
      <StudyPartnerComposer variant="immersive" returnTo="study-partner" groundedDocumentId="d1" groundedDocumentTitle="One" {...props} />
    );
    const { rerender } = render(composing());
    await pick();
    await respond(0, 500);
    expect(screen.getByRole("alert").textContent).toBe(INTERRUPTED);
    rerender(composing(change));
    expect(screen.queryByRole("alert")).toBeNull();
    // A later failure shows again.
    await pick();
    await respond(1, 500);
    expect(screen.getByRole("alert").textContent).toBe(INTERRUPTED);
    rerender(composing({ ...change, sending: false }));
    expect(screen.getByRole("alert").textContent).toBe(INTERRUPTED);
  });

  it("says why after a drop, with the menu closed", async () => {
    const ref = createRef<StudyPartnerComposerHandle>();
    render(composer(ref));
    await act(async () => { ref.current!.submitFile(pdf()); });
    await tick();
    await respond(0, 500);
    expect(screen.queryByRole("menu")).toBeNull();
    expect(screen.getByRole("alert").textContent).toBe(INTERRUPTED);
  });

  it("announces the start, the reading step and the end", async () => {
    let finish!: (state: object) => void;
    mocks.compose.mockReturnValue(new Promise((resolve) => { finish = resolve; }));
    function Host() {
      const [chosen, setChosen] = useState({ id: "", title: "" });
      return (
        <StudyPartnerComposer variant="immersive" returnTo="study-partner" groundedDocumentId={chosen.id}
          groundedDocumentTitle={chosen.title} attachmentChipVisible={Boolean(chosen.id)}
          onAttachmentChange={(id, title) => setChosen({ id, title })} />
      );
    }
    render(<Host />);
    const region = screen.getByRole("status");
    expect(region.textContent).toBe("");
    await pick();
    await progress(FakeXhr.all[0], 45);
    expect(region.textContent).toBe("Uploading your PDF.");
    await respond(0);
    expect(region.textContent).toBe("Reading your PDF…");
    await settle(() => finish({ document: { id: "d1", title: "Thesis" } }));
    expect(region.textContent).toBe("PDF attached.");
  });

  it("keeps showing the file it is sending when another is dropped", async () => {
    const ref = createRef<StudyPartnerComposerHandle>();
    render(composer(ref));
    await pick("first.pdf");
    await act(async () => { ref.current!.submitFile(pdf("second.pdf")); });
    expect(screen.getByText("first.pdf")).toBeTruthy();
    expect(mocks.start).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("alert").textContent).toBe("Wait for this upload to finish, then add the next PDF.");

    await respond(0);
    expect(screen.queryByRole("alert")).toBeNull();
  });
});

describe("the Study Partner workspace", () => {
  const session = (id: string) => ({ id, title: id, mode: "GENERAL", messages: [], document: null });
  const workspace = () => (
    <StudyPartnerWorkspace sessions={[session("s1"), session("s2")] as never} askAboutSelection={false}
      preferredProvider={"AUTO" as never}
      attachmentOptions={[{ id: "d1", title: "Thesis", origin: "CHAT_ATTACHMENT", sourceType: "PDF", resources: {} }] as never} />
  );
  const drop = async () => {
    const area = document.getElementById("study-partner-message-input")!;
    fireEvent.drop(area, { dataTransfer: { types: ["Files"], files: [pdf()] } });
    await tick();
  };
  const message = () => document.getElementById("study-partner-message-input") as HTMLTextAreaElement;

  /** Send the first message of a new chat, with a PDF on its way. */
  async function sendFirstMessage() {
    let endReply!: () => void;
    const ended = new Promise<void>((resolve) => { endReply = resolve; });
    mocks.reply.mockImplementation(async function* () {
      await ended;
      yield { type: "done", sessionId: "s1" };
    });
    const { rerender, unmount } = render(workspace());
    const go = async (address: string) => {
      window.history.replaceState(null, "", address);
      await act(async () => rerender(workspace()));
    };
    await drop();
    fireEvent.input(message(), { target: { value: "What is sleep?" } });
    expect((screen.getByRole("button", { name: "Send message" }) as HTMLButtonElement).disabled).toBe(false);
    fireEvent.submit(message().form!);
    await tick();
    return { go, endReply: async () => { await settle(endReply); await tick(); }, unmount };
  }

  beforeEach(() => {
    window.history.replaceState(null, "", "/study-partner");
    mocks.replace.mockReset();
    mocks.compose.mockResolvedValue({ document: { id: "d1", title: "Thesis" } });
  });

  it("keeps the upload when the first message gives the chat its address, and attaches it there", async () => {
    const { go, endReply } = await sendFirstMessage();
    await endReply();
    expect(mocks.replace).toHaveBeenCalledWith("/study-partner?session=s1", { scroll: false });
    await go("/study-partner?session=s1");
    expect(FakeXhr.all[0].aborted).toBe(false);
    expect(screen.getByText("thesis.pdf")).toBeTruthy();

    await respond(0);
    expect(screen.getByText("Answers come from Thesis.")).toBeTruthy();
    // The next message is grounded in it.
    fireEvent.input(message(), { target: { value: "Summarise it" } });
    fireEvent.submit(message().form!);
    await tick();
    expect(mocks.reply.mock.calls.at(-1)![0]).toMatchObject({ sessionId: "s1", documentId: "d1" });
  });

  it("doesn't attach it to another chat the student opened", async () => {
    const { go } = await sendFirstMessage();
    await go("/study-partner?session=s2");
    await tick();
    expect(screen.queryByText("thesis.pdf")).toBeNull();
    if (!FakeXhr.all[0].aborted) await respond(0);
    expect(screen.queryByText("Answers come from Thesis.")).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("doesn't carry an upload from the chat they opened back into the first one", async () => {
    const { go, endReply } = await sendFirstMessage();
    await go("/study-partner?session=s2");
    await drop();
    // The first reply ends and brings the student back.
    await endReply();
    await go("/study-partner?session=s1");
    if (!FakeXhr.all[1].aborted) await respond(1);
    expect(screen.queryByText("Answers come from Thesis.")).toBeNull();
  });

  it("doesn't attach it when another chat is opened while it is being read", async () => {
    let finish!: (state: object) => void;
    mocks.compose.mockReturnValue(new Promise((resolve) => { finish = resolve; }));
    const { go } = await sendFirstMessage();
    await respond(0);
    await go("/study-partner?session=s2");
    await settle(() => finish({ document: { id: "d1", title: "Thesis" } }));
    expect(screen.queryByText("Answers come from Thesis.")).toBeNull();
  });

  it("stops the upload when the student leaves the page", async () => {
    const { unmount } = await sendFirstMessage();
    unmount();
    expect(FakeXhr.all[0].aborted).toBe(true);
    await tick();
    expect(mocks.compose).not.toHaveBeenCalled();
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
    expect(status()).toBe("Reading your PDF…");
    expect(prompt().disabled).toBe(true);
    expect(sent(mocks.addSources)).toEqual([["projectId", "p1"], ["uploadId", "up-1"], ["fileName", "thesis.pdf"]]);
    await settle(() => finish({ saved: true, sourceId: "s1" }));
    await tick();
    expect(mocks.push).toHaveBeenCalledTimes(1);
  });

  it("says the upload was interrupted when the connection drops while it is saved", async () => {
    mocks.addSources.mockRejectedValue(new TypeError("Failed to fetch"));
    render(composer);
    await submitWithPdf();
    await respond(0);
    expect(screen.getByRole("alert").textContent).toBe(INTERRUPTED);
    expect(prompt().value).toBe("Compare the methods");
    expect(prompt().disabled).toBe(false);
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
        <AddPdfButton title={id} describedBy="private" upload={uploads.get(id)} disabled={false} onFile={(file) => upload(id, id, file)} />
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

  it("announces the start, the reading step and the end, and names the button as it reads", async () => {
    let finish!: (state: object) => void;
    mocks.attach.mockReturnValue(new Promise((resolve) => { finish = resolve; }));
    saved.mockReset().mockReturnValue(null);
    render(<Rows />);
    const region = row("s1").getByRole("status");
    expect(region.textContent).toBe("");
    await pick("s1");
    await progress(FakeXhr.all[0], 45);
    expect(region.textContent).toBe("Uploading your PDF.");
    expect(row("s1").getByRole("button", { name: "Uploading… 45%: s1" })).toBeTruthy();
    await respond(0);
    expect(region.textContent).toBe("Reading your PDF…");
    await settle(() => finish({ saved: true, textExtracted: true }));
    expect(region.textContent).toBe("PDF attached.");
  });

  it("says the upload was interrupted when the connection drops while it is attached", async () => {
    mocks.attach.mockRejectedValue(new TypeError("Failed to fetch"));
    render(<Rows />);
    await pick("s1");
    await respond(0);
    expect(row("s1").getByRole("alert").textContent).toBe(INTERRUPTED);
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
    return <AddPdfButton describedBy="private" title="s1" upload={uploads.get("s1")} disabled={false} onFile={(file) => upload("s1", "s1", file)} />;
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

  it.each(forms)("%s lets the student leave while it sends, and stops and closes the upload", async (_name, form, begin, action) => {
    render(<Page>{form}</Page>);
    begin();
    await tick();
    await progress(FakeXhr.all[0], 45);
    await settle(() => fireEvent.click(screen.getByText("Leave")));

    expect(screen.getByText("Another page")).toBeTruthy();
    expect(FakeXhr.all[0].aborted).toBe(true);
    await tick();
    expect(action).not.toHaveBeenCalled();
    expect(closed()).toEqual([["up-1"]]);
  });

  it.each(forms)("%s closes nothing when the student leaves while the PDF is read", async (_name, form, begin, action) => {
    let finish!: (state: object) => void;
    action.mockReturnValue(new Promise((resolve) => { finish = resolve; }));
    render(<Page>{form}</Page>);
    begin();
    await tick();
    await respond(0);
    expect(action).toHaveBeenCalledTimes(1);
    window.dispatchEvent(new Event("pagehide"));
    cleanup();
    await settle(() => finish({}));
    expect(closed()).toEqual([]);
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
