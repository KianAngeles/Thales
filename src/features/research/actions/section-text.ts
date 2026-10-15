"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireOnboardedAppUser } from "@/src/server/auth/session";
import { MAX_SECTION_TEXT_LENGTH } from "@/src/features/research/domain/limits";
import { writeStudentText } from "@/src/features/research/server/section-draft";

// Saving the student's own text (R5-8).
//
// Free, and ungated by assist mode: a student can always write their own
// section. What it guarantees:
//
// - **Their words, as written.** The text is stored exactly as it arrives — no
//   trim, no newline normalization, no citation repair. An unresolved
//   `[@id]`, a stray `[S2]` or a named source is theirs to fix; the editor and
//   critique report it, and nothing here changes it.
// - **Their side only.** This writes `studentContent` and nothing else, so it
//   cannot touch the AI's text or the provenance the database keeps.
// - **Not over another save.** The write lands only if the stored text is
//   still what the editor started from (`basis`), so a stale tab cannot
//   silently replace newer work.
//
// Called with plain values rather than a form post: a form encodes a
// textarea's line breaks as CRLF on the way, which would be this action
// rewriting the student's text before it ever saw it. Being a public endpoint
// regardless, everything is re-validated here.

export type SaveSectionTextResult =
  | { status: "saved" }
  | { status: "error"; message: string }
  /** Saved elsewhere since this editor loaded; `current` is what is stored. */
  | { status: "changed"; message: string; current: string };

const saveSchema = z.object({
  projectId: z.string().trim().min(1),
  sectionId: z.string().trim().min(1),
  text: z.string(),
  basis: z.string(),
});

export async function saveSectionTextAction(
  input: unknown,
): Promise<SaveSectionTextResult> {
  const appUser = await requireOnboardedAppUser();
  const parsed = saveSchema.safeParse(input);

  if (!parsed.success) {
    return {
      status: "error",
      message: "That save didn't arrive intact, so nothing was saved. Try again.",
    };
  }

  const { projectId, sectionId, text, basis } = parsed.data;

  if (text.length > MAX_SECTION_TEXT_LENGTH) {
    return {
      status: "error",
      message: `This section is ${text.length.toLocaleString()} characters, over the ${MAX_SECTION_TEXT_LENGTH.toLocaleString()} one section can hold, so nothing was saved. Your text is still here — move part of it into another section.`,
    };
  }

  const result = await writeStudentText(appUser.id, projectId, sectionId, text, basis);

  if (result.status === "missing") {
    return {
      status: "error",
      message: "This section could not be found. It may have been deleted.",
    };
  }

  // Another tab saved the very same text: nothing would be lost, so this is
  // a save, not a conflict.
  if (result.status === "changed" && result.current !== text) {
    return {
      status: "changed",
      message:
        "This section was saved from another tab or window after you opened it, so nothing was saved here. Your text is still in the editor.",
      current: result.current,
    };
  }

  revalidatePath(`/research/${projectId}`);

  return { status: "saved" };
}
