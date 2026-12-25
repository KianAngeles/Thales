// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { buildMatrix } from "@/src/features/research/domain/matrix";
import { EMPTY_SOURCE_CARD } from "@/src/features/research/domain/source-card";
import { SourceCardView } from "@/src/features/research/ui/source-card";
import { LiteratureMatrix } from "@/src/features/research/ui/literature-matrix";
import { SourceCardPanel } from "@/src/features/research/ui/source-card-editor";

const generate = vi.hoisted(() => vi.fn<() => Promise<object>>(async () => ({})));
const save = vi.hoisted(() => vi.fn<(state: unknown, data: FormData) => Promise<object>>(async () => ({})));

vi.mock("@/src/features/research/actions/source-cards", () => ({
  generateSourceCardAction: generate,
  generateSourceCardFromPdfAction: vi.fn(async () => ({})),
  updateSourceCardAction: save,
}));

const pageSource = { metadataVerified: false, pages: null, cardEditedAt: null };

// #99. A card built under the first card prompt may carry filler where the
// paper is silent. It is not regenerated behind the student's back — that
// spends their allowance — so the card has to say so itself.

afterEach(cleanup);

function renderCard(predatesEmptyFields: boolean) {
  render(
    <SourceCardView
      card={{ ...EMPTY_SOURCE_CARD, objective: "Whether workload predicts burnout." }}
      pageSource={pageSource}
      provider="GROQ"
      degradedGrounding={false}
      generatedAt={null}
      editedAt={null}
      predatesEmptyFields={predatesEmptyFields}
    />,
  );

  return document.body.textContent ?? "";
}

describe("a card from the old card rules", () => {
  it("says it may hold filler, and what regenerating costs", () => {
    const text = renderCard(true);

    expect(text).toContain("built before cards could leave a field empty");
    expect(text).toContain("spends one generation");
  });

  it("says nothing of the sort for a current card", () => {
    expect(renderCard(false)).not.toContain("built before cards could leave");
  });
});

describe("findings", () => {
  it("keys findings by id, so two findings with the same claim both render cleanly", () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const finding = { claim: "Workload predicted burnout.", pageRef: "", quote: "", pdfPage: null, section: null };
    try {
      render(
        <SourceCardView
          card={{ ...EMPTY_SOURCE_CARD, findings: [{ ...finding, id: "f1" }, { ...finding, id: "f2" }] }}
          pageSource={pageSource} provider="GROQ" degradedGrounding={false} generatedAt={null} editedAt={null}
        />,
      );
      expect(document.body.textContent?.split("Workload predicted burnout.").length).toBe(3);
      expect(error.mock.calls.some((call) => String(call[0]).includes("same key"))).toBe(false);
    } finally {
      error.mockRestore();
    }
  });
});

describe("the note on a partial read", () => {
  function renderPartial(parts: Record<string, unknown>, partialRead = true) {
    render(
      <SourceCardView
        card={{ ...EMPTY_SOURCE_CARD, objective: "Whether workload predicts burnout.", ...parts }}
        pageSource={pageSource}
        provider="GROQ"
        degradedGrounding={false}
        partialRead={partialRead}
        generatedAt={null}
        editedAt={null}
      />,
    );

    return document.body.textContent ?? "";
  }

  it("says which parts the card was written from and which were skipped", () => {
    const text = renderPartial({
      readParts: ["abstract", "introduction", "methods", "results", "discussion"],
      skippedParts: ["literature"],
    });

    expect(text).toContain(
      "This card was written from the abstract, introduction, methods, results and discussion. The literature review was skipped.",
    );
    // The old note would say the results were not read, which is untrue here.
    expect(text).not.toContain("The middle, where results usually are, was not read");
  });

  it("keeps today's note for a card from before parts were stored", () => {
    const text = renderPartial({});

    expect(text).toContain("written from its beginning and end");
    expect(text).toContain("The middle, where results usually are, was not read");
  });

  it("keeps today's note for a start-and-end fallback card", () => {
    const text = renderPartial({ readParts: null, skippedParts: null });

    expect(text).toContain("written from its beginning and end");
  });

  it("says nothing when the whole paper was read", () => {
    const text = renderPartial(
      { readParts: ["abstract", "results"], skippedParts: ["literature"] },
      false,
    );

    expect(text).not.toContain("This card was written from");
    expect(text).not.toContain("beginning and end");
  });
});

