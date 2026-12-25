import { MAX_SOURCES_PER_PROJECT } from "@/src/features/research/domain/limits";

// What a batch of PDFs tells the student. The server counts what it was sent;
// the browser adds the files that never reached storage, so both use this.

export type UploadProblem = { name: string; message: string };

export type UploadTally = {
  added: number;
  total: number;
  duplicateNames: string[];
  problems: UploadProblem[];
  capped: boolean;
};

export function sourceCapMessage() {
  return `This project already has ${MAX_SOURCES_PER_PROJECT} sources, which is the limit. Remove one before adding another.`;
}

/**
 * What a partly-successful batch tells the student.
 *
 * Built from counts and file names rather than from the first failure:
 * "some of them did not work" is not something anyone can act on, and
 * "chapter-2.pdf: Only PDF files can be uploaded" is.
 *
 * Failures are grouped by message, because one cause can fail every remaining
 * PDF identically, and eight copies of one sentence is a wall the student
 * stops reading before the end of it. Each file is still named: which one was
 * left out is what they need to try again.
 */
export function summariseUpload(input: UploadTally): string {
  const lines: string[] = [];

  if (input.added > 0) {
    lines.push(`${input.added} of ${input.total} added.`);
  }

  if (input.duplicateNames.length === 1) {
    lines.push(
      `${input.duplicateNames[0]} is already a source in this project.`,
    );
  } else if (input.duplicateNames.length > 1) {
    lines.push(
      `${input.duplicateNames.length} of those are already sources in this project.`,
    );
  }

  const namesByMessage = new Map<string, string[]>();

  for (const problem of input.problems) {
    namesByMessage.set(problem.message, [
      ...(namesByMessage.get(problem.message) ?? []),
      problem.name,
    ]);
  }

  for (const [message, names] of namesByMessage) {
    lines.push(
      names.length === 1
        ? `${names[0]}: ${message}`
        : `${names.length} files: ${names.join(", ")}. ${message}`,
    );
  }

  // Last, and unattributed to any one file: the cap is a fact about the
  // project, and pinning it on whichever PDF happened to be next would read
  // as that file being the problem.
  if (input.capped) {
    lines.push(sourceCapMessage());
  }

  return lines.join(" ");
}

type UploadResult = { message?: string; saved?: boolean; tally?: UploadTally };

/**
 * The server's result, joined with the files that couldn't be sent. Never
 * `saved`, because that closes the dialog and the student has to read this.
 */
export function withSendFailures<R extends UploadResult>(result: R | null, failed: UploadProblem[]): R {
  const { added, total, duplicateNames, problems, capped } = result?.tally ?? {
    added: 0, total: 0, duplicateNames: [], problems: [], capped: false,
  };
  const summary = summariseUpload({
    added, duplicateNames, capped,
    total: total + failed.length,
    problems: [...problems, ...failed],
  });
  // Without a tally the whole batch was refused, and the message says why.
  const message = result?.message && !result.tally ? `${result.message} ${summary}` : summary;

  return { ...result, saved: false, message } as R;
}
