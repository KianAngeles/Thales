import { describe, expect, it } from "vitest";
import {
  HISTORY_FULL_MESSAGES,
  HISTORY_MAX_CHARS,
  HISTORY_OLDER_REPLY_CHARS,
  HISTORY_PROTECTED_MESSAGES,
  historyChars,
  trimHistory,
} from "@/src/features/research/domain/trim-history";

type Entry = { role: "USER" | "ASSISTANT"; content: string };
const words = (length: number, word = "word") => (word + " ").repeat(Math.ceil(length / (word.length + 1))).slice(0, length);
const exchange = (question: string, reply: string): Entry[] => [
  { role: "USER", content: question },
  { role: "ASSISTANT", content: reply },
];

describe("trimHistory", () => {
  it("uses the plan's limits", () => {
    expect([HISTORY_FULL_MESSAGES, HISTORY_OLDER_REPLY_CHARS, HISTORY_MAX_CHARS, HISTORY_PROTECTED_MESSAGES])
      .toEqual([6, 400, 6_000, 4]);
  });

  it("leaves a short chat within the cap exactly as it was", () => {
    const history = [...exchange("Q1", words(900)), ...exchange("Q2", words(900)), ...exchange("Q3", words(900))];
    const trimmed = trimHistory(history);
    expect(trimmed).toEqual(history);
    expect(JSON.stringify(trimmed)).toBe(JSON.stringify(history));
  });

  it("shortens older replies, keeps older questions and the last 3 exchanges whole", () => {
    const history = Array.from({ length: 6 }, (_, index) => exchange(`Question ${index} ${words(300)}`, words(450))).flat();
    const trimmed = trimHistory(history);
    expect(trimmed).toHaveLength(12);
    for (const [index, entry] of trimmed.slice(0, 6).entries()) {
      if (entry.role === "USER") expect(entry.content).toBe(history[index].content);
      else {
        expect(entry.content.endsWith("…")).toBe(true);
        expect(entry.content.length).toBeLessThanOrEqual(HISTORY_OLDER_REPLY_CHARS + 1);
        expect(history[index].content.startsWith(entry.content.slice(0, -1))).toBe(true);
      }
    }
    expect(trimmed.slice(6)).toEqual(history.slice(6));
  });

  it("sends a long reply right before the follow-up whole", () => {
    const history = [...Array.from({ length: 5 }, (_, index) => exchange(`Q${index}`, "Short.")).flat(), ...exchange("Q5", words(1_500))];
    expect(trimHistory(history).at(-1)?.content).toBe(history.at(-1)?.content);
  });

  it("leaves an older reply of 400 characters or fewer alone", () => {
    const history = [...exchange("Q0", words(400)), ...Array.from({ length: 3 }, (_, index) => exchange(`Q${index + 1}`, "Short.")).flat()];
    expect(trimHistory(history)[1].content).toBe(history[1].content);
  });

  it("cuts at a word boundary", () => {
    const history = [...exchange("Q0", words(1_000, "abcdefghi")), ...Array.from({ length: 3 }, () => exchange("Q", "A")).flat()];
    const cut = trimHistory(history)[1].content;
    expect(cut).toMatch(/abcdefghi…$/);
  });

  it("never leaves half a citation label", () => {
    // "[S2]" starts at character 398, so a plain 400 cut would end "[S".
    const reply = words(397) + " [S2] and more text after the label.";
    expect(reply.indexOf("[S2]")).toBe(398);
    const history = [...exchange("Q0", reply), ...Array.from({ length: 3 }, () => exchange("Q", "A")).flat()];
    const cut = trimHistory(history)[1].content;
    expect(cut).not.toMatch(/\[[^\]]*$/);
    expect(cut.endsWith("…")).toBe(true);
    expect(cut.length).toBeLessThanOrEqual(401);
  });

  it("never leaves half a label group with spaces inside it", () => {
    // The cut at 400 falls inside "[S1, S2, S3]"; backing up to a space alone would leave "[S1, S2,".
    const reply = words(390) + " [S1, S2, S3] and the rest of the reply.";
    expect(reply.indexOf("[")).toBe(391);
    const history = [...exchange("Q0", reply), ...Array.from({ length: 3 }, () => exchange("Q", "A")).flat()];
    const cut = trimHistory(history)[1].content;
    expect(cut).not.toContain("[");
    expect(cut.endsWith("…")).toBe(true);
  });

  it("never leaves half a label that closes just before the cut", () => {
    // "]" at 399 and "." at 400: backing up to the space inside the label would leave "[S1,".
    const reply = words(391) + " [S1, S2]. More of the reply follows here.";
    expect(reply.indexOf("]")).toBe(399);
    const history = [...exchange("Q0", reply), ...Array.from({ length: 3 }, () => exchange("Q", "A")).flat()];
    const cut = trimHistory(history)[1].content;
    expect(cut).not.toMatch(/\[[^\]]*$/);
    expect(cut.endsWith("…")).toBe(true);
  });

  it("does not pull the cut back to a bracket that is not a citation", () => {
    const reply = "[Note: " + words(900);
    const history = [...exchange("Q0", reply), ...Array.from({ length: 3 }, () => exchange("Q", "A")).flat()];
    const cut = trimHistory(history)[1].content;
    expect(cut.length).toBeGreaterThan(350);
    expect(cut.startsWith("[Note: word")).toBe(true);
  });

  it("caps a chat of 6 messages too, dropping the oldest but never the last 4", () => {
    const history = [...exchange(words(2_000), "A"), ...exchange("Q", words(2_500)), ...exchange("Q", words(2_500))];
    expect(historyChars(history)).toBeGreaterThan(HISTORY_MAX_CHARS);
    expect(trimHistory(history)).toEqual(history.slice(1));
  });

  it("drops the oldest messages until the history fits", () => {
    // Older questions are kept whole, so long ones push the total over.
    const history = Array.from({ length: 6 }, (_, index) => exchange(`Q${index} ${words(1_150)}`, "Short reply.")).flat();
    expect(historyChars(history)).toBeGreaterThan(HISTORY_MAX_CHARS);
    const trimmed = trimHistory(history);
    expect(historyChars(trimmed)).toBeLessThanOrEqual(HISTORY_MAX_CHARS);
    expect(trimmed).toEqual(history.slice(history.length - trimmed.length));
    expect(history.length - trimmed.length).toBe(1);
  });

  it("keeps the last 4 messages even when they alone are over the cap, and drops everything older", () => {
    const history = [
      ...exchange("Old question", "Old reply."),
      ...exchange("Older question", "Older reply."),
      ...exchange("Q", words(3_499)),
      ...exchange("Q", words(3_499)),
    ];
    expect(historyChars(history.slice(-4))).toBe(7_000);
    expect(trimHistory(history)).toEqual(history.slice(-4));
  });

  it("keeps other fields on each message", () => {
    const history = [...exchange("Q0", words(900)), ...Array.from({ length: 3 }, () => exchange("Q", "A")).flat()]
      .map((entry, index) => ({ ...entry, id: `m${index}` }));
    expect(trimHistory(history).map((entry) => entry.id)).toEqual(history.map((entry) => entry.id));
  });
});

describe("historyChars", () => {
  it("sums the contents", () => {
    expect(historyChars([{ content: "abc" }, { content: "" }, { content: "de" }])).toBe(5);
  });
});