describe("the page beside a finding", () => {
  const blank = { quote: "", pdfPage: null, section: null };
  const card = {
    ...EMPTY_SOURCE_CARD,
    findings: [
      { ...blank, claim: "Located.", pageRef: "p. 77", id: "a", pdfPage: 4 },
      { ...blank, claim: "Unlocated.", pageRef: "p. 66", id: "b" },
      { ...blank, claim: "Typed.", pageRef: "p. 55", id: "c", typedPage: "p. 9" },
    ],
  };

  it("is the checked or typed one on the card, never the AI's", () => {
    render(
      <SourceCardView card={card} pageSource={pageSource} provider={null}
        degradedGrounding={false} generatedAt={null} editedAt={null} />,
    );
    const items = screen.getAllByRole("listitem").map((item) => item.textContent);

    expect(items).toEqual(["Located.PDF p. 4", "Unlocated.", "Typed.p. 9"]);
  });

  function openEditor() {
    save.mockClear();
    render(
      <SourceCardPanel sourceId="s1" card={card} cardVersion="v1" pageSource={pageSource} blocker={null}
        canReadPdfDirectly={false} cardCredits={4}>
        <p>card</p>
      </SourceCardPanel>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Correct this card" }));
  }

  const field = (number: number) =>
    screen.getByLabelText(`Page reference for finding ${number}`) as HTMLInputElement;

  async function saved() {
    fireEvent.click(screen.getByRole("button", { name: "Save card" }));
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));

    return JSON.parse(String(save.mock.calls[0][1].get("card"))).findings;
  }

  it("opens the editor with the checked or typed page, and sends none of them back as typed", async () => {
    openEditor();

    expect([field(1).value, field(2).value, field(3).value]).toEqual(["PDF p. 4", "", "p. 9"]);

    const findings = await saved();

    expect(findings.map((finding: { typedPage?: unknown }) => finding.typedPage)).toEqual([null, null, null]);
    // Only the page the student had typed goes along, for when no stored finding matches.
    expect(findings.map((finding: { openedPage?: string }) => finding.openedPage)).toEqual([undefined, undefined, "p. 9"]);
    expect(findings.map((finding: { pageRef: string }) => finding.pageRef)).toEqual(["p. 77", "p. 66", "p. 55"]);
  });

  it("sends only the pages the student changed, including a cleared one and a new finding's", async () => {
    openEditor();
    fireEvent.change(field(1), { target: { value: "" } });
    fireEvent.change(screen.getByLabelText("Finding 1"), { target: { value: "Reworded." } });
    fireEvent.change(field(2), { target: { value: "p. 3" } });
    fireEvent.change(field(3), { target: { value: "p. 10" } });
    fireEvent.change(field(3), { target: { value: "p. 9" } });
    fireEvent.click(screen.getByRole("button", { name: "Add a finding" }));
    fireEvent.change(screen.getByLabelText("Finding 4"), { target: { value: "New." } });
    fireEvent.change(field(4), { target: { value: "p. 12" } });

    const findings = await saved();

    expect(findings.map((finding: { typedPage?: string }) => finding.typedPage)).toEqual([
      "", "p. 3", null, "p. 12",
    ]);
    expect(findings.map((finding: { id: string }) => finding.id)).toEqual(["a", "b", "c", ""]);
  });

  it("names findings from before ids by their place, and a new one not at all", async () => {
    save.mockClear();
    render(
      <SourceCardPanel sourceId="s1" card={{ ...card, findings: card.findings.map((finding) => ({ ...finding, id: "" })) }}
        cardVersion="v1" pageSource={pageSource} blocker={null} canReadPdfDirectly={false} cardCredits={4}>
        <p>card</p>
      </SourceCardPanel>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Correct this card" }));
    fireEvent.click(screen.getAllByRole("button", { name: "Remove" })[0]);
    fireEvent.click(screen.getByRole("button", { name: "Add a finding" }));
    fireEvent.change(screen.getByLabelText("Finding 3"), { target: { value: "New." } });

    expect((await saved()).map((finding: { id: string }) => finding.id)).toEqual(["old-1", "old-2", ""]);
  });

  it("sends along the pages kept on a card edited by hand before pages were told apart", async () => {
    save.mockClear();
    render(
      <SourceCardPanel sourceId="s1" card={card} cardVersion="v1" pageSource={{ ...pageSource, cardEditedAt: new Date() }} blocker={null}
        canReadPdfDirectly={false} cardCredits={4}>
        <p>card</p>
      </SourceCardPanel>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Correct this card" }));

    expect((await saved()).map((finding: { openedPage?: string }) => finding.openedPage)).toEqual(["p. 77", "p. 66", "p. 9"]);
  });
});

describe("a page the AI wrote inside the card's own text", () => {
  const card = {
    ...EMPTY_SOURCE_CARD,
    objective: "Workload (p. 1).",
    method: { ...EMPTY_SOURCE_CARD.method, sample: "412 teachers (p. 2)" },
    findings: [
      { claim: "Scores rose (p. 12).", pageRef: "", id: "a", quote: "", pdfPage: 4, section: null },
      { claim: "(p. 13)", pageRef: "", id: "b", quote: "", pdfPage: null, section: null },
    ],
    limitations: ["One region (p. 16).", "(p. 17)"],
    relevanceToQuestion: "Direct (page 18).",
  };
  const show = (editedAt: Date | null) => render(
    <SourceCardView card={card} pageSource={{ ...pageSource, cardEditedAt: editedAt }} provider={null}
      degradedGrounding={false} generatedAt={null} editedAt={editedAt} />,
  );

  it("is left out of a card nobody edited, and the checked page still shows", () => {
    show(null);
    const text = document.body.textContent;

    expect(screen.getAllByRole("listitem").map((item) => item.textContent)).toEqual(["Scores rose.PDF p. 4", "One region."]);
    expect(text).toContain("Workload.");
    expect(text).toContain("412 teachers");
    expect(text).toContain("Direct.");
    expect(text).not.toMatch(/\((?:p\.|page)/);
  });

  it("may leave two entries reading the same, which both still show", () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const blank = { pageRef: "", id: "", quote: "", pdfPage: null, section: null };
      const same = {
        ...EMPTY_SOURCE_CARD,
        findings: [{ ...blank, claim: "Same (p. 1)." }, { ...blank, claim: "Same (p. 2)." }],
        limitations: ["Small (p. 1).", "Small (p. 2)."],
      };
      render(
        <>
          <SourceCardView card={same} pageSource={pageSource} provider={null} degradedGrounding={false} generatedAt={null} editedAt={null} />
          <LiteratureMatrix projectTitle="P" rows={buildMatrix([{
            id: "s1", title: "T", authors: [], year: 2020, access: "FULL_TEXT", state: "READ", sourceCard: same, cardEditedAt: null,
          }])} />
        </>,
      );
      expect(screen.getAllByText("Same.")).toHaveLength(4);
      expect(error.mock.calls.filter((call) => String(call[0]).includes("same key"))).toEqual([]);
    } finally {
      error.mockRestore();
    }
  });

  it("stays on a card edited by hand, since the student may have written it", () => {
    show(new Date());

    expect(screen.getAllByRole("listitem").map((item) => item.textContent)).toEqual([
      "Scores rose (p. 12).PDF p. 4", "(p. 13)", "One region (p. 16).", "(p. 17)",
    ]);
  });

  it("is still in the editor, and is saved unless the student removes it", async () => {
    save.mockClear();
    render(
      <SourceCardPanel sourceId="s1" card={card} cardVersion="v1" pageSource={pageSource} blocker={null}
        canReadPdfDirectly={false} cardCredits={4}>
        <p>card</p>
      </SourceCardPanel>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Correct this card" }));

    expect((screen.getByLabelText("Finding 1") as HTMLTextAreaElement).value).toBe("Scores rose (p. 12).");
    fireEvent.click(screen.getByRole("button", { name: "Save card" }));
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    expect(JSON.parse(String(save.mock.calls[0][1].get("card")))).toMatchObject({
      objective: card.objective, method: card.method, limitations: card.limitations,
      findings: [{ claim: "Scores rose (p. 12)." }, { claim: "(p. 13)" }],
    });
  });
});

describe("an editor whose card changed in another tab", () => {
  const CHANGED = "This card changed since you opened it. Copy what you need, then reload the page.";
  const card = { ...EMPTY_SOURCE_CARD, objective: "First" };
  const panel = (objective: string, version: string) => (
    <SourceCardPanel sourceId="s1" card={{ ...card, objective }} cardVersion={version} pageSource={pageSource} blocker={null}
      canReadPdfDirectly={false} cardCredits={4}>
      <p>card</p>
    </SourceCardPanel>
  );
  const objective = () => screen.getByLabelText("What the paper set out to do") as HTMLTextAreaElement;

  it("sends the version it opened with, and keeps what was typed when it is refused", async () => {
    save.mockReset().mockResolvedValue({ message: CHANGED });
    const { rerender } = render(panel("First", "v1"));
    fireEvent.click(screen.getByRole("button", { name: "Correct this card" }));
    fireEvent.change(objective(), { target: { value: "Mine" } });
    // The page refreshed behind the open editor.
    rerender(panel("Newer", "v2"));
    fireEvent.click(screen.getByRole("button", { name: "Save card" }));

    expect(await screen.findByText(CHANGED)).toBeTruthy();
    expect(save.mock.calls[0][1].get("cardVersion")).toBe("v1");
    expect(objective().value).toBe("Mine");
  });

  it("sends the page's new version the next time it opens", async () => {
    save.mockReset().mockResolvedValue({ saved: true });
    const { rerender } = render(panel("First", "v1"));
    fireEvent.click(screen.getByRole("button", { name: "Correct this card" }));
    fireEvent.click(screen.getByRole("button", { name: "Save card" }));
    await screen.findByRole("button", { name: "Correct this card" });
    rerender(panel("First", "v2"));
    fireEvent.click(screen.getByRole("button", { name: "Correct this card" }));
    fireEvent.click(screen.getByRole("button", { name: "Save card" }));

    await waitFor(() => expect(save).toHaveBeenCalledTimes(2));
    expect(save.mock.calls[1][1].get("cardVersion")).toBe("v2");
  });

  it("announces the refusal beside the Save button, not above a long card", async () => {
    save.mockReset().mockResolvedValue({ message: CHANGED });
    render(panel("First", "v1"));
    fireEvent.click(screen.getByRole("button", { name: "Correct this card" }));
    fireEvent.click(screen.getByRole("button", { name: "Save card" }));

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toBe(CHANGED);
    expect(alert.nextElementSibling?.contains(screen.getByRole("button", { name: "Save card" }))).toBe(true);
  });

  it("drops an old refusal when the editor is cancelled and opened again", async () => {
    save.mockReset().mockResolvedValue({ message: CHANGED });
    render(panel("First", "v1"));
    fireEvent.click(screen.getByRole("button", { name: "Correct this card" }));
    fireEvent.click(screen.getByRole("button", { name: "Save card" }));
    await screen.findByText(CHANGED);
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    fireEvent.click(screen.getByRole("button", { name: "Correct this card" }));

    expect(screen.queryByText(CHANGED)).toBeNull();
  });

  // Next sends one action at a time from a tab, so an edit saved during a
  // reading would only be sent after it, and lose.
  it("can't start an edit while this tab is reading the paper", async () => {
    generate.mockReturnValueOnce(new Promise(() => {}));
    render(panel("First", "v1"));
    fireEvent.click(screen.getByRole("button", { name: /^Regenerate card/ }));

    await waitFor(() => expect((screen.getByRole("button", { name: "Correct this card" }) as HTMLButtonElement).disabled).toBe(true));
  });
});
