import { describe, expect, it } from "vitest";
import {
  fitPaperText,
  omissionMarker,
  stripReferenceList,
} from "@/src/features/research/domain/card-text";
import {
  estimatePromptTokens,
  promptCharBudget,
} from "@/src/lib/ai/token-budget";

// Fitting a paper into what a free provider accepts, honestly.
//
// The budget is a hard ceiling enforced by someone else's API: one character
// over is a refusal. And a card built from part of a paper has to say so —
// the whole reason `cardPartialRead` exists.

function paper(options: { bodyChars: number; references?: boolean }) {
  const sentence = "Teacher workload was associated with emotional exhaustion in the sample. ";
  const intro = "Abstract\nThis study examines teacher workload.\n\n1. Introduction\n";
  const conclusion = "\n\n6. Conclusion\nWorkload predicts burnout; limitations include a single region.";
  const middle = sentence.repeat(Math.ceil(options.bodyChars / sentence.length));
  const references = options.references
    ? "\n\nReferences\nReyes, A. (2019). Workload and burnout. Journal of Education, 12(3), 1-20.\n".repeat(1) +
      "Santos, B. (2021). Teachers at risk. Educational Review, 4, 44-60.\n".repeat(80)
    : "";

  return `${intro}${middle}${conclusion}${references}`;
}

describe("the reference list", () => {
  it("is dropped when it closes the paper", () => {
    const text = paper({ bodyChars: 20_000, references: true });
    const result = stripReferenceList(text);

    expect(result.removed).toBe(true);
    expect(result.text).not.toContain("Santos, B.");
    expect(result.text).toContain("6. Conclusion");
  });

  it("is recognised with a section number", () => {
    const text = `${"Body text. ".repeat(500)}\n\n7. References\nReyes, A. (2019).`;

    expect(stripReferenceList(text).removed).toBe(true);
  });

  it("is not confused with a mention in running prose", () => {
    const text = `${"Body text. ".repeat(500)}\nThe references cited above disagree.\n${"More. ".repeat(50)}`;

    expect(stripReferenceList(text).removed).toBe(false);
  });

  it("is not cut at an early heading, which would discard the paper", () => {
    // A table of contents or a running header near the start.
    const text = `Contents\nReferences\n${"Body text. ".repeat(2000)}`;

    expect(stripReferenceList(text)).toEqual({ text, removed: false });
  });
});

describe("fitting a paper to a budget", () => {
  it("leaves a paper that fits untouched, and not partial", () => {
    const text = paper({ bodyChars: 5_000 });
    const result = fitPaperText(text, 80_000);

    expect(result.text).toBe(text);
    expect(result.partialRead).toBe(false);
    expect(result.omittedChars).toBe(0);
  });

  it("does not call a read partial when only the references went", () => {
    // The bibliography holds no findings. Dropping it loses nothing a card
    // records, so it must not set the warning a student is told to act on.
    const text = paper({ bodyChars: 20_000, references: true });
    const body = stripReferenceList(text).text;
    const result = fitPaperText(text, body.length + 10);

    expect(result.referencesRemoved).toBe(true);
    expect(result.partialRead).toBe(false);
  });

  it("keeps the start and the end of a paper too long to send", () => {
    const text = paper({ bodyChars: 150_000 });
    const result = fitPaperText(text, 22_000);

    expect(result.partialRead).toBe(true);
    expect(result.text.startsWith("Abstract")).toBe(true);
    expect(result.text).toContain("1. Introduction");
    expect(result.text).toContain("6. Conclusion");
    expect(result.text).toContain("limitations include a single region");
  });

  it("marks where the middle was left out, and how much", () => {
    const text = paper({ bodyChars: 150_000 });
    const result = fitPaperText(text, 22_000);

    expect(result.text).toContain(omissionMarker(result.omittedChars).trim());
    expect(result.omittedChars).toBeGreaterThan(100_000);
    expect(result.text).toMatch(/characters from the middle of this paper were not included/);
  });

  it("never exceeds the budget, marker included", () => {
    for (const bodyChars of [30_000, 90_000, 400_000]) {
      for (const budget of [8_000, 22_600, 79_999]) {
        const result = fitPaperText(paper({ bodyChars, references: true }), budget);

        expect(result.text.length).toBeLessThanOrEqual(budget);
      }
    }
  });

  it("accounts for every character it did not send", () => {
    const text = paper({ bodyChars: 150_000 });
    const result = fitPaperText(text, 22_000);
    const marker = omissionMarker(result.omittedChars);
    const sentBody = result.text.length - marker.length;

    // Whitespace trimmed at the two cut points is the only slack.
    expect(Math.abs(sentBody + result.omittedChars - text.length)).toBeLessThan(10);
  });

  it("does not split a word at either cut", () => {
    const result = fitPaperText(paper({ bodyChars: 150_000 }), 22_000);
    const [head, tail] = result.text.split(/\n\n\[… [\d,]+ characters[^\]]*\]\n\n/);

    const words = new Set(
      "Teacher workload was associated with emotional exhaustion in the sample.".split(" "),
    );

    expect(words.has(head.split(/\s+/).at(-1)!)).toBe(true);
    expect(words.has(tail.split(/\s+/)[0])).toBe(true);
  });
});

describe("the token budget", () => {
  it("estimates high, so a budgeted prompt comes in under the real limit", () => {
    // Measured on Groq: 26,373 characters of card pack came to 6,657 tokens.
    expect(estimatePromptTokens(26_373)).toBeGreaterThan(6_657);
  });

  it("puts a Groq free-tier prompt comfortably under 8,000 real tokens", () => {
    const chars = promptCharBudget(8_000);

    // At the slowest tokenizer measured (3.57 chars/token), still under.
    expect(chars / 3.57).toBeLessThan(8_000);
    expect(chars).toBeGreaterThan(20_000);
  });
});
