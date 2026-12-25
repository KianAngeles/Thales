// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ plan: vi.fn(), next: vi.fn() }));
vi.mock("@/src/features/research/actions/source-cards", () => ({
  planMissingCardsAction: mocks.plan,
  generateNextMissingCardAction: mocks.next,
}));

import { BatchCardButton } from "@/src/features/research/ui/batch-card-button";
import { useReadingSourceIds } from "@/src/features/research/ui/card-reading-store";

function Reading() {
  return <p data-testid="reading">{[...useReadingSourceIds()].join(",")}</p>;
}

beforeEach(() => {
  mocks.plan.mockResolvedValue({
    plan: { count: 2, sourceIds: ["a", "b"], cardCredits: 40, remainingCredits: 900, allowanceCredits: 1000, resetsAt: "2026-12-10T00:00:00.000Z" },
  });
});
afterEach(() => { cleanup(); vi.clearAllMocks(); });

it("writes credit numbers with thousands separators", async () => {
  mocks.plan.mockResolvedValue({
    plan: { count: 2, sourceIds: ["a", "b"], cardCredits: 40, remainingCredits: 1250, allowanceCredits: 2000, resetsAt: "2026-12-10T00:00:00.000Z" },
  });
  render(<BatchCardButton projectId="p1" missingCardCount={2} />);
  fireEvent.click(screen.getByRole("button", { name: "Generate all missing cards" }));
  expect(await screen.findByText("You have 1,250 of 2,000 credits left today.")).toBeTruthy();
});

it("shows the papers it is reading as reading while it runs, and no longer once it ends", async () => {
  let finish!: (value: unknown) => void;
  mocks.next.mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }));
  render(<><BatchCardButton projectId="p1" missingCardCount={2} /><Reading /></>);
  fireEvent.click(screen.getByRole("button", { name: "Generate all missing cards" }));
  fireEvent.click(await screen.findByRole("button", { name: "Generate 2 cards · up to 80 credits" }));
  expect(screen.getByTestId("reading").textContent).toBe("a,b");
  await act(async () => { finish({ status: "done" }); });
  expect(screen.getByTestId("reading").textContent).toBe("");
});
