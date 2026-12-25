import { beforeEach, describe, expect, it, vi } from "vitest";
import { ResearchSourceAccess, ResearchSourceState } from "@prisma/client";

// Only a checked page or one the student typed is ever shown, and no prompt's
// notes carry a page at all.

const mocks = vi.hoisted(() => ({ findMany: vi.fn() }));

vi.mock("@/src/lib/db/client", () => ({
  prisma: { researchSource: { findMany: mocks.findMany } },
}));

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
  const sent = (findings: unknown[]) => readSourceCard({ objective: "O", findings })!;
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
      sent([{ claim: "B reworded", pageRef: "p. 2" }, { claim: "A", pageRef: "p. 1" }]),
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
