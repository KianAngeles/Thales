// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { StrictMode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ChatPapersCard } from "@/src/features/research/ui/chat-papers-card";
import { ChatNoSourcesCard } from "@/src/features/research/ui/chat-no-sources-card";
import { readResearchCard, type PaperCardRow, type PapersCard } from "@/src/features/research/domain/chat-reply";
import { ADDRESS, InstantXhr } from "@/test/support/fake-upload";

const mocks = vi.hoisted(() => ({ plan: vi.fn(), next: vi.fn(), fetch: vi.fn(), refresh: vi.fn(), attach: vi.fn(), start: vi.fn() }));
vi.mock("@/src/features/research/actions/scholar", () => ({ attachScholarPdfAction: mocks.attach }));
vi.mock("@/src/features/documents/actions/pdf-upload", () => ({ startPdfUploadAction: mocks.start }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: mocks.refresh }) }));
vi.mock("@/src/features/research/actions/source-cards", () => ({
  planMissingCardsAction: mocks.plan, generateNextMissingCardAction: mocks.next,
}));

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal("fetch", mocks.fetch);
  vi.stubGlobal("XMLHttpRequest", InstantXhr);
  mocks.start.mockResolvedValue({ uploadId: "up-1", url: ADDRESS });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const reply = (body: object, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status }));
const resetsAt = "2026-12-07T12:00:00.000Z";
const resetDate = new Date(resetsAt).toLocaleDateString(undefined, { month: "short", day: "numeric" });
const plan = (count: number, extra = {}) => ({ plan: { count, sourceIds: Array.from({ length: count }, (_, i) => `src-k${i + 1}`), cardCredits: 40, remainingCredits: 640, allowanceCredits: 1000, resetsAt, ...extra } });
const added = (keys: string[]) => ({ results: keys.map((key) => ({ key, status: "added", sourceId: "src-" + key, title: "T" })) });
/** The card sends one key per request. Answer each from this table; a key not in it is added. */
function answer(outcomes: Record<string, object> = {}) {
  mocks.fetch.mockImplementation(async (_url: string, init: RequestInit) => {
    const { keys } = JSON.parse(String(init.body)) as { keys: string[] };
    return new Response(JSON.stringify({ results: keys.map((key) =>
      ({ key, ...(outcomes[key] ?? { status: "added", sourceId: "src-" + key, title: "T" }) })) }));
  });
}
const sentKeys = () => mocks.fetch.mock.calls.filter(([url]) => url === "/api/research/chat-papers/import")
  .map(([, init]) => JSON.parse(init.body).keys);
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
  abstract: "Hidden abstract text", hasAbstract: true, citedByCount: 1, isOpenAccess: false, pdfUrl: null, landingUrl: null, ...extra,
});
const card = (results: PaperCardRow[]): PapersCard =>
  ({ kind: "papers", query: "sleep memory", filters: {}, results, pages: [], failedProviders: [] });
const ids = { projectId: "p1", sessionId: "s1", messageId: "m1" };

it("renders the header and rows with authors, year, publication, access label and provider", () => {
  render(<ChatPapersCard card={card([row(1), row(2, { pdfUrl: "https://x/y.pdf", pdfReuseLicense: "cc-by" })])} {...ids} />);
  expect(screen.getByText('Papers for "sleep memory"')).toBeTruthy();
  expect(screen.getByText("2 results")).toBeTruthy();
  expect(screen.getAllByText("Doe · 2020 · Journal of Sleep").length).toBe(2);
  expect(screen.getByText("Abstract only")).toBeTruthy();
  expect(screen.getByText("Open PDF · we'll try to save it")).toBeTruthy();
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
  let release: () => void = () => {};
  const gate = new Promise<void>((resolve) => { release = resolve; });
  const outcomes: Record<string, object> = {
    k1: { status: "added", sourceId: "s1", pdf: "none" }, k2: { status: "already", sourceId: "s2" },
    k3: { status: "similar", sourceId: "s3" }, k4: { status: "failed" }, k5: { status: "unknown" },
  };
  answer(outcomes);
  const answered = mocks.fetch.getMockImplementation()!;
  mocks.fetch.mockImplementationOnce(async (url: string, init: RequestInit) => { await gate; return answered(url, init); });
  mocks.plan.mockResolvedValue({ message: "No full text to read." });
  render(<ChatPapersCard card={card([1, 2, 3, 4, 5].map((n) => row(n)))} {...ids} />);
  fireEvent.click(screen.getByRole("button", { name: "Select all new" }));
  fireEvent.click(screen.getByRole("button", { name: "Add 5 to project" }));
  expect(screen.getByRole("button", { name: "Adding…" })).toBeTruthy();
  expect(screen.getByText("Adding… 1 of 5")).toBeTruthy();
  expect(mocks.fetch.mock.calls[0][0]).toBe("/api/research/chat-papers/import");
  expect(importedBody()).toEqual({ ...ids, keys: ["k1"], acceptSimilar: [] });
  release();
  expect(await screen.findByText("1 added, 4 not added")).toBeTruthy();
  expect(sentKeys()).toEqual([["k1"], ["k2"], ["k3"], ["k4"], ["k5"]]);
  expect(screen.getByText("Already in project")).toBeTruthy();
  expect(screen.getByText("Similar title: not added")).toBeTruthy();
  expect(screen.getAllByText("Couldn't add this one").length).toBe(2);
  expect(screen.getAllByRole("button", { name: "Try again" }).length).toBe(1);
  answer({ k4: { status: "added", sourceId: "s4", pdf: "none" } });
  fireEvent.click(screen.getByRole("button", { name: "Try again" }));
  await waitFor(() => expect(screen.getByText("2 added, 3 not added")).toBeTruthy());
  expect(sentKeys().at(-1)).toEqual(["k4"]);
});

