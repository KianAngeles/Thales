// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

// The result line under "Fill in details with AI" after a confirmed fill.

const mocks = vi.hoisted(() => ({ quote: vi.fn(), fill: vi.fn() }));
vi.mock("@/src/features/research/actions/ai-source-details", () => ({
  quoteAiDetailsAction: mocks.quote,
  fillAiDetailsAction: mocks.fill,
}));

import { FillDetailsWithAi } from "@/src/features/research/ui/fill-details-with-ai";

beforeEach(() => {
  mocks.quote.mockResolvedValue({ credits: 12, sourceIds: ["s1", "s2", "s3"] });
});
afterEach(cleanup);

async function confirmWith(result: Record<string, unknown>) {
  mocks.fill.mockResolvedValue(result);
  render(<FillDetailsWithAi projectId="p1" sourceIds={["s1", "s2", "s3"]} />);
  fireEvent.click(screen.getByRole("button", { name: "Fill in details with AI for 3 papers" }));
  fireEvent.click(await screen.findByRole("button", { name: "Confirm" }));
  await waitFor(() => expect(mocks.fill).toHaveBeenCalledTimes(1));
  await waitFor(() => expect(screen.queryByRole("button", { name: "Confirm" })).toBeNull());
  return screen.getByRole("status");
}

it("says one paper was skipped because another tab is filling it in", async () => {
  const line = await confirmWith({ filled: 0, skipped: 1 });
  expect(line.textContent).toBe("1 paper was skipped because another tab is filling it in. You weren't charged for it.");
});

it("says why a higher price is shown, until it is cancelled", async () => {
  mocks.fill.mockResolvedValue({ message: "The price changed. Check it and try again.", quote: 15 });
  render(<FillDetailsWithAi projectId="p1" sourceIds={["s1", "s2", "s3"]} />);
  fireEvent.click(screen.getByRole("button", { name: "Fill in details with AI for 3 papers" }));
  fireEvent.click(await screen.findByRole("button", { name: "Confirm" }));

  expect((await screen.findByRole("alert")).textContent).toBe("The price changed. Check it and try again.");
  expect(screen.getByRole("status").textContent).toContain("up to 15 credits");
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  expect(screen.queryByRole("alert")).toBeNull();
});

it("says several papers were skipped, beside what was filled", async () => {
  const line = await confirmWith({ filled: 1, skipped: 2 });
  expect(line.textContent).toBe(
    "Filled in details for 1 paper. 2 papers were skipped because another tab is filling them in. You weren't charged for them.",
  );
});

it("says nothing about skipping when nothing was skipped", async () => {
  const line = await confirmWith({ filled: 3 });
  expect(line.textContent).toBe("Filled in details for 3 papers.");
});
