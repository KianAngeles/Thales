// @vitest-environment jsdom

import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { buildAiUseAppendix } from "@/src/features/research/domain/ai-use-appendix";
import { buildReadinessReport } from "@/src/features/research/domain/readiness";
import { ReviewTab } from "@/src/features/research/ui/review-tab";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }));
vi.mock("@/src/features/research/actions/review", () => ({ generateProjectReviewAction: vi.fn() }));

afterEach(cleanup);

// The Review tab's References are the paper's, so they are cited-only too.
// Its empty state has to tell a project with sources what is missing.

function renderReview(sourceIds: string[]) {
  render(<ReviewTab
    projectId="p1" style="APA7" references={[]} archived={false} remaining={10}
    appendix={buildAiUseAppendix([])}
    sources={new Map(sourceIds.map((id) => [id, { id, label: "Chen 2023", title: "T " + id }]))}
    review={{
      report: buildReadinessReport({ researchQuestion: null, subQuestions: [], sources: [], sections: [] }),
      saved: null, revision: "r1", blocked: null, estimate: null,
    }}
  />);
}

it("asks for a source when the project has none", () => {
  renderReview([]);
  expect(screen.getByRole("link", { name: "Add a source" })).toBeTruthy();
  expect(screen.queryByRole("link", { name: "Download BibTeX" })).toBeNull();
});

it("says how a source becomes a reference when the project has sources but cites none", () => {
  renderReview(["a"]);
  expect(screen.getByText("No references yet. A source appears here once you cite it in your own writing.")).toBeTruthy();
  expect(screen.queryByRole("link", { name: "Add a source" })).toBeNull();
  expect(screen.queryByRole("link", { name: "Download BibTeX" })).toBeNull();
});