it("says 5 added, 5 not added when the project is at 50 sources, and stops sending at the cap", async () => {
  mocks.plan.mockResolvedValue({ message: "x" });
  answer({ k6: { status: "cap" } });
  addAll(10);
  expect(await screen.findByText("5 added, 5 not added: project is at 50 sources")).toBeTruthy();
  expect(screen.getAllByText("Not added: project is at 50 sources").length).toBe(5);
  expect(mocks.fetch).toHaveBeenCalledTimes(6);
});

const allowedPdf = (n: number) => row(n, { pdfUrl: `https://journals.example.org/${n}.pdf`, pdfReuseLicense: "cc-by", isOpenAccess: true });
const arxivPdf = (n: number) => row(n, { pdfUrl: `https://arxiv.org/pdf/2101.0000${n}`, isOpenAccess: true });

it("labels each row by what adding will really store", () => {
  const inProject = { projectMatch: { kind: "same" as const, sourceId: "s", needsCard: false } };
  render(<ChatPapersCard card={card([allowedPdf(1), arxivPdf(2), row(3), row(4, { abstract: null, hasAbstract: false }),
    row(5, { pdfUrl: "https://journals.example.org/5.pdf", ...inProject })])} {...ids} />);
  expect(screen.getByText("Open PDF · we'll try to save it")).toBeTruthy();
  expect(screen.getByText("Free to read · add the PDF yourself")).toBeTruthy();
  expect(screen.getByText("Abstract only")).toBeTruthy();
  expect(screen.getByText("Metadata only")).toBeTruthy();
  // A row already in the project keeps the plain label: adding it saves nothing.
  expect(screen.getByText("Full text available")).toBeTruthy();
});

it("shows each added row's outcome, with Open paper and Add PDF on every row without a readable copy", async () => {
  mocks.plan.mockResolvedValue({ message: "x" });
  answer({
    k1: { status: "added", sourceId: "src-1", pdf: "saved" },
    k2: { status: "added", sourceId: "src-2", pdf: "none" },
    k3: { status: "added", sourceId: "src-3", pdf: "not-allowed" },
    k4: { status: "added", sourceId: "src-4", pdf: "failed" },
    k5: { status: "added", sourceId: "src-5", pdf: "limit" },
    k6: { status: "added", sourceId: "src-6", pdf: "text" },
  });
  render(<ChatPapersCard card={card([allowedPdf(1), row(2, { landingUrl: "https://journal.example/paper-2" }),
    arxivPdf(3), allowedPdf(4), row(5, { doi: "10.1000/five" }), row(6)])} {...ids} />);
  fireEvent.click(screen.getByRole("button", { name: "Select all new" }));
  fireEvent.click(screen.getByRole("button", { name: "Add 6 to project" }));
  expect(await screen.findByText("Added with PDF")).toBeTruthy();
  await screen.findByText("6 added");
  expect(screen.getByText("Added with full text")).toBeTruthy();
  expect(screen.getAllByText("Added: abstract only.").length).toBe(1);
  expect(screen.getAllByText("Added: abstract only. Its licence doesn't let Thales keep a copy.").length).toBe(1);
  expect(screen.getByText("Added: PDF couldn't be saved.")).toBeTruthy();
  expect(screen.getByText("Added: PDF limit reached. Add a PDF or try later.")).toBeTruthy();
  // Rows 2–5 get both actions; the PDF and full-text rows get neither.
  expect(screen.getAllByRole("button", { name: /^Add PDF: / }).map((button) => button.getAttribute("aria-label"))).toEqual([
    "Add PDF: Paper 2", "Add PDF: Paper 3", "Add PDF: Paper 4", "Add PDF: Paper 5",
  ]);
  const open = screen.getAllByRole("link", { name: /^Open paper/ });
  expect(open.map((link) => link.getAttribute("href"))).toEqual([
    "https://journal.example/paper-2", "https://doi.org/10.1000/five",
  ]);
  for (const link of open) {
    expect(link.getAttribute("target")).toBe("_blank");
    expect(link.getAttribute("rel")).toContain("noopener");
  }
});

