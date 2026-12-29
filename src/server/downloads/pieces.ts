import "server-only";

import { createLogger } from "@/src/lib/logger";

// The host refuses an answer over 4.5 MB unless it is sent in pieces, so every
// file a student can download goes through here, whatever its size.

/** The largest piece, in bytes. */
export const MAX_PIECE_BYTES = 1_000_000;

/** A UTF-16 unit is never more than three bytes of UTF-8. */
const MAX_PIECE_CHARS = Math.floor(MAX_PIECE_BYTES / 3);

/** Smaller texts wait for each other, so a file isn't sent bracket by bracket. */
const MIN_PIECE_CHARS = 64_000;

const log = createLogger("downloads");

/** Where to end a piece that starts at `start`, without cutting a character in two. */
function pieceEnd(text: string, start: number) {
  const end = start + MAX_PIECE_CHARS;
  const last = text.charCodeAt(end - 1);

  return end < text.length && last >= 0xd800 && last <= 0xdbff ? end - 1 : end;
}

async function* encode(texts: AsyncIterable<string> | Iterable<string>) {
  const encoder = new TextEncoder();
  let waiting = "";

  for await (const text of texts) {
    waiting += text;

    if (waiting.length < MIN_PIECE_CHARS) {
      continue;
    }

    for (let start = 0, end; start < waiting.length; start = end) {
      end = pieceEnd(waiting, start);
      yield encoder.encode(waiting.slice(start, end));
    }

    waiting = "";
  }

  if (waiting) {
    yield encoder.encode(waiting);
  }
}

/**
 * A file's text as a body that is made only as fast as it is read. `write` is
 * given a signal that ends when the student cancels, and should look at it
 * before each thing it reads.
 *
 * When `write` fails, the connection breaks. The browser then reports a failed
 * download, where simply ending would leave a short file that looks whole.
 */
export function inPieces(
  name: string,
  write: (signal: AbortSignal) => AsyncIterable<string> | Iterable<string>,
): ReadableStream<Uint8Array> {
  const cancelled = new AbortController();
  const pieces = encode(write(cancelled.signal));

  return new ReadableStream<Uint8Array>(
    {
      async pull(controller) {
        try {
          const { value, done } = await pieces.next();

          if (cancelled.signal.aborted) return;
          if (done) controller.close();
          else controller.enqueue(value);
        } catch (error) {
          if (cancelled.signal.aborted) return;

          // By name and code only, here and in what Next logs: the message of a
          // database error can hold what the student wrote.
          log.error("a download stopped halfway", {
            download: name,
            error: error instanceof Error ? error.name : "unknown",
            code: (error as { code?: unknown } | null)?.code,
          });
          controller.error(new Error("The download stopped halfway."));
        }
      },
      cancel() {
        cancelled.abort();
        // Not awaited: it waits for the query that is running.
        void pieces.return().catch(() => undefined);
      },
    },
    // Nothing is made before someone asks for it.
    { highWaterMark: 0 },
  );
}
