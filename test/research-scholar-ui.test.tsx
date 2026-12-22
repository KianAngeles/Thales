// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { saveComposerHandoff } from "@/src/features/research/ui/composer-handoff";
import { ScholarSearch } from "@/src/features/research/ui/scholar-search";

const mocks = vi.hoisted(() => ({
  refresh: vi.fn(), push: vi.fn(), fetch: vi.fn<typeof fetch>(),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: mocks.refresh, push: mocks.push }) }));
vi.mock("@/src/features/research/actions/sources", () => ({ addManualSourceAction: vi.fn() }));

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal("fetch", mocks.fetch);
});
afterEach(() => { cleanup(); window.sessionStorage.clear(); vi.unstubAllGlobals(); });

it("prefills from a private handoff and waits for the scholar form to be submitted", async () => {
  const identifier = "10.7717/peerj.4375";
  const token = saveComposerHandoff("/research/paper#scholar-search", identifier);
  render(<ScholarSearch projectId="paper" intent={{ token, identifier: true }} />);

  const input = await screen.findByDisplayValue(identifier);
  expect(input.closest("details")?.open).toBe(true);
  expect(window.sessionStorage.length).toBe(0);
  expect(mocks.fetch).not.toHaveBeenCalled();
});

it("shows a search result, distinguishes its abstract tier, and imports it", async () => {
  const row = {
    key: "crossref:10.1234/paper", provider: "crossref", title: "Retrieval practice in a classroom",
    authors: [{ family: "Alvarez", given: "Tara" }], year: 2022, publication: "Journal of Learning",
    doi: "10.1234/paper", citedByCount: 3, hasAbstract: true, pdfAvailable: false, canFetchPdf: false,
    landingUrl: "https://example.org/article", duplicateOf: null, match: null, ticket: "signed-ticket",
  };
  mocks.fetch.mockResolvedValueOnce(Response.json({ results: [row], pages: [], failed: [] }));
  mocks.fetch.mockResolvedValueOnce(Response.json({ status: "added", sourceId: "source" }, { status: 201 }));
  render(<ScholarSearch projectId="paper" archived={false} atCap={false} />);
  fireEvent.click(screen.getByText("Find scholarly sources"));
  fireEvent.change(screen.getByLabelText("Question, title or keywords"), { target: { value: "retrieval practice" } });
  fireEvent.click(screen.getByRole("button", { name: "Search papers" }));
  expect(await screen.findByText(row.title)).toBeTruthy();
  expect(screen.getByText("Abstract only")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Add and fetch PDF" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Add to project" }));
  expect(await screen.findByText("In this project")).toBeTruthy();
  expect(mocks.refresh).toHaveBeenCalledOnce();
  expect(JSON.parse(String(mocks.fetch.mock.calls[1][1]?.body))).toMatchObject({
    ticket: "signed-ticket", fetchPdf: false,
  });
});

it("labels a result whose PDF Thales can try to save", async () => {
  const row = {
    key: "openalex:W1", provider: "openalex", title: "Sleep and memory", authors: [], year: 2020, publication: "J",
    doi: null, citedByCount: null, hasAbstract: true, pdfAvailable: true, canFetchPdf: true,
    landingUrl: null, duplicateOf: null, match: null, ticket: "signed-ticket",
  };
  mocks.fetch.mockResolvedValueOnce(Response.json({ results: [row, { ...row, key: "openalex:W2", title: "Locked", canFetchPdf: false }], pages: [], failed: [] }));
  render(<ScholarSearch projectId="paper" archived={false} atCap={false} />);
  fireEvent.click(screen.getByText("Find scholarly sources"));
  fireEvent.change(screen.getByLabelText("Question, title or keywords"), { target: { value: "sleep memory" } });
  fireEvent.click(screen.getByRole("button", { name: "Search papers" }));
  expect(await screen.findByText("Open PDF · we'll try to save it")).toBeTruthy();
  expect(screen.getByText("Free to read · add the PDF yourself")).toBeTruthy();
  expect(screen.queryByText("Full text available")).toBeNull();
});