it("uploads a PDF on a row through the source upload path, updates that row and refreshes the quote", async () => {
  mocks.plan.mockResolvedValueOnce(plan(0)).mockResolvedValueOnce(plan(1));
  answer({ k1: { status: "added", sourceId: "src-1", pdf: "none" } });
  mocks.attach.mockResolvedValue({ saved: true, textExtracted: true, message: "PDF attached." });
  render(<ChatPapersCard card={card([row(1)])} {...ids} />);
  fireEvent.click(screen.getByRole("button", { name: "Select all new" }));
  fireEvent.click(screen.getByRole("button", { name: "Add 1 to project" }));
  await screen.findByText("Added: abstract only.");
  await waitFor(() => expect(mocks.plan).toHaveBeenCalledTimes(1));
  const file = new File(["%PDF-1.7"], "paper.pdf", { type: "application/pdf" });
  fireEvent.change(screen.getByLabelText("Choose a PDF for Paper 1"), { target: { files: [file] } });
  expect(await screen.findByText("Added with PDF")).toBeTruthy();
  const form = mocks.attach.mock.calls[0][1] as FormData;
  expect(mocks.attach.mock.calls[0][0]).toEqual({});
  expect(form.get("projectId")).toBe("p1");
  expect(form.get("sourceId")).toBe("src-1");
  expect(form.get("uploadId")).toBe("up-1");
  expect(form.has("file")).toBe(false);
  expect(screen.queryByRole("button", { name: "Add PDF: Paper 1" })).toBeNull();
  await waitFor(() => expect(mocks.plan).toHaveBeenCalledTimes(2));
  expect((mocks.plan.mock.calls[1][1] as FormData).getAll("onlySourceIds")).toEqual(["src-1"]);
  expect(mocks.refresh).toHaveBeenCalled();
});

it("accepts a PDF dropped on the row", async () => {
  mocks.plan.mockResolvedValue({ message: "x" });
  answer({ k1: { status: "added", sourceId: "src-1", pdf: "failed" } });
  mocks.attach.mockResolvedValue({ saved: true, textExtracted: false, message: "PDF attached. Its text could not be extracted." });
  render(<ChatPapersCard card={card([row(1)])} {...ids} />);
  fireEvent.click(screen.getByRole("button", { name: "Select all new" }));
  fireEvent.click(screen.getByRole("button", { name: "Add 1 to project" }));
  await screen.findByText("Added: PDF couldn't be saved.");
  const file = new File(["%PDF-1.7"], "paper.pdf", { type: "application/pdf" });
  fireEvent.drop(screen.getByTestId("pdf-drop-k1"), { dataTransfer: { files: [file], types: ["Files"] } });
  expect(await screen.findByText("Added with PDF. Its text could not be extracted.")).toBeTruthy();
  expect(mocks.attach).toHaveBeenCalledTimes(1);
});

it("rejects a file that isn't a PDF with the upload's own message, before sending it", async () => {
  mocks.plan.mockResolvedValue({ message: "x" });
  answer({ k1: { status: "added", sourceId: "src-1", pdf: "none" } });
  render(<ChatPapersCard card={card([row(1)])} {...ids} />);
  fireEvent.click(screen.getByRole("button", { name: "Select all new" }));
  fireEvent.click(screen.getByRole("button", { name: "Add 1 to project" }));
  await screen.findByText("Added: abstract only.");
  const notes = new File(["hello"], "notes.txt", { type: "text/plain" });
  fireEvent.drop(screen.getByTestId("pdf-drop-k1"), { dataTransfer: { files: [notes], types: ["Files"] } });
  expect((await screen.findByRole("alert")).textContent).toBe("Only PDF files can be uploaded.");
  expect(mocks.attach).not.toHaveBeenCalled();
  expect(screen.getByRole("button", { name: "Add PDF: Paper 1" })).toBeTruthy();
});

it("shows the server's message when an upload is refused, keeping the row's actions", async () => {
  mocks.plan.mockResolvedValue({ message: "x" });
  answer({ k1: { status: "added", sourceId: "src-1", pdf: "none" } });
  mocks.attach.mockResolvedValue({ message: "This file is not a valid PDF." });
  render(<ChatPapersCard card={card([row(1)])} {...ids} />);
  fireEvent.click(screen.getByRole("button", { name: "Select all new" }));
  fireEvent.click(screen.getByRole("button", { name: "Add 1 to project" }));
  await screen.findByText("Added: abstract only.");
  fireEvent.change(screen.getByLabelText("Choose a PDF for Paper 1"), {
    target: { files: [new File(["x"], "fake.pdf", { type: "application/pdf" })] },
  });
  expect((await screen.findByRole("alert")).textContent).toBe("This file is not a valid PDF.");
  expect(screen.getByText("Added: abstract only.")).toBeTruthy();
});

