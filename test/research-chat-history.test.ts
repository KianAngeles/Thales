import { expect, it, vi } from "vitest";

const findFlags = vi.fn(async (): Promise<Array<{ messageId: string; reason: string }>> => []);
vi.mock("@/src/lib/db/client", () => ({ prisma: { chatReplyFlag: { findMany: () => findFlags() } } }));

import { storeAskAgainQuestion, storeResearchReply } from "@/src/features/research/domain/chat-reply";
import { replyFlagNotice } from "@/src/features/research/domain/reply-flags";
import { buildResearchHistory, historyForModel } from "@/src/features/research/server/chat-history";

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

it("reads a stored [S2] by the papers that reply was given, so a smaller pack never mislabels it", () => {
  const notSent = [{ id: "okano", label: "x", cite: "(Okano 2019)" }];
  const [out] = historyForModel(
    [{ id: "a1", role: "ASSISTANT", content: "Noise [S1]; sleep [S2] and [S2.4].", researchSourceIds: ["okano", "s1"] }],
    new Map(),
    { sourceIds: ["s1"], notSent },
  );
  expect(out.content).toBe("Noise (Okano 2019); sleep [S1] and [S1].");
});

// The messages route and both ask-again modes all build history here.
it("trims the history it builds: older replies shortened, the last 3 exchanges whole", async () => {
  const long = "Okano found later sleep [S1] lowered grades. ".repeat(20);
  const messages = Array.from({ length: 12 }, (_, index) => ({
    id: "m" + index,
    role: index % 2 === 0 ? "USER" : "ASSISTANT",
    content: index % 2 === 0 ? "Question " + index : storeResearchReply(long, false),
  }));
  findFlags.mockResolvedValueOnce([{ messageId: "m1", reason: "NO_SOURCE" }]);
  const history = (await buildResearchHistory("u1", messages))(pack);
  expect(history).toHaveLength(12);
  expect(history[1].content).toBe(replyFlagNotice("NO_SOURCE"));
  for (const index of [3, 5]) {
    expect(history[index].content.endsWith("…")).toBe(true);
    expect(history[index].content.length).toBeLessThanOrEqual(401);
  }
  for (const index of [7, 9, 11]) expect(history[index].content).toBe(long);
  expect(history.filter((entry) => entry.role === "USER").map((entry) => entry.content))
    .toEqual(["Question 0", "Question 2", "Question 4", "Question 6", "Question 8", "Question 10"]);
});
