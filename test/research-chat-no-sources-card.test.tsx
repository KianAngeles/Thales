// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ChatNoSourcesCard } from "@/src/features/research/ui/chat-no-sources-card";
import type { NoSourcesCard } from "@/src/features/research/domain/chat-reply";

const mocks = vi.hoisted(() => ({ fetch: vi.fn(), refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: mocks.refresh }) }));

beforeEach(() => { vi.resetAllMocks(); vi.stubGlobal("fetch", mocks.fetch); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const ids = { projectId: "p1", sessionId: "s1", messageId: "m1" };
const card = (extra: Partial<NoSourcesCard> = {}): NoSourcesCard => ({
  kind: "no-sources", suggestQuery: "Sleep and memory",
  libraryMatches: [{ documentId: "d1", title: "My own paper" }, { documentId: "d2", title: "Second <b>paper</b>" }],
  libraryLive: { d1: { state: "addable", addedAt: "2026-03-04T10:00:00.000Z" }, d2: { state: "removed" } },
  ...extra,
});

it("looks as before with no Library matches", () => {
  render(<ChatNoSourcesCard card={{ kind: "no-sources", suggestQuery: "Sleep" }} onSearch={vi.fn()} {...ids} />);
  expect(screen.queryByText("From your Library")).toBeNull();
  expect(screen.queryByRole("button", { name: "Add to project" })).toBeNull();
  expect(screen.getByRole("button", { name: 'Find papers on "Sleep"' })).toBeTruthy();
});

it("adds ticked Library papers through the import route, then refreshes", async () => {
  mocks.fetch.mockResolvedValue(new Response(JSON.stringify({ results: [{ key: "library:d1", status: "added", sourceId: "s1" }] })));
  render(<ChatNoSourcesCard card={card()} onSearch={vi.fn()} {...ids} />);
  expect(screen.getByText("From your Library")).toBeTruthy();
  expect(screen.getByText("Added to your Library Mar 4, 2026")).toBeTruthy();
  expect(screen.getByText("Removed from your Library")).toBeTruthy();
  expect((screen.getByRole("checkbox", { name: /Second/ }) as HTMLInputElement).disabled).toBe(true);
  const add = screen.getByRole("button", { name: "Add to project" }) as HTMLButtonElement;
  expect(add.disabled).toBe(true);
  fireEvent.click(screen.getByRole("checkbox", { name: /My own paper/ }));
  fireEvent.click(add);
  await waitFor(() => expect(mocks.refresh).toHaveBeenCalled());
  const [url, init] = mocks.fetch.mock.calls[0];
  expect(url).toBe("/api/research/chat-papers/import");
  expect(JSON.parse(init.body)).toEqual({ ...ids, keys: ["library:d1"], acceptSimilar: [] });
  expect(screen.getByText("Added")).toBeTruthy();
  expect((screen.getByRole("checkbox", { name: /My own paper/ }) as HTMLInputElement).disabled).toBe(true);
});

it("shows Added, not In project, once a refresh makes the row in-project", async () => {
  mocks.fetch.mockResolvedValue(new Response(JSON.stringify({ results: [{ key: "library:d1", status: "added", sourceId: "s1" }] })));
  const { rerender } = render(<ChatNoSourcesCard card={card()} onSearch={vi.fn()} {...ids} />);
  fireEvent.click(screen.getByRole("checkbox", { name: /My own paper/ }));
  fireEvent.click(screen.getByRole("button", { name: "Add to project" }));
  await waitFor(() => expect(screen.getByText("Added")).toBeTruthy());
  rerender(<ChatNoSourcesCard card={card({ libraryLive: { d1: { state: "in-project", sourceId: "s1" }, d2: { state: "removed" } } })} onSearch={vi.fn()} {...ids} />);
  expect(screen.getByText("Added")).toBeTruthy();
  expect(screen.queryByText("In project")).toBeNull();
});

it("shows per-row outcomes for merged, cap and still-reading", async () => {
  mocks.fetch.mockResolvedValue(new Response(JSON.stringify({ results: [{ key: "library:d1", status: "cap" }] })));
  render(<ChatNoSourcesCard card={card({ libraryLive: {} })} onSearch={vi.fn()} {...ids} />);
  fireEvent.click(screen.getByRole("checkbox", { name: /My own paper/ }));
  fireEvent.click(screen.getByRole("button", { name: "Add to project" }));
  await waitFor(() => expect(screen.getByText("Not added: project is at 50 sources")).toBeTruthy());
});

it("truncates long titles and renders markup as text", () => {
  const { container } = render(<ChatNoSourcesCard card={card()} onSearch={vi.fn()} {...ids} />);
  expect(container.querySelector("b")).toBeNull();
  expect(screen.getByText("Second <b>paper</b>").className).toContain("truncate");
});

it("shows a Library row's added date in the student's time zone", () => {
  render(<ChatNoSourcesCard card={card({ libraryLive: { d1: { state: "addable", addedAt: "2026-03-04T02:00:00.000Z" } } })}
    onSearch={vi.fn()} {...ids} timeZone="America/Los_Angeles" />);
  expect(screen.getByText("Added to your Library Mar 3, 2026")).toBeTruthy();
});