it("counts progress while adding and saving PDFs", async () => {
  const gates: Array<() => void> = [];
  answer();
  const answered = mocks.fetch.getMockImplementation()!;
  mocks.fetch.mockImplementation(async (url: string, init: RequestInit) => {
    await new Promise<void>((resolve) => gates.push(resolve));
    return answered(url, init);
  });
  mocks.plan.mockResolvedValue({ message: "x" });
  render(<ChatPapersCard card={card([allowedPdf(1), row(2), allowedPdf(3)])} {...ids} />);
  fireEvent.click(screen.getByRole("button", { name: "Select all new" }));
  fireEvent.click(screen.getByRole("button", { name: "Add 3 to project" }));
  expect(screen.getByText("Adding and saving PDFs… 1 of 3")).toBeTruthy();
  await waitFor(() => expect(gates.length).toBe(1));
  gates[0]();
  expect(await screen.findByText("Adding and saving PDFs… 2 of 3")).toBeTruthy();
  await waitFor(() => expect(gates.length).toBe(2));
  gates[1]();
  expect(await screen.findByText("Adding and saving PDFs… 3 of 3")).toBeTruthy();
  await waitFor(() => expect(gates.length).toBe(3));
  gates[2]();
  expect(await screen.findByText("3 added")).toBeTruthy();
  expect(screen.queryByText(/Adding and saving PDFs/)).toBeNull();
  // After the quote has arrived, and only once.
  await waitFor(() => expect(mocks.refresh).toHaveBeenCalledTimes(1));
});

it("offers the reading quote only once every key is done, planning it once", async () => {
  const gates: Array<() => void> = [];
  answer();
  const answered = mocks.fetch.getMockImplementation()!;
  mocks.fetch.mockImplementation(async (url: string, init: RequestInit) => {
    await new Promise<void>((resolve) => gates.push(resolve));
    return answered(url, init);
  });
  mocks.plan.mockResolvedValue(plan(3));
  addAll(3);
  await waitFor(() => expect(gates.length).toBe(1));
  gates[0]();
  await waitFor(() => expect(gates.length).toBe(2));
  expect(screen.queryByRole("button", { name: "Read papers" })).toBeNull();
  expect(screen.queryByText(/Checking what reading costs/)).toBeNull();
  gates[1]();
  await waitFor(() => expect(gates.length).toBe(3));
  gates[2]();
  expect(await screen.findByRole("button", { name: "Read papers" })).toBeTruthy();
  expect(mocks.plan).toHaveBeenCalledTimes(1);
  expect((mocks.plan.mock.calls[0][1] as FormData).getAll("onlySourceIds")).toEqual(["src-k1", "src-k2", "src-k3"]);
});

it("asks for the quote once even when effects run twice, and refreshes the page only after it arrives", async () => {
  let finish!: (value: object) => void;
  mocks.plan.mockReturnValue(new Promise((resolve) => { finish = resolve; }));
  answer();
  render(<StrictMode><ChatPapersCard card={card([row(1)])} {...ids} /></StrictMode>);
  fireEvent.click(screen.getByRole("button", { name: "Select all new" }));
  fireEvent.click(screen.getByRole("button", { name: "Add 1 to project" }));
  expect(await screen.findByText(/Checking what reading costs/)).toBeTruthy();
  await waitFor(() => expect(mocks.plan).toHaveBeenCalled());
  expect(mocks.plan).toHaveBeenCalledTimes(1);
  expect(mocks.refresh).not.toHaveBeenCalled();
  finish(plan(1));
  expect(await screen.findByRole("button", { name: "Read papers" })).toBeTruthy();
  await waitFor(() => expect(mocks.refresh).toHaveBeenCalledTimes(1));
});

it("still refreshes the page when the quote fails, or when the card goes away first", async () => {
  mocks.plan.mockRejectedValue(new Error("offline"));
  answer();
  const view = render(<ChatPapersCard card={card([row(1)])} {...ids} />);
  fireEvent.click(screen.getByRole("button", { name: "Select all new" }));
  fireEvent.click(screen.getByRole("button", { name: "Add 1 to project" }));
  expect(await screen.findByText("Couldn't work out the cost. Try again.")).toBeTruthy();
  await waitFor(() => expect(mocks.refresh).toHaveBeenCalledTimes(1));
  view.unmount();

  mocks.refresh.mockClear();
  mocks.plan.mockReturnValue(new Promise(() => {}));
  const second = render(<ChatPapersCard card={card([row(1)])} {...ids} />);
  fireEvent.click(screen.getByRole("button", { name: "Select all new" }));
  fireEvent.click(screen.getByRole("button", { name: "Add 1 to project" }));
  expect(await screen.findByText(/Checking what reading costs/)).toBeTruthy();
  second.unmount();
  await waitFor(() => expect(mocks.refresh).toHaveBeenCalledTimes(1));
});

it("does not hold the page refresh for a quote that never comes", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  try {
    mocks.plan.mockReturnValue(new Promise(() => {}));
    answer();
    render(<ChatPapersCard card={card([row(1)])} {...ids} />);
    fireEvent.click(screen.getByRole("button", { name: "Select all new" }));
    fireEvent.click(screen.getByRole("button", { name: "Add 1 to project" }));
    expect(await screen.findByText(/Checking what reading costs/)).toBeTruthy();
    expect(mocks.refresh).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(5000);
    expect(mocks.refresh).toHaveBeenCalledTimes(1);
  } finally {
    vi.useRealTimers();
  }
});

it("writes the credits left with a thousands separator", async () => {
  mocks.plan.mockResolvedValue(plan(1, { remainingCredits: 1000 }));
  answer();
  render(<ChatPapersCard card={card([row(1)])} {...ids} />);
  fireEvent.click(screen.getByRole("button", { name: "Select all new" }));
  fireEvent.click(screen.getByRole("button", { name: "Add 1 to project" }));
  expect(await screen.findByText(/You have 1,000 left\.$/)).toBeTruthy();
});

