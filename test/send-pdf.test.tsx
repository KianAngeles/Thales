// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { getRedirectError } from "next/dist/client/components/redirect";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The browser's half of an upload: ask for a one-time address, send the file
// there, then call the form's action with the upload's id.

const mocks = vi.hoisted(() => ({ start: vi.fn(), finish: vi.fn() }));

vi.mock("@/src/features/documents/actions/pdf-upload", () => ({
  startPdfUploadAction: mocks.start,
}));
vi.mock("@/src/features/documents/actions/uploads", () => ({
  uploadPdfDocumentAction: mocks.finish,
}));

import { sendPdf, withPdfUpload } from "@/src/features/documents/ui/send-pdf";
import { UploadPdfForm } from "@/src/features/documents/ui/upload-pdf-form";

const INTERRUPTED = "The upload was interrupted. Check your connection and try again.";
const ADDRESS = "https://storage.test/upload?token=secret-token";

class FakeXhr {
  static all: FakeXhr[] = [];
  upload: { onprogress: ((event: unknown) => void) | null } = { onprogress: null };
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onabort: (() => void) | null = null;
  status = 0;
  method = "";
  url = "";
  headers: Record<string, string> = {};
  body: unknown = null;
  aborted = false;

  constructor() {
    FakeXhr.all.push(this);
  }
  open(method: string, url: string) {
    this.method = method;
    this.url = url;
  }
  setRequestHeader(name: string, value: string) {
    this.headers[name.toLowerCase()] = value;
  }
  send(body: unknown) {
    this.body = body;
  }
  abort() {
    this.aborted = true;
    this.onabort?.();
  }
  progress(loaded: number, total: number) {
    this.upload.onprogress?.({ lengthComputable: true, loaded, total });
  }
  respond(status: number) {
    this.status = status;
    this.onload?.();
  }
}

const pdf = (name = "thesis.pdf", type = "application/pdf") =>
  new File(["%PDF-1.7"], name, { type });

const tick = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
const settle = (work: () => void) => act(async () => { work(); });

/** The one listener that asks before the page is left, if it is there. */
function asksBeforeLeaving() {
  const event = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(event);
  return event.defaultPrevented;
}

