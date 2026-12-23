import { unstable_rethrow } from "next/navigation";
import { startPdfUploadAction } from "@/src/features/documents/actions/pdf-upload";
import { pdfFileProblem, UPLOAD_INTERRUPTED_MESSAGE } from "@/src/lib/storage/pdf-rules";

// The browser's half of an upload: the file goes straight to storage, and the
// app only ever gets the upload's id. The address is a secret for as long as it
// works, so it stays inside `sendPdf` and out of every message.

export type UploadStep = { phase: "sending"; percent: number } | { phase: "reading" };

/** How long a send may go without any progress, or without an answer after the last byte. */
const STALLED_MS = 60_000;

const interrupted = () => ({ message: UPLOAD_INTERRUPTED_MESSAGE });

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

export async function sendPdf(
  file: File,
  { onStep, signal }: { onStep?: (step: UploadStep) => void; signal?: AbortSignal } = {},
): Promise<{ uploadId: string } | { message: string }> {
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
    const pass = await startPdfUploadAction({ name, size: file.size });

    if ("message" in pass) {
      return pass;
    }
    if (signal?.aborted) {
      return interrupted();
    }

    const sent = await putPdf(
      pass.url,
      file,
      (percent) => onStep?.({ phase: "sending", percent }),
      signal,
    );

    if (!sent) {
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

/**
 * Send each PDF in the form's `file` fields, one after another. Gives back the
 * form for the action, with `uploadId` and `fileName` fields instead of `file`.
 */
export async function sendFormPdfs(
  form: FormData,
  {
    onStep,
    signal,
  }: {
    onStep?: (step: UploadStep, index: number, count: number) => void;
    signal?: AbortSignal;
  } = {},
): Promise<{ form: FormData } | { message: string }> {
  const fields = new FormData();
  const files: File[] = [];

  for (const [name, value] of form) {
    if (name !== "file") {
      fields.append(name, value);
    } else if (value instanceof File && value.name) {
      // A picker left empty still gives a file, with no name.
      files.push(value);
    }
  }

  for (const [index, file] of files.entries()) {
    const sent = await sendPdf(file, {
      onStep: (step) => onStep?.(step, index, files.length),
      signal,
    });

    if ("message" in sent) {
      return sent;
    }
    fields.append("uploadId", sent.uploadId);
    fields.append("fileName", file.name);
  }

  return { form: fields };
}
