/**
 * The section names the summary prompts ask for. Both the Gemini prompt and
 * the fallback pipeline ask for them "in plain text, each on its own line",
 * so a saved summary reads `Overview\nThis document…`. Markdown treats that
 * single line break as a space, which ran the heading into its paragraph.
 */
const SUMMARY_SECTIONS = ["Overview", "Key Points", "Important Details", "Potential Review Questions"];

const sectionPattern = new RegExp(
  `^\\s*(?:#{1,6}\\s*)?(?:\\*\\*|__)?(${SUMMARY_SECTIONS.map((name) => name.replace(/ /g, "\\s+")).join("|")})(?:\\*\\*|__)?\\s*:?\\s*$`,
  "i",
);

/**
 * A saved summary, ready for the markdown renderer: each known section line
 * becomes a real heading with a blank line on either side.
 *
 * Applied when the summary is shown, never written back, so every stored
 * summary renders the same way whichever form the model happened to use, and
 * the editor still edits exactly what was saved. Lines inside a code fence
 * are left alone, and so is a section name used inside a sentence.
 */
export function formatSummaryForDisplay(content: string) {
  let inFence = false;

  return content
    .split(/\r?\n/)
    .map((line) => {
      if (/^\s*(```|~~~)/.test(line)) {
        inFence = !inFence;
        return line;
      }

      const match = inFence ? null : sectionPattern.exec(line);

      if (!match) {
        return line;
      }

      const canonical = SUMMARY_SECTIONS.find((name) => name.toLowerCase() === match[1].replace(/\s+/g, " ").toLowerCase());

      return `\n## ${canonical ?? match[1]}\n`;
    })
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
