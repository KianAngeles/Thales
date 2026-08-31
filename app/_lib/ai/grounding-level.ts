import {
  PREFERENCE_DEFAULTS,
  type GroundingLevel,
} from "@/src/features/settings/domain/defaults";

// How far a reply may stray from the document it is attached to.
//
// A different axis from `FallbackGrounding` in grounding.ts, which decides how
// much document text a provider is handed and whether it is the PDF itself or
// an extraction. This decides what the model may say once it has it, and the
// two are independent: a strict answer can still be working from a degraded
// extraction, and an open one can still be reading the file directly.
//
// Written once here because it has to be said twice — Gemini takes a single
// flattened prompt string, the OpenAI-compatible providers take a real system
// message — and two copies of an instruction like this drift silently.

const GROUNDING_INSTRUCTIONS: Record<GroundingLevel, string> = {
  strict:
    "Answer only from the attached material. If it does not contain the answer, say so plainly and stop rather than filling the gap from general knowledge.",
  balanced:
    "Prefer the attached material. You may add general knowledge where it genuinely helps, but label it as outside the document rather than blending it in.",
  open: "Answer the question fully, using the attached material as context rather than as a limit. Draw on general knowledge freely, and stay clear about which parts the document actually supports.",
};

/** The one rule line that expresses this student's grounding choice. */
export function groundingRule(
  level: GroundingLevel = PREFERENCE_DEFAULTS.grounding,
) {
  return `- ${GROUNDING_INSTRUCTIONS[level]}`;
}
