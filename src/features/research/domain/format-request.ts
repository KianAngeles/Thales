import { formatsFor } from "@/src/features/research/domain/part-formats";

function escapeRegExp(text: string) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * The format a student named in a request ("... per beneficiary", "... in
 * paragraphs"), as a key from the part's own format list; null when the message
 * names none, or one that belongs to another part. A format matches by its
 * label or its key with hyphens as spaces, as a whole phrase, longest first.
 */
export function formatFromRequest(message: string, slot: string): string | null {
  const text = message.toLowerCase().replace(/[-\s]+/g, " ");
  const phrases = formatsFor(slot)
    .flatMap((format) => [format.label, format.key.replace(/-/g, " ")].map((phrase) => ({
      key: format.key,
      phrase: phrase.toLowerCase().replace(/[-\s]+/g, " "),
    })))
    .sort((a, b) => b.phrase.length - a.phrase.length);

  return (
    phrases.find(({ phrase }) => new RegExp(`(?:^|[^a-z0-9])${escapeRegExp(phrase)}(?=$|[^a-z0-9])`).test(text))?.key ?? null
  );
}
