// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { ChatPapersCard } from "@/src/features/research/ui/chat-papers-card";
import { ChatNoSourcesCard } from "@/src/features/research/ui/chat-no-sources-card";
import type { PaperCardRow, PapersCard } from "@/src/features/research/domain/chat-reply";

afterEach(cleanup);

const row = (n: number, extra: Partial<PaperCardRow> = {}): PaperCardRow => ({
  key: `k${n}`, provider: "openalex", externalId: `W${n}`, doi: null, title: `Paper ${n}`,
  authors: [{ family: "Doe", given: "J" }], year: 2020, publication: "Journal of Sleep", type: null,
  abstract: "Hidden abstract text", citedByCount: 1, isOpenAccess: false, pdfUrl: null, landingUrl: null, ...extra,
});
const card = (results: PaperCardRow[]): PapersCard =>
  ({ kind: "papers", query: "sleep memory", filters: {}, results, pages: [], failedProviders: [] });
const ids = { projectId: "p1", sessionId: "s1", messageId: "m1" };

it("renders the header and rows with authors, year, publication, access label and provider", () => {
  render(<ChatPapersCard card={card([row(1), row(2, { pdfUrl: "https://x/y.pdf" })])} {...ids} />);
  expect(screen.getByText('Papers for "sleep memory"')).toBeTruthy();
  expect(screen.getByText("2 results")).toBeTruthy();
  expect(screen.getAllByText("Doe · 2020 · Journal of Sleep").length).toBe(2);
  expect(screen.getByText("Abstract only")).toBeTruthy();
  expect(screen.getByText("Full text available")).toBeTruthy();
  expect(screen.getAllByText("OpenAlex").length).toBe(2);
  expect(screen.queryByText("Hidden abstract text")).toBeNull();
  expect(screen.queryByRole("button", { name: /show more/i })).toBeNull();
});

it("locks an In project row and leaves it out of the count", () => {
  render(<ChatPapersCard card={card([row(1), row(2, { projectMatch: { kind: "same", sourceId: "s", needsCard: false } })])} {...ids} />);
  const locked = screen.getByRole("checkbox", { name: /Paper 2/ }) as HTMLInputElement;
  expect(locked.disabled).toBe(true);
  expect(screen.getByText("In project")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Select all new" }));
  expect(screen.getByText("1 selected")).toBeTruthy();
  expect(screen.getByRole("button", { name: "Add 1 to project" })).toBeTruthy();
});

it("Add anyway enables a similar row and passes it as acceptSimilar", () => {
  const onAdd = vi.fn();
  render(<ChatPapersCard card={card([row(1, { projectMatch: { kind: "similar", sourceId: "s", needsCard: false } })])} {...ids} onAdd={onAdd} />);
  const box = screen.getByRole("checkbox", { name: /Paper 1/ }) as HTMLInputElement;
  expect(box.disabled).toBe(true);
  expect(screen.getByText("Similar title in project")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Select all new" }));
  expect(screen.getByText("0 selected")).toBeTruthy();
  fireEvent.click(screen.getByRole("checkbox", { name: "Add anyway" }));
  expect(box.disabled).toBe(false);
  fireEvent.click(box);
  fireEvent.click(screen.getByRole("button", { name: "Add 1 to project" }));
  expect(onAdd).toHaveBeenCalledWith(["k1"], ["k1"]);
});

it("shows the selected count on the add button and disables it at 0", () => {
  render(<ChatPapersCard card={card([row(1), row(2)])} {...ids} />);
  const add = () => screen.getByRole("button", { name: /^Add \d+ to project$/ }) as HTMLButtonElement;
  expect(add().textContent).toBe("Add 0 to project");
  expect(add().disabled).toBe(true);
  fireEvent.click(screen.getByRole("checkbox", { name: /Paper 1/ }));
  expect(add().textContent).toBe("Add 1 to project");
  expect(add().disabled).toBe(false);
  fireEvent.click(screen.getByRole("button", { name: "Select all new" }));
  expect(screen.getByText("2 selected")).toBeTruthy();
});

it("renders a script in a title as text", () => {
  const { container } = render(<ChatPapersCard card={card([row(1, { title: "<script>alert(1)</script>" })])} {...ids} />);
  expect(container.querySelector("script")).toBeNull();
  expect(screen.getByText("<script>alert(1)</script>")).toBeTruthy();
});

it("the no-sources card sends the suggested query as a search in one click", () => {
  const onSearch = vi.fn();
  render(<ChatNoSourcesCard card={{ kind: "no-sources", suggestQuery: "Sleep and memory" }} onSearch={onSearch} />);
  expect(screen.getByText("Add a few papers first so I can answer from them.")).toBeTruthy();
  fireEvent.click(within(document.body).getByRole("button", { name: 'Find papers on "Sleep and memory"' }));
  expect(onSearch).toHaveBeenCalledWith("Sleep and memory");
});
