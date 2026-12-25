import { expect, it } from "vitest";
import { readResearchReply, storeResearchReply, trimInterruptedResearchReply } from "@/src/features/research/domain/chat-reply";

it.each([
  ["- Group studies by theme.\n-", "- Group studies by theme."],
  ["Completed point. [S1] [S2]\n\nA second point about", "Completed point. [S1] [S2]"],
  ["Completed point. [1-3] [8]\n- Another point about", "Completed point. [1-3] [8]"],
  ["A finished paragraph without a full stop\n\nAnd then", "A finished paragraph without a full stop"],
  ["1. Group by topic\n2. Compare", "1. Group by topic"],
  ["This point is complete. This new sentence isn't", "This point is complete."],
  ["A single unfinished sentence", ""],
  ["### Introduction\n\n- Begin with the", ""],
])("trims an interrupted reply %j", (reply, expected) => {
  expect(trimInterruptedResearchReply(reply)).toBe(expected);
});

it("uses app-owned interruption metadata without letting a model forge it", () => {
  const stored = storeResearchReply("An answer.", true);
  expect(readResearchReply(stored)).toEqual({ text: "An answer.", interrupted: true });
  expect(readResearchReply(storeResearchReply(stored, false))).not.toHaveProperty("interrupted");
});

it.each([
  ["Sleep fell.【S1】 A second point about", "Sleep fell.[S1]"],
  ["Sleep fell. [\u200bS1.F2] A second point about", "Sleep fell. [S1.2]"],
  ["Sleep fell. [\u200bS1.1]\u200b A second point about", "Sleep fell. [S1.1]\u200b"],
])("keeps a finished sentence whose citation is in another label style: %j", (reply, expected) => {
  expect(trimInterruptedResearchReply(reply)).toBe(expected);
});
