// @vitest-environment jsdom

import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

// Every credit number a student reads uses thousands separators.

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("@/src/features/research/actions/synthesis", () => ({ generateSynthesisAction: vi.fn() }));
vi.mock("@/src/features/research/actions/outline", () => ({
  addSectionAction: vi.fn(), createOutlineAction: vi.fn(), generateBriefsAction: vi.fn(),
}));
vi.mock("@/src/features/research/actions/review", () => ({ generateProjectReviewAction: vi.fn() }));

import { OutlineControls } from "@/src/features/research/ui/outline-panel";
import { ReviewRun } from "@/src/features/research/ui/review-run";
import { SynthesisPanel } from "@/src/features/research/ui/synthesis-panel";

afterEach(cleanup);

it("the synthesis panel", () => {
  render(<SynthesisPanel projectId="p" qualifyingCount={5} hasResult={false} price={1040} remainingCredits={1250} allowanceCredits={2000}>{null}</SynthesisPanel>);
  expect(screen.getByText("One generation. 1,250 of 2,000 credits left today.")).toBeTruthy();
});

it("the outline controls", () => {
  render(<OutlineControls projectId="p" sectionCount={5} briefCount={0} editedBriefCount={0} qualifyingCount={1}
    hasResearchQuestion hasSynthesis price={1040} remainingCredits={1250} allowanceCredits={2000} />);
  expect(screen.getByText("One generation for all 5 chapters. 1,250 of 2,000 credits left today.")).toBeTruthy();
});

it("the AI review's estimate", () => {
  render(<ReviewRun projectId="p" revision="r" estimate={1040} remaining={1250} hasSaved={false} blocked={null} />);
  expect(screen.getByRole("button", { name: "Run AI review · up to 1,040 credits" })).toBeTruthy();
  expect(screen.getByText("1,250 credits remaining")).toBeTruthy();
});
