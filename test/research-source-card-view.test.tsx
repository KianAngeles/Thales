// @vitest-environment jsdom

import { afterEach, describe, expect, it } from "vitest";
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