async function addRow(overrides: Record<string, unknown>, buttonName: string, importResponse: object) {
  const row = {
    key: "openalex:W9", provider: "openalex", title: "Locked paper", authors: [], year: 2020, publication: "J",
    doi: null, citedByCount: null, hasAbstract: true, pdfAvailable: true, canFetchPdf: false,
    landingUrl: null, duplicateOf: null, match: null, ticket: "signed-ticket", ...overrides,
  };
  mocks.fetch.mockResolvedValueOnce(Response.json({ results: [row], pages: [], failed: [] }));
  mocks.fetch.mockResolvedValueOnce(Response.json(importResponse, { status: 201 }));
  render(<ScholarSearch projectId="paper" archived={false} atCap={false} />);
  fireEvent.click(screen.getByText("Find scholarly sources"));
  fireEvent.change(screen.getByLabelText("Question, title or keywords"), { target: { value: "locked" } });
  fireEvent.click(screen.getByRole("button", { name: "Search papers" }));
  await screen.findByText(String(row.title));
  fireEvent.click(screen.getByRole("button", { name: buttonName }));
  return (await screen.findByRole("status")).textContent;
}

it("says the licence stops Thales keeping a copy when a PDF exists but only Add to project is offered", async () => {
  const text = await addRow({}, "Add to project", { status: "added", sourceId: "source", warning: null });
  expect(text).toBe("Added: abstract only. Its licence doesn't let Thales keep a copy.");
});

it("keeps the plain notice for an abstract-only result with no PDF", async () => {
  const text = await addRow({ pdfAvailable: false }, "Add to project", { status: "added", sourceId: "source", warning: null });
  expect(text).toBe("Source added to this project.");
});

it("shows the route's not-allowed warning after Add and fetch PDF", async () => {
  const warning = "Added: abstract only. Its licence doesn't let Thales keep a copy.";
  const text = await addRow({ canFetchPdf: true }, "Add and fetch PDF", { status: "added", sourceId: "source", warning });
  expect(text).toBe(warning);
});

it("prefills the citation form after an identifier lookup has no match", async () => {
  mocks.fetch.mockResolvedValueOnce(Response.json({ results: [], pages: [], failed: [], missing: "10.1234/unknown" }));
  render(<ScholarSearch projectId="paper" archived={false} atCap={false} />);
  fireEvent.click(screen.getByText("Find scholarly sources"));
  fireEvent.click(screen.getByRole("radio", { name: "Paste DOI or arXiv ID" }));
  fireEvent.change(screen.getByLabelText("DOI, DOI link, or arXiv ID"), { target: { value: "10.1234/unknown" } });
  fireEvent.click(screen.getByRole("button", { name: "Look up source" }));
  const doi = await screen.findByLabelText("DOI", { exact: true });
  expect((doi as HTMLInputElement).value).toBe("10.1234/unknown");
});

it("shows the words searched above the results, keeps them on Load more, and drops them on a new search", async () => {
  const row = (key: string, title: string) => ({
    key, provider: "openalex", title, authors: [], year: 2020, publication: "J", doi: null, citedByCount: null,
    hasAbstract: true, pdfAvailable: false, canFetchPdf: false, landingUrl: null, duplicateOf: null, match: null, ticket: "t",
  });
  const answer = (results: object[], extra: object = {}) =>
    mocks.fetch.mockResolvedValueOnce(Response.json({ results, pages: [{ cursor: "c" }], failed: [], ...extra }));
  answer([row("a", "First paper")], { searchedFor: "social media sleep" });
  answer([row("b", "Second paper")]);
  answer([row("c", "Third paper")]);
  render(<ScholarSearch projectId="paper" />);
  fireEvent.click(screen.getByText("Find scholarly sources"));
  fireEvent.change(screen.getByLabelText("Question, title or keywords"), { target: { value: "how social media affects sleep" } });
  fireEvent.click(screen.getByRole("button", { name: "Search papers" }));
  const line = await screen.findByText("Searched for: social media sleep");
  expect(line.getAttribute("role")).toBe("status");
  expect(line.compareDocumentPosition(screen.getByText("First paper")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Load more" }));
  await screen.findByText("Second paper");
  expect(screen.getByText("Searched for: social media sleep")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Search papers" }));
  await screen.findByText("Third paper");
  expect(screen.queryByText(/Searched for/)).toBeNull();
});

it("suggests other words when no paper matched", async () => {
  mocks.fetch.mockResolvedValueOnce(Response.json({ results: [], pages: [], failed: [] }));
  render(<ScholarSearch projectId="paper" archived={false} atCap={false} />);
  fireEvent.click(screen.getByText("Find scholarly sources"));
  fireEvent.change(screen.getByLabelText("Question, title or keywords"), { target: { value: "zzqx" } });
  fireEvent.click(screen.getByRole("button", { name: "Search papers" }));
  expect(await screen.findByText("No papers matched. Try fewer or broader words, or add a source by hand.")).toBeTruthy();
});
