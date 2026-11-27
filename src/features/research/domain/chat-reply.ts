export const continueResearchReply = "Continue from where you stopped, without repeating the previous points.";
export const researchReplyFailure = "The reply could not be finished. Your message is saved — try asking again.";

// Keep this in Research assistant storage only. Strip it from the transcript
// before display and before it goes back to a provider. No schema is needed.
const interruptedPrefix = "\u001eresearch-chat:interrupted\n";

export function storeResearchReply(text: string, interrupted: boolean) {
  const content = text.replace(/^\u001e+/, "");
  return interrupted ? interruptedPrefix + content : content;
}

export function readResearchReply(content: string) {
  return content.startsWith(interruptedPrefix)
    ? { text: content.slice(interruptedPrefix.length), interrupted: true as const }
    : { text: content };
}

const trailingMarkdownLabel = /(?:^|\n)[ \t]*(?:[-+*]|\d+[.)]|>|#{1,6}(?:[ \t]+[^\n]*)?)\s*$/;
const completeSentence = /[.!?…]+(?:[*_`"'’”)]|[ \t]*\[(?:S\d|@|\d)[^\]\n]*\])*(?=\s|$)/giu;

/** Keep complete prose and its trailing citations; drop the unfinished tail. */
export function trimInterruptedResearchReply(text: string) {
  const prose = text.trimEnd();
  let end = 0;
  for (const boundary of prose.matchAll(/\r?\n[ \t]*\r?\n|\r?\n(?=[ \t]*(?:[-+*]|\d+[.)])(?:[ \t]|$))/g)) {
    end = boundary.index;
  }
  for (const sentence of prose.matchAll(completeSentence)) {
    const before = prose.slice(prose.lastIndexOf("\n", sentence.index - 1) + 1, sentence.index);
    if (!/\p{L}/u.test(before) || /(?:\b(?:e\.g|i\.e|et al)|\b[A-Z])$/u.test(before)) continue;
    end = Math.max(end, sentence.index + sentence[0].length);
  }
  const complete = prose.slice(0, end).replace(trailingMarkdownLabel, "").trim();
  return /[\p{L}\p{N}]/u.test(complete) ? complete : "";
}
