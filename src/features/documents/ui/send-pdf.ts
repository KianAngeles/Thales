import { unstable_rethrow } from "next/navigation";
import { startPdfUploadAction } from "@/src/features/documents/actions/pdf-upload";
import { pdfFileProblem, UPLOAD_INTERRUPTED_MESSAGE } from "@/src/lib/storage/pdf-rules";

// The browser's half of an upload: the file goes straight to storage, and the
// app only ever gets the upload's id. The address is a secret for as long as it
// works, so it stays inside `sendPdf` and out of every message.

export type UploadStep = { phase: "sending"; percent: number } | { phase: "reading" };

const interrupted = () => ({ message: UPLOAD_INTERRUPTED_MESSAGE });

function askBeforeLeaving(event: BeforeUnloadEvent) {
  event.preventDefault();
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
    const end = (sent: boolean) => {
      signal?.removeEventListener("abort", stop);
      resolve(sent);
    };
    let shown = 0;

    request.upload.onprogress = ({ lengthComputable, loaded, total }) => {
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

  onStep?.({ phase: "sending", percent: 0 });
  window.addEventListener("beforeunload", askBeforeLeaving);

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

/** Wraps a form action: sends each chosen PDF first, then calls it with `uploadId` fields instead of `file`. */
export function withPdfUpload<S extends { message?: string }>(
  action: (state: S, form: FormData) => Promise<S>,
  onStep?: (step: UploadStep, index: number, count: number) => void,
  signal?: AbortSignal,
): (state: S, form: FormData) => Promise<S> {
  return async (state, form) => {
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
        return { message: sent.message } as S;
      }
      fields.append("uploadId", sent.uploadId);
      fields.append("fileName", file.name);
    }

    try {
      return await action(state, fields);
    } catch (error) {
      unstable_rethrow(error);
      // The connection dropped. Thrown on, it would replace the page and lose the form.
      return { message: UPLOAD_INTERRUPTED_MESSAGE } as S;
    }
  };
}
