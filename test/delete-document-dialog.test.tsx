// @vitest-environment jsdom

import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/src/features/documents/actions/documents", () => ({
  deleteDocumentAction: vi.fn(),
}));

import { DeleteDocumentDialog } from "@/src/features/documents/ui/detail/delete-document-dialog";

afterEach(cleanup);

function renderDialog(researchUseCount?: number) {
  render(
    <DeleteDocumentDialog
      open
      onClose={() => {}}
      documentId="d1"
      title="Paper"
      summaryCount={0}
      flashcardCount={0}
      quizQuestionCount={0}
      {...(researchUseCount === undefined ? {} : { researchUseCount })}
    />,
  );
}

describe("DeleteDocumentDialog research warning", () => {
  it("says project when one research project uses the document", () => {
    renderDialog(1);
    expect(
      screen.getByText(
        "Used as a source in 1 research project. Those sources keep their citation and card, but lose the PDF.",
      ),
    ).toBeTruthy();
  });

  it("says projects for several", () => {
    renderDialog(3);
    expect(
      screen.getByText(
        "Used as a source in 3 research projects. Those sources keep their citation and card, but lose the PDF.",
      ),
    ).toBeTruthy();
  });

  it("shows no line for 0 or when the count is not passed", () => {
    renderDialog(0);
    expect(screen.queryByText(/Used as a source/)).toBeNull();
    cleanup();
    renderDialog();
    expect(screen.queryByText(/Used as a source/)).toBeNull();
    expect(screen.getByRole("button", { name: "Delete document" })).toBeTruthy();
  });
});