it("drops the future-tense label once a row has an outcome", async () => {
  mocks.plan.mockResolvedValue({ message: "x" });
  answer({ k1: { status: "added", sourceId: "src-1", pdf: "failed" } });
  render(<ChatPapersCard card={card([allowedPdf(1)])} {...ids} />);
  expect(screen.getByText("Open PDF · we'll try to save it")).toBeTruthy();
  fireEvent.click(screen.getByRole("checkbox", { name: /Paper 1/ }));
  fireEvent.click(screen.getByRole("button", { name: "Add 1 to project" }));
  expect(await screen.findByText("Added: PDF couldn't be saved.")).toBeTruthy();
  expect(screen.queryByText("Open PDF · we'll try to save it")).toBeNull();
  // What was stored: the PDF was not, so the row holds its abstract.
  expect(screen.getByText("Abstract only")).toBeTruthy();
  expect(screen.queryByText(/Full text available/)).toBeNull();
});

it("labels each added row by what was stored, not what the search offered", async () => {
  mocks.plan.mockResolvedValue({ message: "x" });
  answer({
    k1: { status: "added", sourceId: "src-1", pdf: "saved" },
    k2: { status: "added", sourceId: "src-2", pdf: "limit" },
    k3: { status: "added", sourceId: "src-3", pdf: "text" },
    k4: { status: "added", sourceId: "src-4", pdf: "failed" },
  });
  render(<ChatPapersCard card={card([allowedPdf(1), allowedPdf(2), row(3, { pmcid: "PMC1" }), allowedPdf(4)].map((entry, index) =>
    index === 3 ? { ...entry, abstract: null, hasAbstract: false } : entry))} {...ids} />);
  fireEvent.click(screen.getByRole("button", { name: "Select all new" }));
  fireEvent.click(screen.getByRole("button", { name: "Add 4 to project" }));
  await screen.findByText("4 added");
  const label = (title: string) => within(screen.getByRole("checkbox", { name: new RegExp(title) }).closest("li")!);
  expect(label("Paper 1").getByText("Full text available")).toBeTruthy();
  expect(label("Paper 2").getByText("Abstract only")).toBeTruthy();
  expect(label("Paper 3").getByText("Full text available")).toBeTruthy();
  expect(label("Paper 4").getByText("Metadata only")).toBeTruthy();
});

it("relabels an added row once a PDF is uploaded to it: full text only when its text was extracted", async () => {
  mocks.plan.mockResolvedValue({ message: "x" });
  answer({ k1: { status: "added", sourceId: "src-1", pdf: "failed" }, k2: { status: "added", sourceId: "src-2", pdf: "failed" } });
  mocks.attach.mockResolvedValueOnce({ saved: true, textExtracted: true }).mockResolvedValueOnce({ saved: true, textExtracted: false });
  render(<ChatPapersCard card={card([allowedPdf(1), allowedPdf(2)])} {...ids} />);
  fireEvent.click(screen.getByRole("button", { name: "Select all new" }));
  fireEvent.click(screen.getByRole("button", { name: "Add 2 to project" }));
  await screen.findByText("2 added");
  const pdf = new File(["%PDF-1.4"], "paper.pdf", { type: "application/pdf" });
  fireEvent.change(screen.getByLabelText("Choose a PDF for Paper 1"), { target: { files: [pdf] } });
  await screen.findByText("Added with PDF");
  const label = (title: string) => within(screen.getByRole("checkbox", { name: new RegExp(title) }).closest("li")!);
  expect(label("Paper 1").getByText("Full text available")).toBeTruthy();
  fireEvent.change(screen.getByLabelText("Choose a PDF for Paper 2"), { target: { files: [pdf] } });
  await screen.findByText("Added with PDF. Its text could not be extracted.");
  expect(label("Paper 2").getByText("Abstract only")).toBeTruthy();
});

it("says an automatically saved PDF with no readable text is not full text, and still offers Add PDF", async () => {
  mocks.plan.mockResolvedValue({ message: "x" });
  answer({ k1: { status: "added", sourceId: "src-1", pdf: "saved", noText: true } });
  render(<ChatPapersCard card={card([allowedPdf(1)])} {...ids} />);
  fireEvent.click(screen.getByRole("button", { name: "Select all new" }));
  fireEvent.click(screen.getByRole("button", { name: "Add 1 to project" }));
  await screen.findByText("Added with PDF. Its text could not be extracted.");
  const item = within(screen.getByRole("checkbox", { name: /Paper 1/ }).closest("li")!);
  expect(item.getByText("Abstract only")).toBeTruthy();
  expect(item.queryByText("Full text available")).toBeNull();
  expect(item.getByRole("button", { name: "Add PDF: Paper 1" })).toBeTruthy();
});

