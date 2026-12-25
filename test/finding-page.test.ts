import { beforeEach, describe, expect, it, vi } from "vitest";
import { ResearchSourceAccess, ResearchSourceState } from "@prisma/client";

// Only a checked page or one the student typed is ever shown, and no prompt's
// notes carry a page at all.

const mocks = vi.hoisted(() => ({ findMany: vi.fn() }));

vi.mock("@/src/lib/db/client", () => ({
  prisma: { researchSource: { findMany: mocks.findMany } },
}));

import { segmentResearchChatCitations, storeFindingCitations } from "@/src/features/research/domain/chat-citations";
import { findingPage } from "@/src/features/research/domain/finding-page";
import { findingLocation } from "@/src/features/research/domain/finding-location";
import {
  mergeEditedCard,
  readSourceCard,
  type SourceCardFinding,
} from "@/src/features/research/domain/source-card";
import { buildCritiquePrompt } from "@/src/features/research/server/critique";
import { buildCoachPrompt, buildProsePrompt } from "@/src/features/research/server/drafting";
import { buildOutlinePrompt } from "@/src/features/research/server/outline";
import { buildReviewPrompt } from "@/src/features/research/server/readiness";
import { buildResearchChatContext } from "@/src/features/research/server/research-chat";
import { packFromSources, renderPack } from "@/src/features/research/server/source-pack";
import { buildSynthesisPrompt } from "@/src/features/research/server/synthesis";

const finding = (over: Partial<SourceCardFinding> = {}): SourceCardFinding => ({
  claim: "C", pageRef: "p. 77", id: "f1", quote: "the quote", pdfPage: 4, section: null, ...over,
});

const card = (printedPages: Record<string, string> = {}) => ({ pageCount: 12, printedPages });

const source = (over: { metadataVerified?: boolean; pages?: string | null; cardEditedAt?: Date | null } = {}) => ({
  metadataVerified: true, pages: "341–352", cardEditedAt: null, ...over,
});

const EDITED = new Date("2026-12-01");

describe("findingPage", () => {
  it("gives a located quote the same label as its chat citation", () => {
    const location = findingLocation(source(), card(), finding());

    expect(location?.label).toBe("p. 344");
    expect(findingPage(source(), card(), finding())).toBe(location?.label);
  });

  it("gives an unlocated finding no page, whatever pageRef says", () => {
    expect(findingPage(source(), card(), finding({ pdfPage: null, quote: "" }))).toBeNull();
    expect(findingPage(source(), card(), finding({ pdfPage: null, id: "" }))).toBeNull();
  });

  it("shows the student's page exactly as typed, over the located one", () => {
    expect(findingPage(source(), card(), finding({ typedPage: "pages 3 to 4" }))).toBe("pages 3 to 4");
  });

  it("shows none once the student has cleared it", () => {
    expect(findingPage(source(), card(), finding({ typedPage: "" }))).toBeNull();
  });

  it("keeps the page on a card edited by hand before pages were told apart", () => {
    const old = finding({ pdfPage: null });

    expect(findingPage(source({ cardEditedAt: EDITED }), card(), old)).toBe("p. 77");
  });

  it("hides an untouched AI page on a card saved since", () => {
    const saved = finding({ pdfPage: null, typedPage: null });

    expect(findingPage(source({ cardEditedAt: EDITED }), card(), saved)).toBeNull();
  });
});

describe("reading the student's page", () => {
  const read = (extra: Record<string, unknown>) =>
    readSourceCard({ findings: [{ claim: "C", ...extra }] })!.findings[0];

  it("tells an absent key from null, a cleared page and a typed one", () => {
    expect("typedPage" in read({})).toBe(false);
    expect(read({ typedPage: null }).typedPage).toBeNull();
    expect(read({ typedPage: "" }).typedPage).toBe("");
    expect(read({ typedPage: "p. 9" }).typedPage).toBe("p. 9");
    expect("typedPage" in read({ typedPage: 9 })).toBe(false);
  });
});

