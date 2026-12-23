import { act } from "@testing-library/react";

// Stands in for the browser's half of an upload: storage's answer to the PUT,
// and a file in a real picker, so that a form submits it.

export const ADDRESS = "https://storage.test/upload?token=secret-token";

export class FakeXhr {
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

/** Storage that takes every file at once, for tests about what comes after. */
export class InstantXhr extends FakeXhr {
  send(body: unknown) {
    super.send(body);
    queueMicrotask(() => this.respond(200));
  }
}

export const pdf = (name = "thesis.pdf", type = "application/pdf") =>
  new File(["%PDF-1.7"], name, { type });

export const tick = () =>
  act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
export const settle = (work: () => void) => act(async () => { work(); });

/** jsdom has no file dialog and no DataTransfer, so the picker's list is filled from inside. */
export function choose(input: HTMLInputElement, ...files: File[]) {
  const inside = (object: object) =>
    (object as Record<symbol, unknown>)[
      Object.getOwnPropertySymbols(object).find((key) => key.description?.includes("impl"))!
    ];
  (inside(input.files!) as unknown[]).push(...files.map(inside));
}

/** What a dropped file is put on a picker with. */
export class FakeDataTransfer {
  private input = Object.assign(document.createElement("input"), { type: "file" });
  items = { add: (file: File) => choose(this.input, file) };
  get files() {
    return this.input.files;
  }
}