beforeEach(() => {
  FakeXhr.all = [];
  vi.stubGlobal("XMLHttpRequest", FakeXhr);
  mocks.start.mockReset().mockResolvedValue({ uploadId: "up-1", url: ADDRESS });
  mocks.finish.mockReset().mockResolvedValue({});
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("sendPdf", () => {
  it("refuses a wrong type or size before any request", async () => {
    const big = pdf();
    Object.defineProperty(big, "size", { value: 20 * 1024 * 1024 + 1 });

    expect(await sendPdf(pdf("notes.docx", "application/msword"))).toEqual({
      message: "Only PDF files can be uploaded.",
    });
    expect(await sendPdf(big)).toEqual({ message: "Keep the PDF under 20 MB." });
    expect(mocks.start).not.toHaveBeenCalled();
    expect(FakeXhr.all).toHaveLength(0);
  });

  it("sends one PUT and reports whole percentages that never go down, then reading", async () => {
    const steps: unknown[] = [];
    const file = pdf();
    const sent = sendPdf(file, { onStep: (step) => steps.push(step) });
    await tick();

    expect(mocks.start).toHaveBeenCalledWith({ name: "thesis.pdf", size: file.size });
    const [request] = FakeXhr.all;
    expect(request).toMatchObject({
      method: "PUT",
      url: ADDRESS,
      headers: { "content-type": "application/pdf" },
      body: file,
    });

    request.progress(456, 1000);
    request.progress(300, 1000);
    request.progress(999, 1000);
    request.progress(1000, 1000);
    expect(steps).toEqual([0, 45, 99, 100].map((percent) => ({ phase: "sending", percent })));

    request.respond(200);
    expect(await sent).toEqual({ uploadId: "up-1" });
    expect(steps.at(-1)).toEqual({ phase: "reading" });
    expect(FakeXhr.all).toHaveLength(1);
  });

  it("adds .pdf to the name of a PDF that lacks it", async () => {
    void sendPdf(pdf("Scan 12"));
    await tick();
    expect(mocks.start).toHaveBeenCalledWith(expect.objectContaining({ name: "Scan 12.pdf" }));
  });

  it("always sends application/pdf, whatever the file says", async () => {
    void sendPdf(pdf("thesis.PDF", "application/octet-stream"));
    await tick();
    expect(mocks.start).toHaveBeenCalledWith(expect.objectContaining({ name: "thesis.PDF" }));
    expect(FakeXhr.all[0].headers).toEqual({ "content-type": "application/pdf" });
  });

  it.each([
    ["a network error", (request: FakeXhr) => request.onerror?.()],
    ["a refused PUT", (request: FakeXhr) => request.respond(400)],
  ])("says the upload was interrupted after %s", async (_name, end) => {
    const steps: unknown[] = [];
    const sent = sendPdf(pdf(), { onStep: (step) => steps.push(step) });
    await tick();
    end(FakeXhr.all[0]);

    expect(await sent).toEqual({ message: INTERRUPTED });
    expect(steps).not.toContainEqual({ phase: "reading" });
  });

  it("stops the request when it is aborted", async () => {
    const controller = new AbortController();
    const sent = sendPdf(pdf(), { signal: controller.signal });
    await tick();
    controller.abort();

    expect(await sent).toEqual({ message: INTERRUPTED });
    expect(FakeXhr.all[0].aborted).toBe(true);
  });

  it("sends nothing when it is aborted while it waits for the address", async () => {
    const controller = new AbortController();
    const sent = sendPdf(pdf(), { signal: controller.signal });
    controller.abort();

    expect(await sent).toEqual({ message: INTERRUPTED });
    expect(FakeXhr.all).toHaveLength(0);

    // And doesn't ask for another address.
    await sendPdf(pdf(), { signal: controller.signal });
    expect(mocks.start).toHaveBeenCalledTimes(1);
  });

  it("shows the server's refusal as it is, and a thrown error as an interruption", async () => {
    mocks.start.mockResolvedValueOnce({ message: "You're out of space." });
    expect(await sendPdf(pdf())).toEqual({ message: "You're out of space." });

    mocks.start.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    expect(await sendPdf(pdf())).toEqual({ message: INTERRUPTED });
    expect(FakeXhr.all).toHaveLength(0);
  });

  it("lets a redirect to sign-in through", async () => {
    const redirect = getRedirectError("/sign-in", "push");
    mocks.start.mockRejectedValueOnce(redirect);
    await expect(sendPdf(pdf())).rejects.toBe(redirect);
  });

  it("asks before leaving only while it sends", async () => {
    expect(asksBeforeLeaving()).toBe(false);

    for (const status of [200, 400]) {
      FakeXhr.all = [];
      const sent = sendPdf(pdf());
      await tick();
      expect(asksBeforeLeaving()).toBe(true);
      FakeXhr.all[0].respond(status);
      await sent;
      expect(asksBeforeLeaving()).toBe(false);
    }
  });
});

describe("withPdfUpload", () => {
  function formWith(...files: File[]) {
    const form = new FormData();
    form.set("title", "My thesis");
    form.set("collectionId", "c1");
    files.forEach((file) => form.append("file", file));
    return form;
  }

  it("calls the action with the upload's id and the file's name, never the file", async () => {
    const action = vi.fn(async (state: { message?: string }, form: FormData) => {
      void state;
      void form;
      return { message: "from the action" } as { message?: string };
    });
    const result = withPdfUpload(action)({}, formWith(pdf()));
    await tick();
    FakeXhr.all[0].respond(200);

    expect(await result).toEqual({ message: "from the action" });
    expect([...action.mock.calls[0][1].entries()]).toEqual([
      ["title", "My thesis"],
      ["collectionId", "c1"],
      ["uploadId", "up-1"],
      ["fileName", "thesis.pdf"],
    ]);
  });

  it("sends files one after another, in order", async () => {
    mocks.start
      .mockResolvedValueOnce({ uploadId: "up-1", url: ADDRESS })
      .mockResolvedValueOnce({ uploadId: "up-2", url: ADDRESS });
    const action = vi.fn(async (state: { message?: string }, form: FormData) => {
      void form;
      return state;
    });
    const steps: unknown[] = [];
    const result = withPdfUpload(action, (step, index, count) =>
      steps.push([step.phase, index, count]),
    )({}, formWith(pdf("a.pdf"), pdf("b.pdf")));
    await tick();
    expect(mocks.start).toHaveBeenCalledTimes(1);

    FakeXhr.all[0].respond(200);
    await tick();
    expect(mocks.start).toHaveBeenCalledTimes(2);
    FakeXhr.all[1].respond(200);
    await result;

    const form = action.mock.calls[0][1];
    expect(form.getAll("uploadId")).toEqual(["up-1", "up-2"]);
    expect(form.getAll("fileName")).toEqual(["a.pdf", "b.pdf"]);
    expect(steps).toEqual([
      ["sending", 0, 2],
      ["reading", 0, 2],
      ["sending", 1, 2],
      ["reading", 1, 2],
    ]);
  });

  it("doesn't call the action when a file can't be sent", async () => {
    const action = vi.fn();
    const result = withPdfUpload(action)({}, formWith(pdf()));
    await tick();
    FakeXhr.all[0].onerror?.();

    expect(await result).toEqual({ message: INTERRUPTED });
    expect(action).not.toHaveBeenCalled();
  });

  it("lets the action redirect, and calls any other throw an interruption", async () => {
    const redirect = getRedirectError("/documents/d1", "push");
    const action = vi.fn().mockRejectedValueOnce(redirect).mockRejectedValueOnce(new TypeError("Failed to fetch"));
    const run = withPdfUpload(action);

    const first = run({}, formWith(pdf()));
    const redirected = expect(first).rejects.toBe(redirect);
    await tick();
    FakeXhr.all[0].respond(200);
    await redirected;

    const second = run({}, formWith(pdf()));
    await tick();
    FakeXhr.all[1].respond(200);
    expect(await second).toEqual({ message: INTERRUPTED });
  });
});

describe("the Library form", () => {
  const field = (name: string) =>
    document.querySelector(`[name="${name}"]`) as HTMLInputElement;
  const button = () => screen.getByRole("button") as HTMLButtonElement;
  const status = () => screen.getByRole("status").textContent;

  /** The real form, filled in the way a student would. */
  function fillIn() {
    const view = render(
      <UploadPdfForm collections={[{ id: "c1", name: "Biology" }] as never} />,
    );
    fireEvent.change(field("title"), { target: { value: "My thesis" } });
    fireEvent.change(field("collectionId"), { target: { value: "c1" } });
    choose(field("file"), pdf());
    return view;
  }

  /** jsdom has no file dialog and no DataTransfer, so the list is filled from inside. */
  function choose(input: HTMLInputElement, file: File) {
    const inside = (object: object) =>
      (object as Record<symbol, unknown>)[
        Object.getOwnPropertySymbols(object).find((key) => key.description?.includes("impl"))!
      ];
    (inside(input.files!) as unknown[]).push(inside(file));
    expect(input.files).toHaveLength(1);
  }

  const submit = async () => {
    fireEvent.submit(field("title").form!);
    await tick();
  };

  function expectFormKept() {
    expect(field("title").value).toBe("My thesis");
    expect(field("collectionId").value).toBe("c1");
    expect(field("file").files).toHaveLength(1);
    expect(button().disabled).toBe(false);
    expect(screen.queryByRole("progressbar")).toBeNull();
  }

  it("shows the percentage, then the reading step, with the button disabled throughout", async () => {
    let finish!: (state: object) => void;
    mocks.finish.mockReturnValue(new Promise((resolve) => { finish = resolve; }));
    fillIn();
    expect(status()).toBe("");
    await submit();

    expect(screen.getByText("Uploading… 0%")).toBeTruthy();
    expect(button().disabled).toBe(true);
    const announced = status();
    expect(announced).toBe("Uploading your PDF.");

    await settle(() => FakeXhr.all[0].progress(45, 100));
    const bar = screen.getByRole("progressbar", { name: "PDF upload" });
    expect(screen.getByText("Uploading… 45%")).toBeTruthy();
    expect(bar.getAttribute("aria-valuenow")).toBe("45");
    expect(bar.getAttribute("aria-valuemin")).toBe("0");
    expect(bar.getAttribute("aria-valuemax")).toBe("100");
    expect(bar.getAttribute("aria-valuetext")).toBe("Uploading… 45%");
    expect(button().disabled).toBe(true);
    // Not announced again for each percent.
    expect(status()).toBe(announced);

    await settle(() => FakeXhr.all[0].respond(200));
    expect(screen.getByText("Reading your PDF…")).toBeTruthy();
    expect(status()).toBe("Reading your PDF…");
    expect(button().disabled).toBe(true);
    const form = mocks.finish.mock.calls[0][1] as FormData;
    expect(form.has("file")).toBe(false);
    expect(form.get("uploadId")).toBe("up-1");

    await settle(() => finish({ message: "Something went wrong." }));
    expect(status()).toBe("Something went wrong.");
    expectFormKept();
  });

  it("keeps everything filled in when sending fails, and can try again", async () => {
    fillIn();
    await submit();
    await settle(() => FakeXhr.all[0].onerror?.());

    expect(status()).toBe(INTERRUPTED);
    expect(mocks.finish).not.toHaveBeenCalled();
    expectFormKept();
    expect(document.body.innerHTML).not.toContain("secret-token");

    await submit();
    expect(FakeXhr.all).toHaveLength(2);
    expect(status()).toBe("Uploading your PDF.");
  });

  it("keeps everything filled in when the server refuses the file, and announces why", async () => {
    mocks.finish.mockResolvedValue({ fieldErrors: { file: "This file is not a valid PDF." } });
    fillIn();
    await submit();
    await settle(() => FakeXhr.all[0].respond(200));

    expect(screen.getByRole("alert").textContent).toBe("This file is not a valid PDF.");
    expectFormKept();

    // Gone during the next try, so the same reason is announced again.
    await submit();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("doesn't start twice on a double submit", async () => {
    fillIn();
    fireEvent.submit(field("title").form!);
    fireEvent.submit(field("title").form!);
    await tick();
    await submit();
    expect(mocks.start).toHaveBeenCalledTimes(1);

    await settle(() => FakeXhr.all[0].onerror?.());
    expect(mocks.start).toHaveBeenCalledTimes(1);
  });

  it("stops sending when the form goes away", async () => {
    const view = fillIn();
    await submit();
    expect(asksBeforeLeaving()).toBe(true);

    view.unmount();
    await tick();
    expect(FakeXhr.all[0].aborted).toBe(true);
    expect(asksBeforeLeaving()).toBe(false);
    expect(mocks.finish).not.toHaveBeenCalled();
  });
});
