import { unstable_rethrow } from "next/navigation";
import { startPdfUploadAction } from "@/src/features/documents/actions/pdf-upload";
import { STORAGE_FULL_MESSAGE } from "@/src/features/documents/domain/storage-space";
import {
  pdfFileProblem,
  TOO_MANY_PENDING_MESSAGE,
  TOO_MANY_UPLOADS_MESSAGE,
  UPLOAD_INTERRUPTED_MESSAGE,
  UPLOADS_UNAVAILABLE_MESSAGE,
} from "@/src/lib/storage/pdf-rules";

// The browser's half of an upload: the file goes straight to storage, and the
// app only ever gets the upload's id. The address is a secret for as long as it
// works, so it stays inside `sendOne` and out of every message.

export type UploadStep = { phase: "sending"; percent: number } | { phase: "reading" };

/**
 * How long to wait for the address, for any progress, and for an answer after
 * the last byte.
 */
const STALLED_MS = 60_000;

/** Refusals that the next file in a batch would get too. */
const STOPS_A_BATCH = new Set([
  TOO_MANY_PENDING_MESSAGE,
  TOO_MANY_UPLOADS_MESSAGE,
  STORAGE_FULL_MESSAGE,
  UPLOADS_UNAVAILABLE_MESSAGE,
]);

const interrupted = () => ({ message: UPLOAD_INTERRUPTED_MESSAGE });

/**
 * Tell the server that these uploads won't be finished. Not a server action:
 * those wait for each other, and can't be sent while a page closes. A failure is
 * silent, because the server clears old uploads by itself.
 */
async function closeUploads(uploadIds: string[]) {
  try {
    await fetch("/api/uploads/close", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ uploadIds }),
      keepalive: true,
    });
  } catch {}
}

/** The uploads of one submit that the form's action doesn't have yet. */
type HeldUploads = { add: (id: string) => void; close: (id: string) => void };

/**
 * Run a submit's sending. If the student leaves meanwhile, every upload it still
 * holds is closed. Once this ends, nothing is: the form's action has them.
 */
async function holdingUploads<T>(
  signal: AbortSignal | undefined,
  send: (held: HeldUploads) => Promise<T>,
): Promise<T> {
  const ids = new Set<string>();
  const closeAll = () => {
    if (ids.size > 0) {
      void closeUploads([...ids]);
      ids.clear();
    }
  };

  window.addEventListener("pagehide", closeAll);
  signal?.addEventListener("abort", closeAll);

  try {
    return await send({
      add: (id) => ids.add(id),
      close: (id) => {
        // Not there when leaving has closed it already.
        if (ids.delete(id)) {
          void closeUploads([id]);
        }
      },
    });
  } catch (error) {
    closeAll();
    throw error;
  } finally {
    window.removeEventListener("pagehide", closeAll);
    signal?.removeEventListener("abort", closeAll);
  }
}

/**
 * Ask for the address. Null when no answer comes. Next runs a page's server
 * actions one at a time, so the wait can also run out behind another slow one.
 */
async function askForPass(input: { name: string; size: number }) {
  let stalled: ReturnType<typeof setTimeout> | undefined;
  let gaveUp = false;
  const asked = startPdfUploadAction(input);

  // Nobody is waiting for an address that comes too late.
  void asked.then(
    (pass) => {
      if (gaveUp && "uploadId" in pass) {
        void closeUploads([pass.uploadId]);
      }
    },
    () => {},
  );

  try {
    return await Promise.race([
      asked,
      new Promise<null>((resolve) => {
        stalled = setTimeout(() => {
          gaveUp = true;
          resolve(null);
        }, STALLED_MS);
      }),
    ]);
  } finally {
    clearTimeout(stalled);
  }
}

/** `XMLHttpRequest`, because `fetch` gives no upload progress. */
function putPdf(
  url: string,
  file: File,
  onPercent: (percent: number) => void,
  signal?: AbortSignal,
): Promise<boolean> {
  return new Promise((resolve) => {
    const request = new XMLHttpRequest();
    const stop = () => request.abort();
    let stalled: ReturnType<typeof setTimeout> | undefined;
    const waitForMore = () => {
      clearTimeout(stalled);
      stalled = setTimeout(stop, STALLED_MS);
    };
    const end = (sent: boolean) => {
      clearTimeout(stalled);
      signal?.removeEventListener("abort", stop);
      resolve(sent);
    };
    let shown = 0;

    request.upload.onprogress = ({ lengthComputable, loaded, total }) => {
      waitForMore();
      // Rounded down, so 100 means that everything was sent.
      const percent = lengthComputable && total > 0 ? Math.floor((loaded * 100) / total) : 0;

      if (percent > shown) {
        shown = percent;
        onPercent(percent);
      }
    };
    request.onload = () => end(request.status >= 200 && request.status < 300);
    request.onerror = () => end(false);
    request.onabort = () => end(false);
    signal?.addEventListener("abort", stop);

    request.open("PUT", url);
    // The bucket takes nothing else, and `file.type` can be empty or wrong.
    request.setRequestHeader("content-type", "application/pdf");
    request.send(file);
    waitForMore();
  });
}

