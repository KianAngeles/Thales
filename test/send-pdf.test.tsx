// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { Component, startTransition, useState, type ReactNode } from "react";
import { getRedirectError } from "next/dist/client/components/redirect";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The browser's half of an upload: ask for a one-time address, send the file
// there, then call the form's action with the upload's id.

const mocks = vi.hoisted(() => ({ start: vi.fn(), finish: vi.fn(), fetch: vi.fn() }));

vi.mock("@/src/features/documents/actions/pdf-upload", () => ({
  startPdfUploadAction: mocks.start,
}));
vi.mock("@/src/features/documents/actions/uploads", () => ({
  uploadPdfDocumentAction: mocks.finish,
}));

import {
  DocumentsUploadHandlerProvider,
  useDocumentsUploadHandlerRef,
} from "@/src/features/documents/ui/documents-upload-context";
import { sendFormPdfs, sendPdf } from "@/src/features/documents/ui/send-pdf";
import { UploadPdfForm } from "@/src/features/documents/ui/upload-pdf-form";
import { ADDRESS, choose, FakeDataTransfer, FakeXhr, pdf, settle, tick } from "@/test/support/fake-upload";

const INTERRUPTED = "The upload was interrupted. Check your connection and try again.";

/** The one listener that asks before the page is left, if it is there. */
function asksBeforeLeaving() {
  const event = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(event);
  return event.defaultPrevented;
}

/** The uploads the browser asked the server to close, one list for each request. */
const closed = () => mocks.fetch.mock.calls.map(([, init]) => (JSON.parse(init.body) as { uploadIds: string[] }).uploadIds);
const leavePage = () => window.dispatchEvent(new Event("pagehide"));

beforeEach(() => {
  FakeXhr.all = [];
  vi.stubGlobal("XMLHttpRequest", FakeXhr);
  vi.stubGlobal("fetch", mocks.fetch);
  mocks.fetch.mockReset().mockResolvedValue(new Response(null, { status: 204 }));
  mocks.start.mockReset().mockResolvedValue({ uploadId: "up-1", url: ADDRESS });
  mocks.finish.mockReset().mockResolvedValue({});
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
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
    const sent = sendPdf(pdf("Scan 12"));
    await tick();
    FakeXhr.all[0].respond(200);
    await sent;
    expect(mocks.start).toHaveBeenCalledWith(expect.objectContaining({ name: "Scan 12.pdf" }));
  });

  it("always sends application/pdf, whatever the file says", async () => {
    const sent = sendPdf(pdf("thesis.PDF", "application/octet-stream"));
    await tick();
    FakeXhr.all[0].respond(200);
    await sent;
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

  it("still asks before leaving when another upload on the page has ended", async () => {
    const first = sendPdf(pdf());
    const second = sendPdf(pdf());
    await tick();
    FakeXhr.all[0].respond(200);
    await first;
    expect(asksBeforeLeaving()).toBe(true);
    FakeXhr.all[1].respond(200);
    await second;
    expect(asksBeforeLeaving()).toBe(false);
  });

  it("stops asking at once when it is aborted while it waits for the address", async () => {
    mocks.start.mockReturnValue(new Promise(() => {}));
    const controller = new AbortController();
    void sendPdf(pdf(), { signal: controller.signal });
    expect(asksBeforeLeaving()).toBe(true);
    controller.abort();
    expect(asksBeforeLeaving()).toBe(false);
  });

  it("gives up when nothing has moved for 60 seconds", async () => {
    vi.useFakeTimers();
    const sent = sendPdf(pdf());
    await vi.advanceTimersByTimeAsync(0);
    const [request] = FakeXhr.all;

    // Each sign of progress starts the wait again, even within one percent.
    await vi.advanceTimersByTimeAsync(59_000);
    request.progress(1, 1000);
    await vi.advanceTimersByTimeAsync(59_000);
    request.progress(2, 1000);
    await vi.advanceTimersByTimeAsync(59_999);
    expect(request.aborted).toBe(false);

    await vi.advanceTimersByTimeAsync(1);
    expect(request.aborted).toBe(true);
    expect(await sent).toEqual({ message: INTERRUPTED });
  });

  it("gives up when the address hasn't come after 60 seconds", async () => {
    vi.useFakeTimers();
    mocks.start.mockReturnValue(new Promise(() => {}));
    const sent = sendPdf(pdf());
    let ended = false;
    void sent.then(() => { ended = true; });
    await vi.advanceTimersByTimeAsync(59_999);
    expect(ended).toBe(false);

    await vi.advanceTimersByTimeAsync(1);
    expect(await sent).toMatchObject({ message: INTERRUPTED });
    expect(asksBeforeLeaving()).toBe(false);
    expect(FakeXhr.all).toHaveLength(0);
  });

  it("gives storage a full 60 seconds to answer after the last byte", async () => {
    vi.useFakeTimers();
    const sent = sendPdf(pdf());
    await vi.advanceTimersByTimeAsync(0);
    const [request] = FakeXhr.all;

    await vi.advanceTimersByTimeAsync(50_000);
    request.progress(1000, 1000);
    await vi.advanceTimersByTimeAsync(59_000);
    request.respond(200);
    expect(await sent).toEqual({ uploadId: "up-1" });

    await vi.advanceTimersByTimeAsync(120_000);
    expect(request.aborted).toBe(false);
  });
});

