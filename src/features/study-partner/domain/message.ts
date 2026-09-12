export const maxStudyPartnerMessageCharacters = 8_000;
export const maxStudyPartnerMessageBytes = 24_000;

const emptyMessage = "Enter a message before sending it to Study Partner.";
const oversizedMessage =
  "Keep messages to 8,000 characters and 24 KB or less.";

export type StudyPartnerMessageValidation =
  | { ok: true; message: string }
  | {
      ok: false;
      reason: "empty" | "too-large";
      message: string;
    };

/** One Unicode- and transport-aware contract shared by every send path. */
export function validateStudyPartnerMessage(
  value: unknown,
): StudyPartnerMessageValidation {
  if (typeof value !== "string") {
    return { ok: false, reason: "empty", message: emptyMessage };
  }

  const message = value.trim();

  if (!message) {
    return { ok: false, reason: "empty", message: emptyMessage };
  }

  const characterCount = Array.from(message).length;
  const byteCount = new TextEncoder().encode(message).byteLength;

  if (
    characterCount > maxStudyPartnerMessageCharacters ||
    byteCount > maxStudyPartnerMessageBytes
  ) {
    return { ok: false, reason: "too-large", message: oversizedMessage };
  }

  return { ok: true, message };
}
