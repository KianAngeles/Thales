// What the student asked to be called, said to the model.
//
// Written once here for the same reason as `groundingRule` in
// grounding-level.ts: it has to be stated twice — Gemini takes a single
// flattened prompt string, the OpenAI-compatible providers take a real system
// message — and two copies of an instruction drift silently.

/**
 * The one line that tells the model the student's name, or null when there is
 * no name to tell it.
 *
 * Phrased as permission rather than instruction on purpose. A model handed a
 * name will otherwise open every reply with it, which reads as a chatbot
 * performing familiarity rather than a study partner who happens to know who it
 * is talking to. Returning null when unset means a user who never opened
 * settings gets exactly the prompt they got before this existed.
 */
export function studentNameRule(displayName?: string | null) {
  if (!displayName) {
    return null;
  }

  return `- The student's name is ${displayName}. You may address them by it when it lands naturally, but do not open every reply with it and do not greet them by name on each turn.`;
}