describe("sendFormPdfs", () => {
  function formWith(...files: File[]) {
    const form = new FormData();
    form.set("title", "My thesis");
    form.set("collectionId", "c1");
    files.forEach((file) => form.append("file", file));
    return form;
  }

  it("gives back the form with the upload's id and the file's name, never the file", async () => {
    const result = sendFormPdfs(formWith(pdf()));
    await tick();
    FakeXhr.all[0].respond(200);

    expect([...((await result) as { form: FormData }).form.entries()]).toEqual([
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
    const steps: unknown[] = [];
    const result = sendFormPdfs(formWith(pdf("a.pdf"), pdf("b.pdf")), {
      onStep: (step, index, count) => steps.push([step.phase, index, count]),
    });
    await tick();
    expect(mocks.start).toHaveBeenCalledTimes(1);

    FakeXhr.all[0].respond(200);
    await tick();
    expect(mocks.start).toHaveBeenCalledTimes(2);
    FakeXhr.all[1].respond(200);

    const { form } = (await result) as { form: FormData };
    expect(form.getAll("uploadId")).toEqual(["up-1", "up-2"]);
    expect(form.getAll("fileName")).toEqual(["a.pdf", "b.pdf"]);
    expect(steps).toEqual([
      ["sending", 0, 2],
      ["reading", 0, 2],
      ["sending", 1, 2],
      ["reading", 1, 2],
    ]);
  });

  it("carries on past a file that can't be sent, and says which one and why", async () => {
    mocks.start
      .mockResolvedValueOnce({ uploadId: "up-1", url: ADDRESS })
      .mockResolvedValueOnce({ uploadId: "up-2", url: ADDRESS })
      .mockResolvedValueOnce({ uploadId: "up-3", url: ADDRESS });
    const result = sendFormPdfs(formWith(pdf("a.pdf"), pdf("b.pdf"), pdf("notes.docx", "application/msword"), pdf("d.pdf")));
    await tick();
    FakeXhr.all[0].respond(200);
    await tick();
    FakeXhr.all[1].onerror?.();
    await tick();
    FakeXhr.all[2].respond(200);

    const { form, failed } = await result;
    expect(form.getAll("uploadId")).toEqual(["up-1", "up-3"]);
    expect(form.getAll("fileName")).toEqual(["a.pdf", "d.pdf"]);
    expect(failed).toEqual([
      { name: "b.pdf", message: INTERRUPTED },
      { name: "notes.docx", message: "Only PDF files can be uploaded." },
    ]);
  });

  it.each([
    "You have too many uploads in progress. Wait for one to finish, then try again.",
    "Too many uploads at once. Wait a few minutes and try again.",
    "Your storage is full (100 MB). Delete a PDF you no longer need, then try again.",
    "Uploads aren't available right now. Please try again later.",
  ])("stops when the rest would fail the same way: %s", async (message) => {
    mocks.start.mockResolvedValueOnce({ uploadId: "up-1", url: ADDRESS }).mockResolvedValue({ message });
    const result = sendFormPdfs(formWith(pdf("a.pdf"), pdf("b.pdf"), pdf("c.pdf")));
    await tick();
    FakeXhr.all[0].respond(200);

    const { form, failed } = await result;
    expect(form.getAll("uploadId")).toEqual(["up-1"]);
    expect(failed).toEqual([{ name: "b.pdf", message }, { name: "c.pdf", message }]);
    expect(mocks.start).toHaveBeenCalledTimes(2);
  });

  it("stops when it is aborted, or when the address doesn't come", async () => {
    const controller = new AbortController();
    const aborted = sendFormPdfs(formWith(pdf("a.pdf"), pdf("b.pdf")), { signal: controller.signal });
    await tick();
    controller.abort();
    expect((await aborted).failed).toHaveLength(2);
    expect(mocks.start).toHaveBeenCalledTimes(1);

    vi.useFakeTimers();
    mocks.start.mockClear().mockReturnValue(new Promise(() => {}));
    const hung = sendFormPdfs(formWith(pdf("a.pdf"), pdf("b.pdf")));
    await vi.advanceTimersByTimeAsync(60_000);
    expect((await hung).failed).toHaveLength(2);
    expect(mocks.start).toHaveBeenCalledTimes(1);
  });
});

describe("closing an upload that won't be finished", () => {
  const formOf = (...names: string[]) => {
    const form = new FormData();
    names.forEach((name) => form.append("file", pdf(name)));
    return form;
  };
  beforeEach(() => {
    let passes = 0;
    mocks.start.mockImplementation(async () => ({ uploadId: `up-${(passes += 1)}`, url: ADDRESS }));
  });

  it("tells the server once, in a request that outlives the page and holds only the id", async () => {
    const sent = sendPdf(pdf());
    await tick();
    FakeXhr.all[0].onerror?.();
    await sent;
    expect(mocks.fetch).toHaveBeenCalledExactlyOnceWith("/api/uploads/close", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ uploadIds: ["up-1"] }),
      keepalive: true,
    });
  });

  it("closes a refused send, and never one that arrived", async () => {
    const refused = sendPdf(pdf());
    await tick();
    FakeXhr.all[0].respond(400);
    await refused;
    const arrived = sendPdf(pdf());
    await tick();
    FakeXhr.all[1].respond(200);
    await arrived;
    leavePage();
    expect(closed()).toEqual([["up-1"]]);
  });

  it("closes a send that stalls", async () => {
    vi.useFakeTimers();
    const sent = sendPdf(pdf());
    await vi.advanceTimersByTimeAsync(60_000);
    await sent;
    expect(closed()).toEqual([["up-1"]]);
  });

  it("closes a send that is aborted, once", async () => {
    const controller = new AbortController();
    const sent = sendPdf(pdf(), { signal: controller.signal });
    await tick();
    controller.abort();
    await sent;
    leavePage();
    expect(closed()).toEqual([["up-1"]]);
  });

  it("closes an upload whose address arrives after an abort", async () => {
    let arrive!: (pass: object) => void;
    mocks.start.mockReturnValue(new Promise((resolve) => { arrive = resolve; }));
    const controller = new AbortController();
    const sent = sendPdf(pdf(), { signal: controller.signal });
    controller.abort();
    expect(closed()).toEqual([]);
    arrive({ uploadId: "late", url: ADDRESS });
    await sent;
    expect(closed()).toEqual([["late"]]);
    expect(FakeXhr.all).toHaveLength(0);
  });

  it("closes an upload whose address arrives after the 60-second limit", async () => {
    vi.useFakeTimers();
    let arrive!: (pass: object) => void;
    mocks.start.mockReturnValue(new Promise((resolve) => { arrive = resolve; }));
    const sent = sendPdf(pdf());
    await vi.advanceTimersByTimeAsync(60_000);
    expect(await sent).toMatchObject({ message: INTERRUPTED });
    arrive({ uploadId: "late", url: ADDRESS });
    await vi.advanceTimersByTimeAsync(0);
    expect(closed()).toEqual([["late"]]);
  });

  it("has nothing to close when a late answer is a refusal or an error", async () => {
    vi.useFakeTimers();
    for (const late of [() => Promise.resolve({ message: "No." }), () => Promise.reject(new Error("offline"))]) {
      let answer!: () => void;
      mocks.start.mockReturnValue(new Promise((resolve) => { answer = () => resolve(late()); }));
      const sent = sendPdf(pdf());
      await vi.advanceTimersByTimeAsync(60_000);
      await sent;
      answer();
      await vi.advanceTimersByTimeAsync(0);
    }
    expect(closed()).toEqual([]);
  });

  it("closes when the page goes away during sending", async () => {
    const sent = sendPdf(pdf());
    await tick();
    leavePage();
    expect(closed()).toEqual([["up-1"]]);
    FakeXhr.all[0].abort();
    await sent;
    expect(closed()).toHaveLength(1);
  });

  // The back/forward cache: `pagehide` came, but the page is shown again later.
  it("ends as usual when the page comes back and the send goes through, without closing again", async () => {
    const sent = sendPdf(pdf());
    await tick();
    leavePage();
    FakeXhr.all[0].respond(200);
    // The id is closed, so the server refuses to finish it.
    expect(await sent).toEqual({ uploadId: "up-1" });
    leavePage();
    expect(closed()).toEqual([["up-1"]]);
  });

  it("carries on with a batch when the page comes back, and closes each file at most once", async () => {
    const result = sendFormPdfs(formOf("a.pdf", "b.pdf", "c.pdf", "d.pdf"));
    await tick();
    FakeXhr.all[0].respond(200);
    await tick();
    leavePage();
    FakeXhr.all[1].onerror?.();
    await tick();
    FakeXhr.all[2].respond(200);
    await tick();
    leavePage();
    FakeXhr.all[3].respond(200);
    const { form, failed } = await result;
    expect(form.getAll("uploadId")).toEqual(["up-1", "up-3", "up-4"]);
    expect(failed).toEqual([{ name: "b.pdf", message: INTERRUPTED }]);
    expect(closed()).toEqual([["up-1", "up-2"], ["up-3", "up-4"]]);
  });

  it.each([["the page goes away", false], ["the form goes away", true]])(
    "closes every file of a batch when %s, those already sent included", async (_how, aborts) => {
      const controller = new AbortController();
      const result = sendFormPdfs(formOf("a.pdf", "b.pdf", "c.pdf"), { signal: controller.signal });
      await tick();
      FakeXhr.all[0].respond(200);
      await tick();
      if (aborts) controller.abort();
      else leavePage();
      expect(closed()).toEqual([["up-1", "up-2"]]);
      controller.abort();
      await result;
      expect(closed()).toHaveLength(1);
    });

  it("closes the files already sent at once when the next address is still awaited", async () => {
    const controller = new AbortController();
    let arrive!: (pass: object) => void;
    mocks.start.mockResolvedValueOnce({ uploadId: "up-1", url: ADDRESS })
      .mockReturnValueOnce(new Promise((resolve) => { arrive = resolve; }));
    const result = sendFormPdfs(formOf("a.pdf", "b.pdf"), { signal: controller.signal });
    await tick();
    FakeXhr.all[0].respond(200);
    await tick();
    controller.abort();
    expect(closed()).toEqual([["up-1"]]);
    arrive({ uploadId: "late", url: ADDRESS });
    await result;
    expect(closed()).toEqual([["up-1"], ["late"]]);
  });

  it("closes only the failed file of a batch that carries on", async () => {
    const result = sendFormPdfs(formOf("a.pdf", "b.pdf"));
    await tick();
    FakeXhr.all[0].onerror?.();
    await tick();
    FakeXhr.all[1].respond(200);
    expect((await result).form.getAll("uploadId")).toEqual(["up-2"]);
    leavePage();
    expect(closed()).toEqual([["up-1"]]);
  });

  it("closes the files already sent when the student has to sign in again", async () => {
    const redirect = getRedirectError("/sign-in", "push");
    mocks.start.mockResolvedValueOnce({ uploadId: "up-1", url: ADDRESS }).mockRejectedValueOnce(redirect);
    const result = sendFormPdfs(formOf("a.pdf", "b.pdf"));
    const thrown = expect(result).rejects.toBe(redirect);
    await tick();
    FakeXhr.all[0].respond(200);
    await thrown;
    expect(closed()).toEqual([["up-1"]]);
  });

  it.each([
    ["fails", () => Promise.reject(new TypeError("Failed to fetch"))],
    ["throws", () => { throw new Error("blocked"); }],
    ["never answers", () => new Promise(() => {})],
  ])("says the same, without waiting, when closing %s", async (_how, answer) => {
    mocks.fetch.mockImplementation(answer);
    const sent = sendPdf(pdf());
    await tick();
    FakeXhr.all[0].onerror?.();
    expect(await sent).toEqual({ message: INTERRUPTED });
  });
});

