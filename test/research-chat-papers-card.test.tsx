// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ChatPapersCard } from "@/src/features/research/ui/chat-papers-card";
import { ChatNoSourcesCard } from "@/src/features/research/ui/chat-no-sources-card";
import type { PaperCardRow, PapersCard } from "@/src/features/research/domain/chat-reply";

const mocks = vi.hoisted(() => ({ plan: vi.fn(), next: vi.fn(), fetch: vi.fn(), refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: mocks.refresh }) }));
vi.mock("@/src/features/research/actions/source-cards", () => ({
  planMissingCardsAction: mocks.plan, generateNextMissingCardAction: mocks.next,
}));

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal("fetch", mocks.fetch);
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const reply = (body: object, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status }));
const resetsAt = "2026-12-07T12:00:00.000Z";
const resetDate = new Date(resetsAt).toLocaleDateString(undefined, { month: "short", day: "numeric" });
const plan = (count: number, extra = {}) => ({ plan: { count, cardCredits: 40, remainingCredits: 640, allowanceCredits: 1000, resetsAt, ...extra } });
const added = (keys: string[]) => ({ results: keys.map((key) => ({ key, status: "added", sourceId: "src-" + key, title: "T" })) });
const importedBody = (call = 0) => JSON.parse(mocks.fetch.mock.calls[call][1].body);

async function addAll(count = 2) {
  const rows = Array.from({ length: count }, (_, i) => row(i + 1));
  render(<ChatPapersCard card={card(rows)} {...ids} />);
  fireEvent.click(screen.getByRole("button", { name: "Select all new" }));
  fireEvent.click(screen.getByRole("button", { name: `Add ${count} to project` }));
}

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