describe("saving an edited card", () => {
  const stored = (findings: unknown[]) => ({ objective: "O", findings });
  type Sent = Record<string, unknown> & { openedPage?: string };
  /** An editor from before the student's page had its own key. */
  const sentByOldEditor = (findings: Sent[]) => readSourceCard({ objective: "O", findings })!;
  /** Today's editor: it always sends `typedPage`, null when the field is untouched. */
  const sent = (findings: Sent[]) => {
    const card = sentByOldEditor(findings.map((entry) => ({ typedPage: null, ...entry })));

    return { ...card, findings: card.findings.map((entry, index) => ({ ...entry, openedPage: findings[index].openedPage })) };
  };
  const pages = (merged: ReturnType<typeof mergeEditedCard>) =>
    merged.findings.map((entry) => findingPage(source({ cardEditedAt: EDITED }), merged, entry));
  const ids = () => {
    let n = 0;
    return () => `new-${++n}`;
  };

  it("keeps an untouched AI page stored, and does not call it the student's", () => {
    const merged = mergeEditedCard(
      stored([{ claim: "A", pageRef: "p. 77", id: "a" }]),
      sent([{ claim: "A edited", pageRef: "", id: "a" }]),
      null,
    );

    expect(merged.findings[0]).toMatchObject({ pageRef: "p. 77", typedPage: null });
    expect(findingPage(source({ cardEditedAt: EDITED }), card(), merged.findings[0])).toBeNull();
  });

  it("remembers a typed page and a cleared one, and keeps the AI's stored", () => {
    const merged = mergeEditedCard(
      stored([{ claim: "A", pageRef: "p. 77", id: "a" }, { claim: "B", pageRef: "p. 78", id: "b" }]),
      sent([{ claim: "A", id: "a", typedPage: "p. 9" }, { claim: "B", id: "b", typedPage: "" }]),
      null,
    );

    expect(merged.findings.map((f) => [f.pageRef, f.typedPage])).toEqual([["p. 77", "p. 9"], ["p. 78", ""]]);
  });

  it("keeps what was typed earlier when the field is left alone", () => {
    const merged = mergeEditedCard(
      stored([{ claim: "A", id: "a", typedPage: "p. 9" }, { claim: "B", id: "b", typedPage: "" }]),
      sent([{ claim: "A", id: "a" }, { claim: "B", id: "b" }]),
      EDITED,
    );

    expect(merged.findings.map((f) => f.typedPage)).toEqual(["p. 9", ""]);
  });

  it("carries an old hand-edited card's page into the student's", () => {
    const merged = mergeEditedCard(
      stored([{ claim: "A", pageRef: "p. 77", id: "a" }]),
      sent([{ claim: "A", id: "a" }]),
      EDITED,
    );

    expect(merged.findings[0]).toMatchObject({ pageRef: "p. 77", typedPage: "p. 77" });
  });

  it("keeps the stored page of findings from before ids", () => {
    const old = stored([{ claim: "A", pageRef: "p. 1" }, { claim: "B", pageRef: "p. 2" }]);
    const merged = mergeEditedCard(
      old,
      sent([{ claim: "B reworded", pageRef: "p. 2", id: "old-1" }, { claim: "A", pageRef: "p. 1", id: "old-0" }]),
      EDITED,
      ids(),
    );

    expect(merged.findings.map((f) => [f.claim, f.pageRef, f.typedPage])).toEqual([
      ["B reworded", "p. 2", "p. 2"],
      ["A", "p. 1", "p. 1"],
    ]);
  });

  it("records the page on a finding the student adds, never a client's pageRef", () => {
    const merged = mergeEditedCard(
      stored([{ claim: "A", id: "a" }]),
      sent([{ claim: "A", id: "a" }, { claim: "New", pageRef: "p. 500", typedPage: "p. 12" }]),
      null,
      ids(),
    );

    expect(merged.findings[1]).toMatchObject({ id: "new-1", pageRef: "", typedPage: "p. 12" });
  });

  describe("from a second tab, on a card from before ids", () => {
    const legacy = [
      { claim: "A", pageRef: "p. 1" }, { claim: "B", pageRef: "p. 1" },
      { claim: "C", pageRef: "" }, { claim: "D", pageRef: "p. 4" },
    ];
    // Today's editor names each by its place in the stored list.
    const opened = legacy.map((entry, index) => ({ ...entry, id: `old-${index}` }));
    const firstTab = () => mergeEditedCard(
      stored(legacy),
      sent(opened.map((entry, index) => ({ ...entry, typedPage: ["p. 9", null, "p. 11", ""][index] }))),
      null,
      ids(),
    );

    it("keeps the pages the first tab saved, repeated and missing pageRefs included", () => {
      const first = firstTab();
      const second = mergeEditedCard(first, sent(opened), EDITED, ids());

      expect(second.findings.map((f) => f.typedPage)).toEqual(["p. 9", null, "p. 11", ""]);
      expect(first.findings.map((f) => f.id)).toEqual(["old-0", "old-1", "old-2", "old-3"]);
      expect(second.findings.map((f) => f.id)).toEqual(first.findings.map((f) => f.id));
    });

    it("still finds a reworded finding, and gives a removed one's to nobody", () => {
      const second = mergeEditedCard(
        firstTab(),
        sent([{ ...opened[0], claim: "A reworded" }, opened[1], { claim: "New", typedPage: "p. 20" }]),
        EDITED,
        ids(),
      );

      expect(second.findings.map((f) => f.typedPage)).toEqual(["p. 9", null, "p. 20"]);
    });

    it("keeps a page typed on a finding both tabs reworded, with no AI page to know it by", () => {
      const first = mergeEditedCard(
        stored(legacy),
        sent(opened.map((entry, index) => index === 2 ? { ...entry, claim: "C, first tab", typedPage: "p. 11" } : entry)),
        null,
        ids(),
      );
      const second = mergeEditedCard(first, sent([{ ...opened[2], claim: "C, second tab" }]), EDITED, ids());

      expect(second.findings.map((f) => [f.claim, f.typedPage])).toEqual([["C, second tab", "p. 11"]]);
    });

    it.each([
      ["one reworded", "B, first tab", null],
      ["both reworded and typed", "B, first tab", "p. 10"],
    ])("gives no finding the page of another removed since, %s", (_name, claim, typedPage) => {
      const first = mergeEditedCard(
        stored(legacy),
        sent([{ ...opened[0], claim: "A, first tab", typedPage: "p. 9" }, { ...opened[1], claim, typedPage }]),
        null,
        ids(),
      );
      const second = mergeEditedCard(first, sent([opened[1]]), EDITED, ids());

      expect(second.findings.map((f) => [f.claim, f.typedPage])).toEqual([["B", typedPage]]);
    });

    it("gives a position to one finding only, and none on a card that has ids", () => {
      const twice = mergeEditedCard(stored(legacy), sent([opened[0], { ...opened[0], claim: "Copy" }]), EDITED, ids());

      expect(twice.findings.map((f) => [f.id, f.typedPage])).toEqual([["old-0", "p. 1"], ["new-1", null]]);

      const located = stored([{ claim: "Real", pageRef: "p. 5", id: "r1", quote: "q", pdfPage: 4, typedPage: "p. 8" }]);
      const claimed = mergeEditedCard(located, sent([opened[0]]), EDITED, ids());

      expect(claimed.findings[0]).toMatchObject({ id: "new-1", pageRef: "", typedPage: null, quote: "", pdfPage: null });
    });

    it("works as a chat citation's finding id and keeps its printed page", () => {
      const stable = storeFindingCitations("Rose [S1.2].", ["s1"], { s1: ["old-0", "old-1"] });

      expect(stable).toBe("Rose [@s1#old-1].");
      expect(segmentResearchChatCitations(stable, ["s1"]).filter((part) => part.kind === "citation")).toHaveLength(1);

      const card = { ...stored([{ claim: "A", id: "old-0", pdfPage: 4 }]), printedPages: { "old-0": "345" } };

      expect(mergeEditedCard(card, sent([{ claim: "A", id: "old-0" }]), EDITED).printedPages).toEqual({ "old-0": "345" });
    });

    it("does the same for an old editor", () => {
      const second = mergeEditedCard(firstTab(), sentByOldEditor(legacy), EDITED, ids());

      expect(second.findings.map((f) => f.typedPage)).toEqual(["p. 9", null, "p. 11", ""]);
    });

    it("never gives another finding's checked place to a claim that only shares its page", () => {
      const merged = mergeEditedCard(
        stored([{ claim: "Regenerated", pageRef: "p. 1", id: "r", quote: "q", pdfPage: 4 }]),
        sent([{ claim: "A", pageRef: "p. 1", id: "old-0", openedPage: "p. 1" }]),
        null,
        ids(),
      );

      expect(merged.findings[0]).toMatchObject({ id: "new-1", typedPage: "p. 1", quote: "", pdfPage: null });
    });
  });

  describe("from an editor opened before pages were told apart", () => {
    it("takes a changed or cleared pageRef as the student's, and keeps the AI's stored", () => {
      const merged = mergeEditedCard(
        stored([{ claim: "A", pageRef: "p. 77", id: "a" }, { claim: "B", pageRef: "p. 78", id: "b" }]),
        sentByOldEditor([{ claim: "A", pageRef: "p. 9", id: "a" }, { claim: "B", pageRef: "", id: "b" }]),
        null,
      );

      expect(merged.findings.map((f) => [f.pageRef, f.typedPage])).toEqual([["p. 77", "p. 9"], ["p. 78", ""]]);
    });

    it("takes the page of a finding it added, even one a removed finding also had", () => {
      const merged = mergeEditedCard(
        stored([{ claim: "A", pageRef: "p. 77", id: "a" }, { claim: "B", pageRef: "p. 78", id: "b" }]),
        sentByOldEditor([{ claim: "A", pageRef: "p. 77", id: "a" }, { claim: "New", pageRef: "p. 78" }, { claim: "No page" }]),
        null,
        ids(),
      );

      expect(merged.findings.map((f) => [f.id, f.pageRef, f.typedPage])).toEqual([
        ["a", "p. 77", null], ["new-1", "", "p. 78"], ["new-2", "", null],
      ]);
    });

    it("never turns an untouched AI page into the student's, whatever was saved since", () => {
      const merged = mergeEditedCard(
        stored([
          { claim: "A", pageRef: "p. 77", id: "a", typedPage: null },
          { claim: "B", pageRef: "p. 78", id: "b", typedPage: "p. 9" },
          { claim: "C", pageRef: "p. 79", id: "c", typedPage: "" },
        ]),
        sentByOldEditor([
          { claim: "A", pageRef: "p. 77", id: "a" },
          { claim: "B", pageRef: "p. 78", id: "b" },
          { claim: "C", pageRef: "p. 79", id: "c" },
        ]),
        EDITED,
      );

      expect(merged.findings.map((f) => f.typedPage)).toEqual([null, "p. 9", ""]);
    });

    it("tells swapped pages apart by claim on a card from before ids", () => {
      const merged = mergeEditedCard(
        stored([{ claim: "A", pageRef: "p. 1" }, { claim: "B", pageRef: "p. 2" }]),
        sentByOldEditor([{ claim: "A", pageRef: "p. 2" }, { claim: "B", pageRef: "p. 1" }]),
        null,
        ids(),
      );

      expect(merged.findings.map((f) => [f.pageRef, f.typedPage])).toEqual([["p. 1", "p. 2"], ["p. 2", "p. 1"]]);
    });

    it("keeps a page visible, unattributed, when only the page matches a card from before ids", () => {
      const card = stored([{ claim: "A", pageRef: "p. 1" }, { claim: "B", pageRef: "p. 2" }, { claim: "C", pageRef: "p. 3" }]);
      const save = (findings: Sent[]) => mergeEditedCard(card, sentByOldEditor(findings), null, ids());

      for (const [merged, expected] of [
        [save([{ claim: "A", pageRef: "p. 1" }, { claim: "New", pageRef: "p. 2" }]), [null, "p. 2"]],
        [save([{ claim: "B", pageRef: "p. 2" }, { claim: "C reworded", pageRef: "p. 1" }]), [null, "p. 1"]],
        [save([{ claim: "A reworded", pageRef: "p. 2" }, { claim: "B reworded", pageRef: "p. 2" }]), ["p. 2", "p. 2"]],
      ] as const) {
        expect(pages(merged)).toEqual(expected);
        expect(merged.findings.filter((f) => typeof f.typedPage === "string")).toEqual([]);
      }
    });

    it("does not call an unmatched page the student's when the card had no ids", () => {
      const merged = mergeEditedCard(
        stored([{ claim: "Regenerated", pageRef: "p. 5", id: "r1" }]),
        sentByOldEditor([{ claim: "A", pageRef: "p. 77" }, { claim: "No page" }]),
        null,
        ids(),
      );

      expect(merged.findings.map((f) => [f.pageRef, f.typedPage])).toEqual([["p. 77", undefined], ["", null]]);
      expect(pages(merged)).toEqual(["p. 77", null]);
    });

    it("keeps showing a page nobody can place once the card was regenerated, without calling it the student's", () => {
      const merged = mergeEditedCard(
        stored([{ claim: "Regenerated", pageRef: "p. 5", id: "r1" }]),
        sentByOldEditor([{ claim: "A", pageRef: "p. 77", id: "a" }]),
        null,
        ids(),
      );

      expect(merged.findings[0].typedPage).toBeUndefined();
      expect(pages(merged)).toEqual(["p. 77"]);
    });
  });

  describe("after another tab regenerated the card", () => {
    const regenerated = stored([{ claim: "Regenerated", pageRef: "p. 5", id: "r1" }]);

    it("keeps the page the student had typed when the editor opened", () => {
      const merged = mergeEditedCard(
        regenerated,
        sent([{ claim: "A", id: "a", openedPage: "p. 9" }, { claim: "B", pageRef: "p. 77", id: "b" }]),
        null,
        ids(),
      );

      expect(pages(merged)).toEqual(["p. 9", null]);
      expect(JSON.stringify(merged)).not.toContain("openedPage");
    });

    it("but not over a page another tab typed or cleared since", () => {
      const merged = mergeEditedCard(
        stored([{ claim: "A", id: "a", typedPage: "p. 10" }, { claim: "B", id: "b", typedPage: "" }]),
        sent([{ claim: "A", id: "a", openedPage: "p. 9" }, { claim: "B", id: "b", openedPage: "p. 9" }]),
        EDITED,
      );

      expect(merged.findings.map((f) => f.typedPage)).toEqual(["p. 10", ""]);
    });
  });
});