it("labels a row already in the project by the access it has there", () => {
  const stored = (access: "FULL_TEXT" | "ABSTRACT_ONLY" | "METADATA_ONLY") =>
    ({ projectMatch: { kind: "same" as const, sourceId: "s-" + access, needsCard: false, access } });
  render(<ChatPapersCard card={card([allowedPdf(1), allowedPdf(2), allowedPdf(3)].map((entry, index) =>
    ({ ...entry, ...stored((["FULL_TEXT", "ABSTRACT_ONLY", "METADATA_ONLY"] as const)[index]) })))} {...ids} />);
  const label = (title: string) => within(screen.getByRole("checkbox", { name: new RegExp(title) }).closest("li")!);
  expect(label("Paper 1").getByText("Full text available")).toBeTruthy();
  expect(label("Paper 2").getByText("Abstract only")).toBeTruthy();
  expect(label("Paper 3").getByText("Metadata only")).toBeTruthy();
});

it("keeps what was added and says why when a request fails partway", async () => {
  mocks.plan.mockResolvedValue({ message: "x" });
  answer();
  const answered = mocks.fetch.getMockImplementation()!;
  mocks.fetch.mockImplementationOnce(answered)
    .mockImplementationOnce(async () => new Response(JSON.stringify({ message: "Too many imports. Try again later." }), { status: 429 }));
  addAll(3);
  expect(await screen.findByText("Too many imports. Try again later.")).toBeTruthy();
  expect(screen.getByText("1 added")).toBeTruthy();
  expect(mocks.fetch).toHaveBeenCalledTimes(2);
  expect(screen.getByText("2 selected")).toBeTruthy();
});

it("quotes only the papers the plan can read, though all added are offered", async () => {
  answer();
  mocks.plan.mockResolvedValue(plan(2));
  addAll(3);
  expect(await screen.findByText("Read the 2 new papers so I can answer from them? Uses up to 80 credits. You have 640 left.")).toBeTruthy();
  const formData = mocks.plan.mock.calls[0][1] as FormData;
  expect(formData.get("projectId")).toBe("p1");
  expect(formData.getAll("onlySourceIds")).toEqual(["src-k1", "src-k2", "src-k3"]);
  expect(screen.getByRole("button", { name: "Not now" })).toBeTruthy();
  expect(mocks.next).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Not now" }));
  expect(screen.getByText("Added 3 papers. 2 ready to read.")).toBeTruthy();
});

it("shows only the plan's message, with nothing to press, when nothing can be read", async () => {
  answer();
  mocks.plan.mockResolvedValue({ message: "There is no full text to read for these papers yet. Add their PDFs in Sources to read them." });
  addAll(2);
  expect(await screen.findByText(/There is no full text to read/)).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Read papers" })).toBeNull();
  expect(mocks.next).not.toHaveBeenCalled();
});

it("reads with onlySourceIds, shows progress, and finishes", async () => {
  answer();
  mocks.plan.mockResolvedValue(plan(2));
  mocks.next
    .mockResolvedValueOnce({ status: "saved", sourceId: "src-k1", title: "T", partialRead: false, remaining: 1 })
    .mockResolvedValueOnce({ status: "saved", sourceId: "src-k2", title: "T", partialRead: false, remaining: 0 })
    .mockResolvedValueOnce({ status: "done" });
  addAll(2);
  fireEvent.click(await screen.findByRole("button", { name: "Read papers" }));
  expect(await screen.findByText("All 2 read. Ask me about them, or add them to a part.")).toBeTruthy();
  expect(mocks.next).toHaveBeenNthCalledWith(1, "p1", [], ["src-k1", "src-k2"], 40);
  expect(screen.queryByRole("button", { name: /part/i })).toBeNull();
});