/** `stop`: the next file would fail the same way. */
type NotSent = { message: string; stop?: true };

type SendOptions = { onStep?: (step: UploadStep) => void; signal?: AbortSignal };

/**
 * Send one PDF. Call the form's action with the id in the same step as the
 * answer: from then on, leaving the page no longer closes the upload.
 */
export async function sendPdf(
  file: File,
  options: SendOptions = {},
): Promise<{ uploadId: string } | NotSent> {
  return holdingUploads(options.signal, (held) => sendOne(file, options, held));
}

async function sendOne(
  file: File,
  { onStep, signal }: SendOptions,
  held: HeldUploads,
): Promise<{ uploadId: string } | NotSent> {
  const problem = pdfFileProblem(file);

  if (problem) {
    return { message: problem };
  }
  if (signal?.aborted) {
    return interrupted();
  }

  // One for each send, so that a send that ends doesn't take another's away.
  const askBeforeLeaving = (event: BeforeUnloadEvent) => event.preventDefault();

  onStep?.({ phase: "sending", percent: 0 });
  window.addEventListener("beforeunload", askBeforeLeaving, { signal });

  try {
    // The server sees only the name, and some phones leave the ending off.
    const name = /\.pdf$/i.test(file.name) ? file.name : `${file.name}.pdf`;
    const pass = await askForPass({ name, size: file.size });

    if (!pass) {
      // Server actions run one at a time, so the next one would wait as well.
      return { ...interrupted(), stop: true };
    }
    if ("message" in pass) {
      return pass;
    }
    held.add(pass.uploadId);

    const sent =
      !signal?.aborted &&
      (await putPdf(
        pass.url,
        file,
        (percent) => onStep?.({ phase: "sending", percent }),
        signal,
      ));

    if (!sent || signal?.aborted) {
      held.close(pass.uploadId);
      return interrupted();
    }
    onStep?.({ phase: "reading" });
    return { uploadId: pass.uploadId };
  } catch (error) {
    // A student who was signed out is redirected to sign in.
    unstable_rethrow(error);
    return interrupted();
  } finally {
    window.removeEventListener("beforeunload", askBeforeLeaving);
  }
}

/** A chosen file that didn't reach storage, and why. */
export type SendFailure = { name: string; message: string };

/**
 * Send each PDF in the form's `file` fields, one after another. Gives back the
 * form for the action, with `uploadId` and `fileName` fields instead of `file`.
 * A file that can't be sent doesn't stop the rest, unless they would fail too.
 */
export async function sendFormPdfs(
  form: FormData,
  options: BatchOptions = {},
): Promise<{ form: FormData; failed: SendFailure[] }> {
  return holdingUploads(options.signal, (held) => sendAll(form, options, held));
}

type BatchOptions = {
  onStep?: (step: UploadStep, index: number, count: number) => void;
  signal?: AbortSignal;
};

async function sendAll(
  form: FormData,
  { onStep, signal }: BatchOptions,
  held: HeldUploads,
): Promise<{ form: FormData; failed: SendFailure[] }> {
  const fields = new FormData();
  const files: File[] = [];
  const failed: SendFailure[] = [];

  for (const [name, value] of form) {
    if (name !== "file") {
      fields.append(name, value);
    } else if (value instanceof File && value.name) {
      // A picker left empty still gives a file, with no name.
      files.push(value);
    }
  }

  for (const [index, file] of files.entries()) {
    const sent = await sendOne(
      file,
      { onStep: (step) => onStep?.(step, index, files.length), signal },
      held,
    );

    if ("uploadId" in sent) {
      fields.append("uploadId", sent.uploadId);
      fields.append("fileName", file.name);
      continue;
    }

    const { message, stop } = sent;
    const stopping = stop || signal?.aborted || STOPS_A_BATCH.has(message);
    const missed = stopping ? files.slice(index) : [file];
    failed.push(...missed.map(({ name }) => ({ name, message })));

    if (stopping) {
      break;
    }
  }

  return { form: fields, failed };
}