it("Add anyway enables a similar row and passes it as acceptSimilar", async () => {
  mocks.plan.mockResolvedValue({ message: "x" });
  mocks.fetch.mockReturnValueOnce(reply(added(["k1"])));
  render(<ChatPapersCard card={card([row(1, { projectMatch: { kind: "similar", sourceId: "s", needsCard: false } })])} {...ids} />);
  const box = screen.getByRole("checkbox", { name: /^Paper 1/ }) as HTMLInputElement;
  expect(box.disabled).toBe(true);
  expect(screen.getByText("Similar title in project")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Select all new" }));
  expect(screen.getByText("0 selected")).toBeTruthy();
  fireEvent.click(screen.getByRole("checkbox", { name: "Add anyway: Paper 1" }));
  expect(box.disabled).toBe(false);
  fireEvent.click(box);
  fireEvent.click(screen.getByRole("button", { name: "Add 1 to project" }));
  await waitFor(() => expect(mocks.fetch).toHaveBeenCalled());
  expect(importedBody()).toMatchObject({ keys: ["k1"], acceptSimilar: ["k1"] });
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

it("shows each outcome in place and retries only failed rows", async () => {
  let release: (value: Response) => void = () => {};
  mocks.fetch.mockReturnValueOnce(new Promise<Response>((resolve) => { release = resolve; }));
  mocks.plan.mockResolvedValue({ message: "No full text to read." });
  render(<ChatPapersCard card={card([1, 2, 3, 4, 5].map((n) => row(n)))} {...ids} />);
  fireEvent.click(screen.getByRole("button", { name: "Select all new" }));
  fireEvent.click(screen.getByRole("button", { name: "Add 5 to project" }));
  expect(screen.getByRole("button", { name: "Adding…" })).toBeTruthy();
  expect(mocks.fetch.mock.calls[0][0]).toBe("/api/research/chat-papers/import");
  expect(importedBody()).toEqual({ ...ids, keys: ["k1", "k2", "k3", "k4", "k5"], acceptSimilar: [] });
  release(new Response(JSON.stringify({ results: [
    { key: "k1", status: "added", sourceId: "s1" }, { key: "k2", status: "already", sourceId: "s2" },
    { key: "k3", status: "similar", sourceId: "s3" }, { key: "k4", status: "failed" }, { key: "k5", status: "unknown" },
  ] })));
  expect(await screen.findByText("Added")).toBeTruthy();
  expect(screen.getByText("Already in project")).toBeTruthy();
  expect(screen.getByText("Similar title: not added")).toBeTruthy();
  expect(screen.getAllByText("Couldn't add this one").length).toBe(2);
  expect(screen.getAllByRole("button", { name: "Try again" }).length).toBe(1);
  expect(screen.getByText("1 added, 4 not added")).toBeTruthy();
  mocks.fetch.mockReturnValueOnce(reply({ results: [{ key: "k4", status: "added", sourceId: "s4" }] }));
  fireEvent.click(screen.getByRole("button", { name: "Try again" }));
  await waitFor(() => expect(screen.getByText("2 added, 3 not added")).toBeTruthy());
  expect(importedBody(1).keys).toEqual(["k4"]);
});

it("says 5 added, 5 not added when the project is at 50 sources", async () => {
  mocks.plan.mockResolvedValue({ message: "x" });
  const keys = Array.from({ length: 10 }, (_, i) => "k" + (i + 1));
  mocks.fetch.mockReturnValueOnce(reply({ results: keys.map((key, i) =>
    i < 5 ? { key, status: "added", sourceId: "s" + i } : { key, status: i === 5 ? "cap" : "not-tried" }) }));
  addAll(10);
  expect(await screen.findByText("5 added, 5 not added: project is at 50 sources")).toBeTruthy();
  expect(screen.getAllByText("Not added: project is at 50 sources").length).toBe(5);
});

it("quotes the plan's numbers and runs nothing until Read papers is pressed", async () => {
  mocks.fetch.mockReturnValueOnce(reply(added(["k1", "k2", "k3"])));
  mocks.plan.mockResolvedValue(plan(2));
  addAll(3);
  expect(await screen.findByText("Read the 2 new papers so I can answer from them? Uses up to 80 credits. You have 640 left.")).toBeTruthy();
  const formData = mocks.plan.mock.calls[0][1] as FormData;
  expect(formData.get("projectId")).toBe("p1");
  expect(formData.getAll("onlySourceIds")).toEqual(["src-k1", "src-k2", "src-k3"]);
  expect(screen.getByRole("button", { name: "Not now" })).toBeTruthy();
  expect(mocks.next).not.toHaveBeenCalled();
});

it("shows only the plan's message, with nothing to press, when nothing can be read", async () => {
  mocks.fetch.mockReturnValueOnce(reply(added(["k1", "k2"])));
  mocks.plan.mockResolvedValue({ message: "There is no full text to read for these papers yet. Add their PDFs in Sources to read them." });
  addAll(2);
  expect(await screen.findByText(/There is no full text to read/)).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Read papers" })).toBeNull();
  expect(mocks.next).not.toHaveBeenCalled();
});

it("reads with onlySourceIds, shows progress, and finishes", async () => {
  mocks.fetch.mockReturnValueOnce(reply(added(["k1", "k2"])));
  mocks.plan.mockResolvedValue(plan(2));
  mocks.next
    .mockResolvedValueOnce({ status: "saved", sourceId: "src-k1", title: "T", partialRead: false, remaining: 1 })
    .mockResolvedValueOnce({ status: "saved", sourceId: "src-k2", title: "T", partialRead: false, remaining: 0 })
    .mockResolvedValueOnce({ status: "done" });
  addAll(2);
  fireEvent.click(await screen.findByRole("button", { name: "Read papers" }));
  expect(await screen.findByText("All 2 read. Ask me about them, or add them to a part.")).toBeTruthy();
  expect(mocks.next).toHaveBeenNthCalledWith(1, "p1", [], ["src-k1", "src-k2"]);
  expect(screen.queryByRole("button", { name: /part/i })).toBeNull();
});

it("Stop ends the loop after the card in flight", async () => {
  mocks.fetch.mockReturnValueOnce(reply(added(["k1", "k2", "k3"])));
  mocks.plan.mockResolvedValue(plan(3));
  let finishFirst: (value: unknown) => void = () => {};
  mocks.next.mockReturnValueOnce(new Promise((resolve) => { finishFirst = resolve; }));
  addAll(3);
  fireEvent.click(await screen.findByRole("button", { name: "Read papers" }));
  expect(await screen.findByText("Reading 1 of 3…")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Stop" }));
  finishFirst({ status: "saved", sourceId: "src-k1", title: "T", partialRead: false, remaining: 2 });
  expect(await screen.findByText("Stopped. 1 of 3 read.")).toBeTruthy();
  expect(mocks.next).toHaveBeenCalledTimes(1);
});

it("stops on out of credits with the counts and the return date, and does not retry", async () => {
  mocks.fetch.mockReturnValueOnce(reply(added(["k1", "k2", "k3", "k4", "k5"])));
  mocks.plan.mockResolvedValue(plan(5));
  mocks.next
    .mockResolvedValueOnce({ status: "saved", sourceId: "a", title: "T", partialRead: false, remaining: 4 })
    .mockResolvedValueOnce({ status: "saved", sourceId: "b", title: "T", partialRead: false, remaining: 3 })
    .mockResolvedValueOnce({ status: "stopped", message: "You are out of credits.", reason: "out-of-credits" });
  addAll(5);
  fireEvent.click(await screen.findByRole("button", { name: "Read papers" }));
  expect(await screen.findByText(`Stopped: out of credits. 2 of 5 read; 3 left. Credits return ${resetDate}.`)).toBeTruthy();
  expect(screen.queryByRole("button", { name: /read papers|try again|retry/i })).toBeNull();
  expect(mocks.next).toHaveBeenCalledTimes(3);
});

it("Not now collapses to a line whose Read them reopens the quote", async () => {
  mocks.fetch.mockReturnValueOnce(reply(added(["k1", "k2"])));
  mocks.plan.mockResolvedValue(plan(2));
  addAll(2);
  fireEvent.click(await screen.findByRole("button", { name: "Not now" }));
  expect(screen.getByText("Added 2 papers. 2 not read yet.")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Read them" }));
  expect(await screen.findByText(/Read the 2 new papers/)).toBeTruthy();
  expect(mocks.plan).toHaveBeenCalledTimes(2);
  expect(mocks.next).not.toHaveBeenCalled();
});

it("after a reload, shows the unread line for rows whose needsCard is true", async () => {
  mocks.plan.mockResolvedValue(plan(1));
  const match = (needsCard: boolean, id: string) => ({ projectMatch: { kind: "same" as const, sourceId: id, needsCard } });
  render(<ChatPapersCard card={card([row(1, match(true, "u1")), row(2, match(false, "r2")), row(3)])} {...ids} />);
  expect(screen.getByText("1 paper in this list not read yet.")).toBeTruthy();
  expect(mocks.plan).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Read them" }));
  expect(await screen.findByText(/Read the 1 new paper so I can answer from it\?/)).toBeTruthy();
  expect((mocks.plan.mock.calls[0][1] as FormData).getAll("onlySourceIds")).toEqual(["u1"]);
});

it("Show more replaces the rows with the returned card and hides at 25", async () => {
  const withPages = { ...card([row(1), row(2)]), pages: [{ provider: "openalex", limit: 15, cursor: "c" }] };
  mocks.fetch.mockReturnValueOnce(reply({ card: { ...card(Array.from({ length: 25 }, (_, i) => row(i + 1))), pages: [] } }));
  render(<ChatPapersCard card={withPages} {...ids} />);
  fireEvent.click(screen.getByRole("button", { name: "Show more" }));
  expect(mocks.fetch.mock.calls[0][0]).toBe("/api/research/chat-papers/more");
  expect(importedBody()).toEqual(ids);
  expect(await screen.findByText("25 results")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Show more" })).toBeNull();
});

it("hides Show more and disables Add without a session or message id", () => {
  const withPages = { ...card([row(1)]), pages: [{ provider: "openalex", limit: 15, cursor: "c" }] };
  render(<ChatPapersCard card={withPages} {...ids} sessionId="" />);
  expect(screen.queryByRole("button", { name: "Show more" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Select all new" }));
  expect((screen.getByRole("button", { name: "Add 1 to project" }) as HTMLButtonElement).disabled).toBe(true);
  expect(mocks.fetch).not.toHaveBeenCalled();
});

const pagesCard = (results: PaperCardRow[]) => ({ ...card(results), pages: [{ provider: "openalex", limit: 15, cursor: "c" }] });

it("disables Show more and Try again while a read is running", async () => {
  mocks.fetch.mockReturnValueOnce(reply({ results: [
    { key: "k1", status: "added", sourceId: "src-k1" }, { key: "k2", status: "failed" },
  ] }));
  mocks.plan.mockResolvedValue(plan(1));
  mocks.next.mockReturnValueOnce(new Promise(() => {}));
  render(<ChatPapersCard card={pagesCard([row(1), row(2)])} {...ids} />);
  fireEvent.click(screen.getByRole("button", { name: "Select all new" }));
  fireEvent.click(screen.getByRole("button", { name: "Add 2 to project" }));
  fireEvent.click(await screen.findByRole("button", { name: "Read papers" }));
  expect(await screen.findByText("Reading 1 of 1…")).toBeTruthy();
  expect((screen.getByRole("button", { name: "Show more" }) as HTMLButtonElement).disabled).toBe(true);
  expect((screen.getByRole("button", { name: "Try again" }) as HTMLButtonElement).disabled).toBe(true);
});

it("refreshes the router after an import that added something, not after one that added nothing", async () => {
  mocks.plan.mockResolvedValue({ message: "x" });
  mocks.fetch.mockReturnValueOnce(reply({ results: [{ key: "k1", status: "failed" }] }));
  mocks.fetch.mockReturnValueOnce(reply(added(["k1"])));
  addAll(1);
  await screen.findByText("Couldn't add this one");
  expect(mocks.refresh).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Try again" }));
  await waitFor(() => expect(mocks.refresh).toHaveBeenCalledTimes(1));
});

it("does not render a Find papers button for a one- or two-character suggestion", () => {
  render(<ChatNoSourcesCard card={{ kind: "no-sources", suggestQuery: " ab " }} onSearch={vi.fn()} />);
  expect(screen.queryByRole("button", { name: /Find papers/ })).toBeNull();
});

it("the no-sources card with sources says none have been read and opens Sources", () => {
  const onSearch = vi.fn();
  const { rerender } = render(<ChatNoSourcesCard card={{ kind: "no-sources", suggestQuery: "Sleep", sourceCount: 5 }} onSearch={onSearch} sourcesHref="/x?panel=sources" />);
  expect(screen.getByText("None of your 5 sources has been read yet, so I can't answer from them. Add their PDFs and read them in Sources, then ask again.")).toBeTruthy();
  expect(screen.getByRole("link", { name: "Open Sources" }).getAttribute("href")).toBe("/x?panel=sources");
  fireEvent.click(screen.getByRole("button", { name: 'Find papers on "Sleep"' }));
  expect(onSearch).toHaveBeenCalledWith("Sleep");
  rerender(<ChatNoSourcesCard card={{ kind: "no-sources", suggestQuery: "Sleep", sourceCount: 1 }} onSearch={onSearch} sourcesHref="/x?panel=sources" />);
  expect(screen.getByText("Your 1 source hasn't been read yet, so I can't answer from it. Add its PDF and read it in Sources, then ask again.")).toBeTruthy();
  rerender(<ChatNoSourcesCard card={{ kind: "no-sources", suggestQuery: "Sleep", sourceCount: 0 }} onSearch={onSearch} sourcesHref="/x?panel=sources" />);
  expect(screen.getByText("Add a few papers first so I can answer from them.")).toBeTruthy();
  expect(screen.queryByRole("link", { name: "Open Sources" })).toBeNull();
});

it("uses singular wording for one result, one added paper and one unread paper", async () => {
  mocks.plan.mockResolvedValue(plan(1));
  mocks.fetch.mockReturnValueOnce(reply(added(["k1"])));
  addAll(1);
  expect(screen.getByText("1 result")).toBeTruthy();
  expect(await screen.findByText("Read the 1 new paper so I can answer from it? Uses up to 40 credits. You have 640 left.")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Not now" }));
  expect(screen.getByText("Added 1 paper. 1 not read yet.")).toBeTruthy();
});

it("after a reload, the unread line does not claim the papers were just added", () => {
  const match = (id: string) => ({ projectMatch: { kind: "same" as const, sourceId: id, needsCard: true } });
  const { unmount } = render(<ChatPapersCard card={card([row(1, match("u1"))])} {...ids} />);
  expect(screen.getByText("1 paper in this list not read yet.")).toBeTruthy();
  unmount();
  render(<ChatPapersCard card={card([row(1, match("u1")), row(2, match("u2"))])} {...ids} />);
  expect(screen.getByText("2 papers in this list not read yet.")).toBeTruthy();
});

it("offers Add anyway on a row that came back similar from an import", async () => {
  mocks.plan.mockResolvedValue({ message: "x" });
  mocks.fetch.mockReturnValueOnce(reply({ results: [{ key: "k1", status: "similar", sourceId: "s9" }] }));
  addAll(1);
  expect(await screen.findByText("Similar title: not added")).toBeTruthy();
  fireEvent.click(screen.getByRole("checkbox", { name: "Add anyway: Paper 1" }));
  const box = screen.getByRole("checkbox", { name: /^Paper 1/ }) as HTMLInputElement;
  expect(box.disabled).toBe(false);
  fireEvent.click(box);
  mocks.fetch.mockReturnValueOnce(reply(added(["k1"])));
  fireEvent.click(screen.getByRole("button", { name: "Add 1 to project" }));
  await waitFor(() => expect(mocks.fetch).toHaveBeenCalledTimes(2));
  expect(importedBody(1)).toMatchObject({ keys: ["k1"], acceptSimilar: ["k1"] });
});

it("sticks the footer above the chat composer", () => {
  const { container } = render(<ChatPapersCard card={card([row(1)])} {...ids} />);
  const footer = container.querySelector("footer");
  expect(footer?.className).toContain("sticky");
  expect(footer?.className).toContain("bottom-[var(--chat-composer-height,0px)]");
});
