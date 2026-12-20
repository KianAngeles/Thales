// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render } from "@testing-library/react";
import { EMPTY_SOURCE_CARD } from "@/src/features/research/domain/source-card";
import { SourceCardView } from "@/src/features/research/ui/source-card";

// #99. A card built under the first card prompt may carry filler where the
// paper is silent. It is not regenerated behind the student's back — that
// spends their allowance — so the card has to say so itself.

afterEach(cleanup);

function renderCard(predatesEmptyFields: boolean) {
  render(
    <SourceCardView
      card={{ ...EMPTY_SOURCE_CARD, objective: "Whether workload predicts burnout." }}
      provider="GROQ"
      model="groq-test"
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
          provider="GROQ" model="groq-test" degradedGrounding={false} generatedAt={null} editedAt={null}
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
        provider="GROQ"
        model="groq-test"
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