it("Stop ends the loop after the card in flight", async () => {
  answer();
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
  answer();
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
  answer();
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
  answer({ k2: { status: "failed" } });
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
  answer({ k1: { status: "failed" } });
  addAll(1);
  await screen.findByText("Couldn't add this one");
  expect(mocks.refresh).not.toHaveBeenCalled();
  answer();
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

// ---- Library group ----
const libCard = (results: PaperCardRow[], extra: Partial<PapersCard> = {}): PapersCard => ({
  ...card(results),
  libraryMatches: [{ documentId: "d1", title: "My own paper" }, { documentId: "d2", title: "Second paper" }],
  libraryLive: { d1: { state: "addable", addedAt: "2026-03-04T10:00:00.000Z" }, d2: { state: "addable" } },
  ...extra,
});

it("renders From your Library above the web rows with the added date", () => {
  render(<ChatPapersCard card={libCard([row(1)])} {...ids} />);
  const group = screen.getByText("From your Library");
  const web = screen.getByText("Paper 1");
  expect(group.compareDocumentPosition(web) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(screen.getByText("Added to your Library Mar 4, 2026")).toBeTruthy();
  // No live date: title only.
  expect(screen.getAllByText(/Added to your Library/).length).toBe(1);
});

it("shows no Library group without matches", () => {
  render(<ChatPapersCard card={card([row(1)])} {...ids} />);
  expect(screen.queryByText("From your Library")).toBeNull();
});

it("a Library tick and a web tick go out as library:<id> and the web key", async () => {
  mocks.plan.mockResolvedValue({ message: "x" });
  answer();
  render(<ChatPapersCard card={libCard([row(1)])} {...ids} />);
  fireEvent.click(screen.getByRole("checkbox", { name: /My own paper/ }));
  fireEvent.click(screen.getByRole("checkbox", { name: /Paper 1/ }));
  fireEvent.click(screen.getByRole("button", { name: "Add 2 to project" }));
  await waitFor(() => expect(screen.getAllByText("Added").length).toBe(2));
  expect(sentKeys()).toEqual([["library:d1"], ["k1"]]);
  expect((screen.getByRole("checkbox", { name: /My own paper/ }) as HTMLInputElement).disabled).toBe(true);
});

it("counts a merged Library row as added in the summary and says Added", async () => {
  mocks.plan.mockResolvedValue({ message: "x" });
  answer({ "library:d1": { status: "merged", sourceId: "s9" } });
  render(<ChatPapersCard card={libCard([])} {...ids} />);
  fireEvent.click(screen.getByRole("checkbox", { name: /My own paper/ }));
  fireEvent.click(screen.getByRole("button", { name: "Add 1 to project" }));
  await waitFor(() => expect(screen.getByText("1 added")).toBeTruthy());
  expect(screen.getByText("Added")).toBeTruthy();
});

it("offers a merged Library row for reading, since it now has a PDF", async () => {
  mocks.plan.mockResolvedValue({ message: "x" });
  answer({ "library:d1": { status: "merged", sourceId: "s9" } });
  render(<ChatPapersCard card={libCard([])} {...ids} />);
  fireEvent.click(screen.getByRole("checkbox", { name: /My own paper/ }));
  fireEvent.click(screen.getByRole("button", { name: "Add 1 to project" }));
  await waitFor(() => expect(mocks.plan).toHaveBeenCalled());
  expect((mocks.plan.mock.calls[0][1] as FormData).getAll("onlySourceIds")).toEqual(["s9"]);
});

it("shows the outcome, not the live In project badge, for a row handled this visit", async () => {
  mocks.plan.mockResolvedValue({ message: "x" });
  answer({ "library:d1": { status: "added", sourceId: "s9" } });
  const { rerender } = render(<ChatPapersCard card={libCard([])} {...ids} />);
  fireEvent.click(screen.getByRole("checkbox", { name: /My own paper/ }));
  fireEvent.click(screen.getByRole("button", { name: "Add 1 to project" }));
  await waitFor(() => expect(screen.getByText("Added")).toBeTruthy());
  rerender(<ChatPapersCard card={libCard([], { libraryLive: { d1: { state: "in-project", sourceId: "s9" }, d2: { state: "addable" } } })} {...ids} />);
  expect(screen.getByText("Added")).toBeTruthy();
  expect(screen.queryByText("In project")).toBeNull();
});

it("shows the Library outcomes: still reading, already, cap", async () => {
  answer({
    "library:d1": { status: "still-reading" }, "library:d2": { status: "already", sourceId: "s2" },
  });
  render(<ChatPapersCard card={libCard([])} {...ids} />);
  fireEvent.click(screen.getByRole("checkbox", { name: /My own paper/ }));
  fireEvent.click(screen.getByRole("checkbox", { name: /Second paper/ }));
  fireEvent.click(screen.getByRole("button", { name: "Add 2 to project" }));
  await waitFor(() => expect(screen.getByText("Still being read")).toBeTruthy());
  expect(screen.getByText("Already in project")).toBeTruthy();
});

it("locks an in-project Library row and disables a removed one", () => {
  render(<ChatPapersCard card={libCard([], { libraryLive: { d1: { state: "in-project", sourceId: "s" }, d2: { state: "removed" } } })} {...ids} />);
  const locked = screen.getByRole("checkbox", { name: /My own paper/ }) as HTMLInputElement;
  const gone = screen.getByRole("checkbox", { name: /Second paper/ }) as HTMLInputElement;
  expect(locked.disabled).toBe(true);
  expect(gone.disabled).toBe(true);
  expect(screen.getByText("In project")).toBeTruthy();
  expect(screen.getByText("Removed from your Library")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Select all new" }));
  expect(screen.getByText("0 selected")).toBeTruthy();
});

it("treats a Library row with no live entry as addable and selects it with Select all new", () => {
  render(<ChatPapersCard card={libCard([], { libraryLive: undefined })} {...ids} />);
  fireEvent.click(screen.getByRole("button", { name: "Select all new" }));
  expect(screen.getByText("2 selected")).toBeTruthy();
});

it("shows the card note in place of the web list when results are empty", () => {
  const { container } = render(<ChatPapersCard card={libCard([], { note: "Nothing found on the web." })} {...ids} />);
  expect(screen.getByText("Nothing found on the web.")).toBeTruthy();
  expect(screen.getByText("From your Library")).toBeTruthy();
  expect(container.querySelectorAll("ul").length).toBe(1);
});

it("truncates long Library titles and renders markup as text", () => {
  const title = "<b>" + "Very long title ".repeat(20) + "</b>";
  const { container } = render(<ChatPapersCard card={libCard([], { libraryMatches: [{ documentId: "d1", title }] })} {...ids} />);
  expect(container.querySelector("b")).toBeNull();
  const text = screen.getByText(title);
  expect(text.className).toContain("truncate");
});

it("shows a Library row's added date in the student's time zone", () => {
  render(<ChatPapersCard card={libCard([], { libraryLive: { d1: { state: "addable", addedAt: "2026-03-04T02:00:00.000Z" }, d2: { state: "addable" } } })}
    {...ids} timeZone="America/Los_Angeles" />);
  expect(screen.getByText("Added to your Library Mar 3, 2026")).toBeTruthy();
});

it("with only the Library group, the header counts Library papers and the web-search note stays", () => {
  render(<ChatPapersCard card={libCard([], { note: 'I found nothing for "sleep memory". Try fewer or broader words.' })} {...ids} />);
  expect(screen.queryByText("0 results")).toBeNull();
  expect(screen.getByText("2 from your Library")).toBeTruthy();
  expect(screen.getByText('I found nothing for "sleep memory". Try fewer or broader words.')).toBeTruthy();
});

it("with only the Library group, the header counts only papers still in the Library", () => {
  render(<ChatPapersCard card={libCard([], { libraryLive: { d1: { state: "addable" }, d2: { state: "removed" } } })} {...ids} />);
  expect(screen.getByText("1 from your Library")).toBeTruthy();
  expect(screen.queryByText("2 from your Library")).toBeNull();
});

it("with only the Library group and every match removed since, the header reads 0 from your Library", () => {
  render(<ChatPapersCard card={libCard([], { libraryLive: { d1: { state: "removed" }, d2: { state: "removed" } } })} {...ids} />);
  expect(screen.getByText("0 from your Library")).toBeTruthy();
  expect(screen.queryByText("0 results")).toBeNull();
});

it("with only the Library group and no live state yet, the header counts every match", () => {
  render(<ChatPapersCard card={libCard([], { libraryLive: undefined })} {...ids} />);
  expect(screen.getByText("2 from your Library")).toBeTruthy();
});

it("says a licence stopped the copy on a not-allowed row, and keeps Open paper and Add PDF there", async () => {
  mocks.plan.mockResolvedValue({ message: "x" });
  answer({
    k1: { status: "added", sourceId: "src-1", pdf: "not-allowed" },
    k2: { status: "added", sourceId: "src-2", pdf: "none" },
  });
  render(<ChatPapersCard card={card([{ ...arxivPdf(1), landingUrl: "https://arxiv.org/abs/2101.00001" }, row(2)])} {...ids} />);
  fireEvent.click(screen.getByRole("button", { name: "Select all new" }));
  fireEvent.click(screen.getByRole("button", { name: "Add 2 to project" }));
  await screen.findByText("Added: abstract only. Its licence doesn't let Thales keep a copy.");
  // The none row keeps its plain wording; the licence sentence is only for not-allowed.
  expect(screen.getAllByText("Added: abstract only.").length).toBe(1);
  const item = within(screen.getByText("Paper 1").closest("li") as HTMLElement);
  expect(item.getByText("Added: abstract only. Its licence doesn't let Thales keep a copy.")).toBeTruthy();
  expect(item.getByRole("button", { name: "Add PDF: Paper 1" })).toBeTruthy();
  expect(item.getByRole("link", { name: /^Open paper/ })).toBeTruthy();
});

it("keeps labelling a retryable row by what its licence allows after a failed or similar outcome", async () => {
  mocks.plan.mockResolvedValue({ message: "x" });
  answer({ k1: { status: "failed" }, k2: { status: "similar", sourceId: "s2" } });
  render(<ChatPapersCard card={card([arxivPdf(1), arxivPdf(2)])} {...ids} />);
  expect(screen.getAllByText("Free to read · add the PDF yourself").length).toBe(2);
  fireEvent.click(screen.getByRole("button", { name: "Select all new" }));
  fireEvent.click(screen.getByRole("button", { name: "Add 2 to project" }));
  await waitFor(() => expect(sentKeys().length).toBe(2));
  await screen.findByText("Similar title: not added");
  expect(screen.getAllByText("Free to read · add the PDF yourself").length).toBe(2);
  expect(screen.queryByText("Full text available")).toBeNull();
});

it("says under the title which words were searched, and nothing when the card has none", () => {
  const { unmount } = render(<ChatPapersCard card={{ ...card([row(1)]), searchedFor: "social media sleep" }} {...ids} />);
  const line = screen.getByText("Searched for: social media sleep");
  expect(screen.getByRole("heading", { name: 'Papers for "sleep memory"' }).nextElementSibling).toBe(line);
  unmount();
  render(<ChatPapersCard card={card([row(1)])} {...ids} />);
  expect(screen.queryByText(/Searched for/)).toBeNull();
});

it("still reads a card stored before the searched words were kept", () => {
  const old = "\u001eresearch-chat:card\n" + JSON.stringify(card([row(1)]));
  const read = readResearchCard(old);
  expect(read).toMatchObject({ kind: "papers", query: "sleep memory" });
  expect(read).not.toHaveProperty("searchedFor");
});