describe("the Library form", () => {
  const field = (name: string) =>
    document.querySelector(`[name="${name}"]`) as HTMLInputElement;
  const button = () => screen.getByRole("button") as HTMLButtonElement;
  const status = () => screen.getByRole("status").textContent;

  const libraryForm = <UploadPdfForm collections={[{ id: "c1", name: "Biology" }] as never} />;

  /** The real form, filled in the way a student would. */
  function fillIn(page: ReactNode = libraryForm) {
    const view = render(page);
    fireEvent.change(field("title"), { target: { value: "My thesis" } });
    fireEvent.change(field("collectionId"), { target: { value: "c1" } });
    choose(field("file"), pdf());
    return view;
  }

  const submit = async () => {
    fireEvent.submit(field("title").form!);
    await tick();
  };

  function expectFormKept() {
    expect(field("title").value).toBe("My thesis");
    expect(field("collectionId").value).toBe("c1");
    expect(field("file").files).toHaveLength(1);
    expect(field("file").disabled).toBe(false);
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
    expect([...form.entries()]).toEqual([
      ["title", "My thesis"],
      ["collectionId", "c1"],
      ["uploadId", "up-1"],
      ["fileName", "thesis.pdf"],
    ]);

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

  it("doesn't look idle while the server answers a form with no file", async () => {
    let finish!: (state: object) => void;
    mocks.finish.mockReturnValue(new Promise((resolve) => { finish = resolve; }));
    render(libraryForm);
    await submit();
    expect(button().disabled).toBe(true);
    expect(mocks.start).not.toHaveBeenCalled();

    await settle(() => finish({ fieldErrors: { file: "Choose a PDF file to upload." } }));
    expect(screen.getByRole("alert").textContent).toBe("Choose a PDF file to upload.");
    expect(button().disabled).toBe(false);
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

  it("closes nothing once the server has the upload: leaving during the reading, or a dropped connection", async () => {
    let drop!: (error: Error) => void;
    mocks.finish.mockReturnValue(new Promise((_, reject) => { drop = reject; }));
    const view = fillIn();
    await submit();
    await settle(() => FakeXhr.all[0].respond(200));
    expect(screen.getByText("Reading your PDF…")).toBeTruthy();

    leavePage();
    view.unmount();
    await settle(() => drop(new TypeError("Failed to fetch")));
    expect(closed()).toEqual([]);
  });

  it("shows the server's interrupted message when the page comes back after its upload was closed", async () => {
    mocks.finish.mockResolvedValue({ message: INTERRUPTED });
    fillIn();
    await submit();
    leavePage();
    await settle(() => FakeXhr.all[0].respond(200));
    await tick();
    expect(closed()).toEqual([["up-1"]]);
    expect(status()).toBe(INTERRUPTED);
    expectFormKept();
  });

  it("never enables the button between sending and the server's answer", async () => {
    let finish!: (state: object) => void;
    mocks.finish.mockReturnValue(new Promise((resolve) => { finish = resolve; }));
    fillIn();
    await submit();
    const changes: MutationRecord[] = [];
    const watcher = new MutationObserver((records) => changes.push(...records));
    watcher.observe(button(), { attributes: true, attributeFilter: ["disabled"] });

    FakeXhr.all[0].respond(200);
    await tick();
    expect(mocks.finish).toHaveBeenCalledTimes(1);
    expect(changes).toHaveLength(0);
    expect(button().disabled).toBe(true);

    await settle(() => finish({}));
    watcher.disconnect();
    expectFormKept();
  });

  it("lets the student go to another page while it sends, and stops the upload", async () => {
    function Pages() {
      const [left, setLeft] = useState(false);
      // The way the Next.js router shows a new page.
      const leave = () => startTransition(() => setLeft(true));
      return left ? <p>Another page</p> : <><p onClick={leave}>Leave</p>{libraryForm}</>;
    }
    fillIn(<Pages />);
    await submit();
    await settle(() => FakeXhr.all[0].progress(45, 100));
    await settle(() => fireEvent.click(screen.getByText("Leave")));

    expect(screen.getByText("Another page")).toBeTruthy();
    expect(FakeXhr.all[0].aborted).toBe(true);
    await tick();
    expect(mocks.finish).not.toHaveBeenCalled();
  });

  describe("redirects", () => {
    /** Stands in for Next's redirect boundary: it sees what the form throws while rendering. */
    class Boundary extends Component<{ children: ReactNode }, { error: unknown }> {
      state = { error: null as unknown };
      static getDerivedStateFromError(error: unknown) {
        return { error };
      }
      render() {
        const { error } = this.state;
        return error ? <p>{(error as { digest?: string }).digest}</p> : this.props.children;
      }
    }

    beforeEach(() => {
      vi.spyOn(console, "error").mockImplementation(() => {});
    });

    it("reaches the page when asking for the address sends the student to sign in", async () => {
      mocks.start.mockRejectedValue(getRedirectError("/sign-in", "push"));
      fillIn(<Boundary>{libraryForm}</Boundary>);
      await submit();
      expect(screen.getByText(/\/sign-in/)).toBeTruthy();
      expect(mocks.finish).not.toHaveBeenCalled();
    });

    it("reaches the page when the upload is saved", async () => {
      mocks.finish.mockRejectedValue(getRedirectError("/documents/d1", "push"));
      fillIn(<Boundary>{libraryForm}</Boundary>);
      await submit();
      await settle(() => FakeXhr.all[0].respond(200));
      await tick();
      expect(screen.getByText(/\/documents\/d1/)).toBeTruthy();
    });

    it("keeps the form when the last step fails for any other reason", async () => {
      mocks.finish.mockRejectedValue(new TypeError("Failed to fetch"));
      fillIn(<Boundary>{libraryForm}</Boundary>);
      await submit();
      await settle(() => FakeXhr.all[0].respond(200));
      await tick();
      expect(status()).toBe(INTERRUPTED);
      expectFormKept();
    });
  });

  it("keeps the file it is sending: no other can be picked or dropped", async () => {
    const dropped = { file: pdf() };
    function Drop() {
      const handler = useDocumentsUploadHandlerRef();
      return <p onClick={() => handler!.current!(dropped.file)}>Drop</p>;
    }
    const drop = (name: string) => {
      dropped.file = pdf(name);
      fireEvent.click(screen.getByText("Drop"));
    };
    vi.stubGlobal("DataTransfer", FakeDataTransfer);
    Element.prototype.scrollIntoView = vi.fn();

    fillIn(
      <DocumentsUploadHandlerProvider>
        <Drop />
        {libraryForm}
      </DocumentsUploadHandlerProvider>,
    );
    drop("first.pdf");
    expect(field("file").files![0].name).toBe("first.pdf");

    await submit();
    expect(field("file").disabled).toBe(true);
    drop("second.pdf");
    expect(field("file").files![0].name).toBe("first.pdf");
    expect((FakeXhr.all[0].body as File).name).toBe("first.pdf");

    await settle(() => FakeXhr.all[0].onerror?.());
    expectFormKept();
    drop("second.pdf");
    expect(field("file").files![0].name).toBe("second.pdf");
  });
});