describe("no page reaches any prompt", () => {
  // 77 the AI's, 88 the student's, 344 and 99 checked, "Zed" a section heading.
  const sourceCard = {
    objective: "Whether workload predicts burnout.",
    method: {},
    pageCount: 12,
    printedPages: { c: "99" },
    findings: [
      { claim: "Alpha.", pageRef: "p. 77", id: "a", quote: "q", pdfPage: 4, section: null },
      { claim: "Beta.", pageRef: "p. 77", id: "b", typedPage: "p. 88" },
      { claim: "Gamma.", pageRef: "p. 77", id: "c", quote: "q", pdfPage: 5, section: null },
      { claim: "Delta.", pageRef: "§ Zed", id: "d", quote: "q", pdfPage: null, section: "Zed" },
    ],
  };
  const row = {
    id: "s1", title: "Workload", authors: [], year: 2019, publication: "PJE",
    access: ResearchSourceAccess.FULL_TEXT, state: ResearchSourceState.READ,
    sourceCard, cardPartialRead: false, position: 0,
    metadataVerified: true, pages: "341–352", cardEditedAt: new Date(),
  };
  const pack = () => ({ ...packFromSources([row] as never), assignedCount: 1 });
  const section = { title: "Review", slot: "literature-review", purpose: "p", avoid: "a", wordTarget: null };
  const drafting = () => ({
    section, sectionPack: pack(), researchQuestion: "Q?", field: null, level: "UNDERGRAD", paperType: "THESIS",
  });

  function expectNoPage(prompt: string) {
    expect(prompt).toContain("Alpha.");
    expect(prompt).not.toMatch(/p\. ?\d|§|Zed/);
  }

  beforeEach(() => {
    mocks.findMany.mockReset();
    mocks.findMany.mockResolvedValue([row]);
  });

  it("writes each finding as its claim alone, numbered or not", () => {
    const { packed } = pack();

    expect(renderPack(packed)).toContain("Findings:\n- Alpha.\n- Beta.\n- Gamma.\n- Delta.");
    expect(renderPack(packed, { numberFindings: true })).toContain(
      "[S1.1] Alpha.\n[S1.2] Beta.\n[S1.3] Gamma.\n[S1.4] Delta.",
    );
  });

  it("makes no card's notes longer than one with no pages at all", () => {
    const bare = { ...row, sourceCard: { ...sourceCard, findings: sourceCard.findings.map(({ claim, id }) => ({ claim, id })) } };

    expect(pack().packed[0].text).toBe(packFromSources([bare] as never).packed[0].text);
  });

  it("takes a page out of the card's own text too, and keeps the numbering", () => {
    const text = {
      ...sourceCard,
      objective: "Workload (p. 1).",
      method: { design: "Survey (p. 2)", sample: "412 (pp. 2-3)", instrument: "MBI (pg. 4)", setting: "Cebu [p. 5]", yearOfData: "2019 (p. 6)" },
      findings: [
        { claim: "Alpha (p. 12).", id: "a" },
        { claim: "(p. 13)", id: "b" },
        { claim: "Gamma (PDF p. 14)\n- (p. 15) again", id: "c", typedPage: "p. 88" },
      ],
      limitations: ["One region (p. 16).", "(p. 17)"],
      relevanceToQuestion: "Direct (page 18).",
    };
    const packed = packFromSources([{ ...row, sourceCard: text }] as never).packed;
    const notes = renderPack(packed, { numberFindings: true });

    expect(notes).toContain("Objective: Workload.\nMethod: Design: Survey; Sample: 412; Instrument: MBI; Setting: Cebu; Data year: 2019\n");
    expect(notes).toContain("[S1.1] Alpha.\n[S1.2] \n[S1.3] Gamma\n- again\nStated limitations: One region.\nRelevance to the question: Direct.");
    expect(notes).not.toMatch(/p(?:g|age)?\. ?\d/);
    expect(packed[0].findingIds).toEqual(["a", "b", "c"]);
    expect(row.sourceCard).toBe(sourceCard);
  });

  it("chat", async () => {
    const context = await buildResearchChatContext("u", "p", "T");

    expectNoPage(context!.document.extractedText!);
  });

  it("synthesis", () => {
    expectNoPage(buildSynthesisPrompt({ packed: pack().packed, researchQuestion: "Q?", field: null } as never, { strict: false }));
  });

  it("outline", () => {
    expectNoPage(buildOutlinePrompt({
      packed: pack().packed, sections: [section], paperType: "THESIS", level: "UNDERGRAD",
      field: null, researchQuestion: "Q?", synthesisDigest: "themes",
    } as never, { strict: false }));
  });

  it("draft, structure and coach", () => {
    expectNoPage(buildProsePrompt(drafting() as never, "DRAFT", { strict: false }));
    expectNoPage(buildProsePrompt(drafting() as never, "STRUCTURE", { strict: false }));
    expectNoPage(buildCoachPrompt({ ...drafting(), studentText: "" } as never, { strict: false }));
  });

  it("review", () => {
    expectNoPage(buildReviewPrompt({
      project: { title: "T" }, sections: [], synthesisDigest: "", sourcePack: pack(),
    } as never));
  });

  it("critique", () => {
    expectNoPage(buildCritiquePrompt({ ...drafting(), studentText: "Workload matters." } as never, { strict: false }));
  });
});
