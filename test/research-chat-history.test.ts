import { expect, it, vi } from "vitest";

vi.mock("@/src/lib/db/client", () => ({ prisma: {} }));

import { storeAskAgainQuestion, storeResearchReply } from "@/src/features/research/domain/chat-reply";
import { replyFlagNotice } from "@/src/features/research/domain/reply-flags";
import { historyForModel } from "@/src/features/research/server/chat-history";

const pack = { sourceIds: ["s1"] };

it("replaces a flagged reply with the notice and leaves the rest alone", () => {
  const history = historyForModel(
    [
      { id: "a1", role: "ASSISTANT", content: storeResearchReply("Bad", false) },
      { id: "a2", role: "ASSISTANT", content: storeResearchReply("Good", false) },
    ],
    new Map([["a1", "NO_SOURCE" as const]]),
    pack,
  );
  expect(history).toEqual([
    { role: "ASSISTANT", content: replyFlagNotice("NO_SOURCE") },
    { role: "ASSISTANT", content: "Good" },
  ]);
});

it("sends an ask-again question without its marker", () => {
  expect(historyForModel([{ id: "u1", role: "USER", content: storeAskAgainQuestion("Why?", "OTHER") }], new Map(), pack))
    .toEqual([{ role: "USER", content: "Why?" }]);
});

it("labels earlier citations by this turn's pack, never by raw id", () => {
  const notSent = [
    { id: "okano", label: "x", cite: "(Okano 2019)" },
    { id: "nameless", label: "y", cite: "(Sleep quality and GPA…)" },
  ];
  const text = "A [@s1], B [@okano#f1], C [@nameless], D [@deleted], E [@s1, @okano].";
  const [out] = historyForModel(
    [{ id: "a1", role: "ASSISTANT", content: storeResearchReply(text, false) }],
    new Map(),
    { sourceIds: ["s1"], notSent },
  );
  expect(out.content).toBe("A [S1], B (Okano 2019), C (Sleep quality and GPA…), D, E [S1] (Okano 2019).");
  expect(out.content).not.toMatch(/okano#|@|deleted|nameless/);
});
