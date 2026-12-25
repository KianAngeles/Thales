// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { ResearchArtifactKind } from "@prisma/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { StrictMode, type ReactNode } from "react";
import { ResearchChatMarkdown } from "@/src/features/research/ui/research-chat-markdown";
import { buildReadinessReport } from "@/src/features/research/domain/readiness";
import { buildMatrix } from "@/src/features/research/domain/matrix";
import { buildProjectReferences, type ReferenceEntry } from "@/src/features/research/server/references";
import {
  ContextPanelToggle, ProjectContextPanel, ProjectContextProvider, useResearchContextPanel, type ProjectContextData,
} from "@/src/features/research/ui/project-context-panel";
import {
  ContextCitations, ContextOutputs, ContextProject, ContextSourceDetail,
} from "@/src/features/research/ui/project-context-content";
import { SynthesisPanel } from "@/src/features/research/ui/synthesis-panel";
import { findingHref } from "@/src/features/research/domain/finding-location";

const { push, generate } = vi.hoisted(() => ({ push: vi.fn(), generate: vi.fn() }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push }),
  useSearchParams: () => new URLSearchParams(window.location.search),
  usePathname: () => window.location.pathname,
}));
vi.mock("next/link", () => ({
  default: ({ onNavigate, className, href, children, id }: { href: string; className?: string; children: ReactNode; onNavigate?: () => void; id?: string }) =>
    <a href={href} id={id} className={className} onClick={(event) => { event.preventDefault(); onNavigate?.(); }}>{children}</a>,
}));
vi.mock("@/src/features/research/actions/synthesis", () => ({ generateSynthesisAction: generate }));
vi.mock("@/src/features/documents/ui/pdf-selectable-viewer-lazy", () => ({
  PdfSelectableViewer: ({ initialPage, highlight }: { initialPage?: number; highlight?: string }) =>
    <div data-testid="pdf" data-page={initialPage} data-highlight={highlight} />,
}));
vi.mock("@/src/features/research/ui/note-composer", () => ({ NoteComposer: () => null }));

const root = "/research/project-1";
const timestamp = new Date("2025-03-04T12:00:00Z");
const card = {
  rulesVersion: 2, objective: "Measure retrieval practice",
  method: { design: "Trial", sample: "120 learners" },
  findings: [{ claim: "Practice improved recall.", pageRef: "p. 12", typedPage: "p. 12" }],
};
const paper = {
  id: "source-1", projectId: "project-1", title: "Retrieval Practice Trial",
  authors: [{ given: "Mira", family: "Reyes" }], year: 2024, publication: "Learning Journal",
  publisher: null, doi: null, url: null, origin: "UPLOAD" as const, abstract: null,
  access: "FULL_TEXT" as const, state: "READ" as const, metadataVerified: true, documentId: "pdf-1",
  sourceCard: card, cardProvider: "GEMINI" as const, cardModel: "example",
  cardGeneratedAt: timestamp, cardEditedAt: null, pages: null, cardPartialRead: true, cardDegradedGrounding: false,
  exclusionReason: null, document: null,
};
const queued = {
  ...paper, id: "source-2", title: "Classroom Notes", state: "TO_READ" as const, access: "METADATA_ONLY" as const,
  authors: [], publication: null,
  metadataVerified: false, documentId: null, sourceCard: null, cardGeneratedAt: null,
};
const project = {
  id: "project-1", phase: "DRAFT", citationStyle: "APA7", field: "Education",
  level: "UNDERGRADUATE", template: "IMRAD", paperType: "THESIS",
  researchQuestion: "How does retrieval practice improve recall?",
  subQuestions: [{ question: "What is the role of sleep duration?", rationale: "" }],
} as const;
const draft = {
  parentId: "chapter-1", slot: "custom", format: null, formatOptions: null, aiContentFormat: null, aiDiagram: null, aiProvider: null, aiWasBackup: null,
  id: "section-1", title: "Methods", order: 0, wordTarget: 500,
  studentContent: "We measured recall. [@source-1]",
  aiContent: "Generated structure", aiContentMode: "STRUCTURE" as const, aiFirstUsedAt: null, aiStrongestMode: null,
};

beforeEach(() => {
  window.localStorage.clear();
  window.history.replaceState({}, "", root);
  push.mockReset();
  generate.mockClear();
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

function fixtures(empty = false, withDetail = false): ProjectContextData {
  const sources = empty ? [] : [paper, queued];
  const drafts = empty ? [] : [draft];
  const rows = buildMatrix(sources);
  const selectedProject = empty ? { ...project, researchQuestion: null, subQuestions: [] } : project;
  const review = {
    report: buildReadinessReport({
      researchQuestion: selectedProject.researchQuestion, subQuestions: selectedProject.subQuestions, sources,
      sections: drafts.map((entry) => ({ ...entry, brief: null, sourceIds: [paper.id] })),
    }),
    saved: empty ? null : { outdated: true },
  };
  const artifacts = empty ? [] : [{
    id: "theme-1", kind: ResearchArtifactKind.THEME_MAP, projectId: project.id,
    content: {}, sourceIds: ["source-1"], provider: "GEMINI" as const, model: "example",
    createdAt: timestamp, updatedAt: timestamp, generationCount: 1, editedAt: null, wasBackup: null, degradedGrounding: false,
  }];

  return {
    userId: "owner",
    projectId: project.id,
    archived: false,
    sources: sources.map((source) => ({ ...source, hasCard: Boolean(source.sourceCard) })),
    sourceDetail: withDetail ? {
      id: paper.id,
      content: <ContextSourceDetail source={paper} notes={[{
        id: "note-1", kind: "IDEA", sourceId: paper.id, content: "Check the delayed recall measure.",
        pageRef: "p. 13", createdAt: timestamp,
      }]} />,
    } : null,
    content: {
      question: <p>Question content</p>, synthesis: <p>Synthesis content</p>, outline: <p>Outline content</p>,
      draft: <p>Draft content</p>, review: <p>Review content</p>,
      outputs: <ContextOutputs root={root} drafts={drafts} rows={rows} artifacts={artifacts}
        qualifyingIds={empty ? [] : ["source-1", "new-1", "new-2"]} review={review}
        remaining={1007} allowance={2010} archived={false} />,
      citations: <ContextCitations root={root} project={project}
        {...(({ entries, uncited }) => ({ references: entries, uncited }))(buildProjectReferences(project.citationStyle, sources, drafts))} />,
      project: <ContextProject root={root} project={selectedProject} rows={rows} writingMode="coach_only" />,
    },
  };
}

function viewport(width: number) {
  Object.defineProperty(window, "innerWidth", { configurable: true, value: width });
  vi.stubGlobal("matchMedia", (media: string) => ({
    matches: media === "(min-width: 1440px)" ? width >= 1440 : width >= 1280 && media === "(min-width: 80rem)",
    media, addEventListener: vi.fn(), removeEventListener: vi.fn(),
  }));
}

function MeasuredContextPanel({ data }: { data: ProjectContextData }) {
  const panel = useResearchContextPanel();
  return <div ref={panel?.measureDock}><ProjectContextPanel data={data} /></div>;
}

function mount({ width = 1440, rowWidth = width - 288 - 240, search = "", data = fixtures() }: {
  width?: number;
  rowWidth?: number;
  search?: string;
  data?: ProjectContextData;
} = {}) {
  viewport(width);
  window.history.replaceState({}, "", root + search);
  const bounds = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, rowWidth, 700));
  const view = render(<ProjectContextProvider userId={data.userId}>
    <ContextPanelToggle /><MeasuredContextPanel data={data} />
  </ProjectContextProvider>);
  bounds.mockRestore();
  return view;
}

it("uses the existing source row cues, filters sources, and requests detail in place", () => {
  mount({ search: "?panel=sources" });
  const panel = screen.getByRole("complementary", { name: "Project panel" });
  expect(within(panel).getByText("Reyes · 2024 · Learning Journal")).toBeTruthy();
  expect(within(panel).getByText("Full text", { exact: true })).toBeTruthy();
  expect(within(panel).getByText(/Card ready.*partial read/)).toBeTruthy();
  expect(within(panel).getByRole("link", { name: "Find papers" }).getAttribute("href")).toBe(root + "?panel=sources&find=1#scholar-search");
  expect(within(panel).getByRole("link", { name: "Upload PDF" }).getAttribute("href")).toBe(root + "?panel=sources&upload=1#source-upload");
  const filter = within(panel).getByRole("combobox", { name: "Filter sources" });
  fireEvent.change(filter, { target: { value: "no-card" } });
  expect(within(panel).queryByText(paper.title)).toBeNull();
  expect(within(panel).getByText(queued.title)).toBeTruthy();
  fireEvent.change(filter, { target: { value: "READ" } });
  fireEvent.click(within(panel).getByRole("button", { name: /Retrieval Practice Trial/ }));
  expect(push).toHaveBeenCalledWith(root + "?panel=sources&source=source-1", { scroll: false });
  expect(within(panel).queryByRole("button", { name: /Move .* up/ })).toBeNull();
});

it("opens again when a link asks for the tab that was just closed", () => {
  const data = fixtures();
  const view = mount({ search: "?panel=question", data });
  fireEvent.click(screen.getByRole("button", { name: "Close panel" }));
  expect(window.location.search).toBe("");
  expect(screen.queryByRole("complementary", { name: "Project panel" })).toBeNull();
  // The same link the first time round: the URL is one the panel was closed on.
  window.history.replaceState({}, "", root + "?panel=question");
  view.rerender(<ProjectContextProvider userId={data.userId}>
    <ContextPanelToggle /><MeasuredContextPanel data={data} />
  </ProjectContextProvider>);
  expect(screen.getByRole("complementary", { name: "Project panel" })).toBeTruthy();
});

it("opens a linked source, places focus on its title and shows saved card anchors and notes", async () => {
  mount({ search: "?tab=draft&panel=sources&source=source-1", data: fixtures(false, true) });
  const heading = screen.getByRole("heading", { name: paper.title });
  await waitFor(() => expect(document.activeElement).toBe(heading));
  expect(screen.getByText("p. 12")).toBeTruthy();
  expect(screen.getByText("Partial read")).toBeTruthy();
  expect(screen.getByText("Check the delayed recall measure.")).toBeTruthy();
  expect(screen.getByRole("link", { name: "Open PDF" }).getAttribute("href")).toContain("#source-reader");
  expect(screen.getByRole("link", { name: "Open source card" }).getAttribute("href")).toBe(root + "/sources/source-1");
  expect(screen.getByRole("link", { name: "Add a note" }).getAttribute("href")).toContain("?note=1#source-notes");
});

it("shows an empty detail for an unavailable source without rendering another source's data", () => {
  mount({ search: "?panel=sources&source=foreign", data: fixtures(false, true) });
  expect(screen.getByText("Source unavailable.")).toBeTruthy();
  expect(screen.queryByRole("heading", { name: paper.title })).toBeNull();
});

const chatSourceLabels = new Map([
  [paper.id, { id: paper.id, label: "Reyes 2024", title: paper.title }],
  [queued.id, { id: queued.id, label: queued.title }],
]);

function mountCitations(width: number, text = "**Recall** [S1, S2]. Again [S1]. [S3] [S9].", sourceIds = [paper.id, queued.id, "deleted"]) {
  viewport(width);
  const data = fixtures();
  const element = (source?: typeof paper | typeof queued) => (
    <StrictMode><ProjectContextProvider userId={data.userId}>
      <ResearchChatMarkdown text={text}
        answerId="answer-1" sourceIds={sourceIds} sources={chatSourceLabels} />
      <ResearchChatMarkdown text="Another answer [S1]."
        answerId="answer-2" sourceIds={[paper.id]} sources={chatSourceLabels} />
      <MeasuredContextPanel data={{ ...data, sourceDetail: source ? {
        id: source.id, content: <ContextSourceDetail source={source} notes={[]} />,
      } : null }} />
    </ProjectContextProvider></StrictMode>
  );
  const bounds = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect")
    .mockReturnValue(new DOMRect(0, 0, width - 528, 700));
  const view = render(element());
  bounds.mockRestore();
  push.mockImplementation((href: string) => {
    window.history.pushState(null, "", href);
    const id = new URL(href, window.location.origin).searchParams.get("source");
    view.rerender(element([paper, queued].find((source) => source.id === id)));
  });
}

it("clicks a visible chip and counts and highlights the collapsed occurrences too", async () => {
  // Source 1 is the fourth source in this claim, so both its chips collapse.
  mountCitations(1360, "Recall improved [2, 3, 4, 1, 1].", [paper.id, queued.id, "deleted", "gone"]);
  const name = "Open source 1: " + paper.title;
  const [visible] = screen.getAllByRole("button", { name });
  fireEvent.click(visible);
  const panel = screen.getByRole("complementary", { name: "Project panel" });
  expect(within(panel).getByText("Cited 1 time in this answer")).toBeTruthy();
  expect(visible.getAttribute("aria-pressed")).toBe("true");
  await waitFor(() => expect(document.activeElement).toBe(within(panel).getByRole("heading", { name: paper.title })));
  fireEvent.click(screen.getByRole("button", { name: "+2 more" }));
  const active = screen.getAllByRole("button", { name, pressed: true });
  expect(active).toHaveLength(3); // Two in the first answer and one in the other answer.
  fireEvent.click(active[0]);
  expect(within(panel).getByText("Cited 2 times in this answer")).toBeTruthy();
});

it("opens the cited row, highlights matching chips, and switches source in place", async () => {
  mountCitations(1360);
  const [first, repeat, otherAnswer] = screen.getAllByRole("button", { name: "Open source 1: " + paper.title });
  expect(screen.queryByRole("complementary")).toBeNull();
  fireEvent.click(first);
  expect(push).toHaveBeenCalledWith(root + "?panel=sources&source=source-1", { scroll: false });
  const panel = screen.getByRole("complementary", { name: "Project panel" });
  const firstRow = within(panel).getByRole("button", { name: /Retrieval Practice Trial/, expanded: true });
  expect(firstRow.closest("li")?.classList.contains("border-border-stronger")).toBe(true);
  expect(firstRow.closest("li")?.classList.contains("bg-surface")).toBe(true);
  expect(within(panel).getByText("Cited 2 times in this answer")).toBeTruthy();
  expect(first.getAttribute("aria-pressed")).toBe("true");
  expect(repeat.getAttribute("aria-pressed")).toBe("true");
  expect(otherAnswer.getAttribute("aria-pressed")).toBe("true");
  await waitFor(() => expect(document.activeElement).toBe(within(panel).getByRole("heading", { name: paper.title })));

  fireEvent.click(otherAnswer);
  expect(push).toHaveBeenCalledTimes(1);
  expect(within(panel).getByText("Cited 1 time in this answer")).toBeTruthy();

  const next = screen.getByRole("button", { name: "Open source 2: " + queued.title });
  fireEvent.click(next);
  expect(screen.getByRole("complementary")).toBe(panel);
  expect(firstRow.getAttribute("aria-expanded")).toBe("false");
  expect(firstRow.closest("li")?.classList.contains("border-border-stronger")).toBe(false);
  expect(first.getAttribute("aria-pressed")).toBe("false");
  expect(repeat.getAttribute("aria-pressed")).toBe("false");
  expect(otherAnswer.getAttribute("aria-pressed")).toBe("false");
  expect(next.getAttribute("aria-pressed")).toBe("true");
  expect(within(panel).getByText("Cited 1 time in this answer")).toBeTruthy();
  const heading = within(panel).getByRole("heading", { name: queued.title });
  await waitFor(() => expect(document.activeElement).toBe(heading));
  fireEvent.keyDown(heading, { key: "Escape" });
  await waitFor(() => expect(document.activeElement).toBe(next));
  expect(screen.queryByRole("complementary")).toBeNull();
  expect(next.getAttribute("aria-pressed")).toBe("false");
});

it.each(["Enter", " "])("keeps native %s activation and restores chip focus after the 390px sheet closes", async (key) => {
  mountCitations(390);
  const [chip] = screen.getAllByRole("button", { name: "Open source 1: " + paper.title });
  expect(chip.tagName).toBe("BUTTON");
  expect(chip.classList.contains("min-h-11")).toBe(true);
  chip.focus();
  expect(document.activeElement).toBe(chip);
  expect(fireEvent.keyDown(chip, { key })).toBe(true);
  // JSDOM does not synthesize the click that a browser dispatches for a native button.
  fireEvent.click(chip, { detail: 0 });
  const sheet = screen.getByRole("dialog", { name: "Project panel" });
  expect(sheet.classList.contains("h-dvh")).toBe(true);
  const heading = within(sheet).getByRole("heading", { name: paper.title });
  await waitFor(() => expect(document.activeElement).toBe(heading));
  fireEvent.keyDown(heading, { key: "Escape" });
  expect(screen.queryByRole("dialog")).toBeNull();
  await waitFor(() => expect(document.activeElement).toBe(chip));
  expect(chip.getAttribute("aria-pressed")).toBe("false");
});

it("keeps No source and removed-source badges inert", () => {
  mountCitations(390);
  const unsupported = screen.getByText("No source");
  const removed = screen.getByText("Source removed");
  expect(unsupported.className).toContain("text-warning");
  expect(removed.className).toContain("text-muted");
  for (const badge of [unsupported, removed]) {
    expect(badge.closest("button, a")).toBeNull();
    fireEvent.click(badge);
  }
  expect(push).not.toHaveBeenCalled();
  expect(screen.queryByRole("dialog")).toBeNull();
});

it("shows saved output statuses and hands regeneration to the existing confirmation and cost line", () => {
  mount({ search: "?panel=outputs" });
  expect(screen.getByText("3 student words · AI writing saved")).toBeTruthy();
  expect(screen.getByText(/Out of date.*2 sources added/)).toBeTruthy();
  expect(screen.getByText("One generation. 1,007 of 2,010 credits left today.")).toBeTruthy();
  expect(screen.getByRole("link", { name: "Regenerate synthesis" }).getAttribute("href"))
    .toBe(root + "?panel=synthesis#synthesis-generate");

  cleanup();
  render(<SynthesisPanel projectId={project.id} qualifyingCount={3} hasResult price={4} remainingCredits={7} allowanceCredits={10}>
    {null}
  </SynthesisPanel>);
  fireEvent.click(screen.getByRole("button", { name: "Regenerate" }));
  const confirmation = screen.getByRole("dialog", { name: /Regenerate the synthesis/ });
  expect(within(confirmation).getByText(/spends one generation/)).toBeTruthy();
  expect(generate).not.toHaveBeenCalled();
});

it("formats citations, distinguishes citation use, and uses the existing export", () => {
  mount({ search: "?panel=citations" });
  expect(screen.getByRole("heading", { name: "APA 7 references" })).toBeTruthy();
  expect(screen.getByText("1 cited in your writing")).toBeTruthy();
  expect(screen.queryByText("Not cited", { exact: true })).toBeNull();
  // The queued source is not cited, so it sits under its own heading with its
  // metadata issue and the way to fix it.
  const uncited = screen.getByRole("heading", { name: /In project, not cited/ }).closest("section")!;
  expect(within(uncited).getByText("Classroom Notes")).toBeTruthy();
  expect(within(uncited).getByRole("link", { name: "Fix metadata" }).getAttribute("href")).toContain("#source-metadata");
  expect(within(uncited).getByRole("link", { name: "Open source" }).getAttribute("href")).toBe(root + "/sources/source-2");
  // No part is open in Draft here, so there is nowhere to cite it yet.
  expect(within(uncited).queryByRole("button", { name: /^Cite/ })).toBeNull();
  expect(within(uncited).getByText("Open a part in Draft to cite this.")).toBeTruthy();
  expect(screen.getByRole("link", { name: "Download BibTeX" }).getAttribute("href")).toBe("/api/research/project-1/export?format=bibtex");
});

const entry = (id: string, text: string): ReferenceEntry => ({
  id, number: 1, citation: "(" + id + ")", text, parts: [{ kind: "text", text }],
  missingFields: [], metadataVerified: true, issues: [],
});

it("shows only cited references with a count, and the rest under 'In project, not cited'", () => {
  render(<ContextCitations root="/research/p1" project={{ id: "p1", citationStyle: "APA7" }}
    references={[entry("a", "Chen, A. (2023). T a.")]}
    uncited={[{ id: "b", title: "T b", authorLabel: "Lind", year: 2022, issues: [] }]} />);
  expect(screen.getByText("1 cited in your writing")).toBeTruthy();
  expect(screen.getByText("Chen, A. (2023). T a.")).toBeTruthy();
  expect(screen.getByRole("heading", { name: /In project, not cited/ }).textContent).toContain("(1)");
  expect(screen.getByText("Lind · 2022")).toBeTruthy();
  expect(screen.getByRole("link", { name: "Open source" }).getAttribute("href")).toBe("/research/p1/sources/b");
  expect(screen.queryByText("Not cited")).toBeNull();
  expect(screen.getByRole("link", { name: "Download BibTeX" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "Copy references" })).toBeTruthy();
});

it("explains the empty state and hides copy/BibTeX when nothing is cited", () => {
  render(<ContextCitations root="/research/p1" project={{ id: "p1", citationStyle: "APA7" }}
    references={[]} uncited={[{ id: "b", title: "T b", authorLabel: "Lind", year: null, issues: [] }]} />);
  expect(screen.getByText(/No references yet\. A source appears here once you cite it/)).toBeTruthy();
  expect(screen.queryByText("Download BibTeX")).toBeNull();
  expect(screen.queryByRole("button", { name: "Copy references" })).toBeNull();
  expect(screen.queryByText(/cited in your writing/)).toBeNull();
  expect(screen.getByText("Lind · n.d.")).toBeTruthy();
});

it.each([
  [2019, "2019"],
  [null, "n.d."],
])("shows only the year (%s) under an uncited source with no authors, not its title again", (year, shown) => {
  render(<ContextCitations root="/research/p1" project={{ id: "p1", citationStyle: "APA7" }}
    references={[]} uncited={[{ id: "b", title: "Untitled draft", authorLabel: null, year, issues: [] }]} />);
  const row = screen.getByRole("heading", { name: /In project, not cited/ }).closest("section")!.querySelector("li")!;
  expect(within(row).getAllByText("Untitled draft")).toHaveLength(1);
  expect(within(row).getByText(shown).textContent).toBe(shown);
});

it("shows project coverage, the six phases, and the research writing preference", () => {
  mount({ search: "?panel=project" });
  expect(screen.getByText(project.researchQuestion)).toBeTruthy();
  expect(screen.getByText("0 matching sources")).toBeTruthy();
  expect(screen.getByText("Thin coverage")).toBeTruthy();
  expect(screen.getByRole("link", { name: "Draft" }).closest("li")?.getAttribute("aria-current")).toBe("step");
  expect(screen.getByRole("link", { name: "Research settings" }).getAttribute("href")).toBe("/settings#research");
});

it.each([
  ["sources", "No sources yet."], ["outputs", "No outline sections yet."],
  ["citations", "No references yet. A source appears here once you cite it in your own writing."], ["project", "No research question saved."],
])("shows the empty %s state", (tab, message) => {
  mount({ search: "?panel=" + tab, data: fixtures(true) });
  expect(screen.getByText(message)).toBeTruthy();
});

it("remembers the last tab per user, starts closed, and supports keyboard tabs", () => {
  const first = mount({ search: "?panel=sources" });
  const tab = screen.getByRole("tab", { name: "Sources" });
  tab.focus();
  fireEvent.keyDown(tab, { key: "End" });
  expect(document.activeElement).toBe(screen.getByRole("tab", { name: "Project", selected: true }));
  expect(push).toHaveBeenLastCalledWith(root + "?panel=project", { scroll: false });
  fireEvent.click(screen.getByRole("button", { name: "Close panel" }));
  expect(window.location.search).toBe("");
  first.unmount();

  const second = mount();
  expect(screen.queryByRole("tablist")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Show project panel" }));
  expect(screen.getByRole("tab", { name: "Project", selected: true })).toBeTruthy();
  second.unmount();
  mount({ data: { ...fixtures(), userId: "different-owner" } });
  fireEvent.click(screen.getByRole("button", { name: "Show project panel" }));
  expect(screen.getByRole("tab", { name: "Sources", selected: true })).toBeTruthy();
});

it("still opens, switches tabs and closes when storage is inaccessible", () => {
  const storage = vi.spyOn(window, "localStorage", "get").mockImplementation(() => { throw new Error("Blocked"); });
  viewport(360);
  render(<ProjectContextProvider userId="owner">
    <ContextPanelToggle /><ProjectContextPanel data={fixtures()} />
  </ProjectContextProvider>);
  fireEvent.click(screen.getByRole("button", { name: "Show project panel" }));
  fireEvent.click(screen.getByRole("tab", { name: "Outputs" }));
  expect(screen.getByRole("heading", { name: "Outline" })).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Back to chat" }));
  expect(screen.queryByRole("dialog")).toBeNull();
  storage.mockRestore();
});

it.each([[1348, "400px"], [1439, "491px"]])("starts closed at %ipx and docks at %s when there is room", (width, docked) => {
  mount({ width });
  expect(screen.queryByRole("complementary")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Show project panel" }));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect((screen.getByRole("complementary") as HTMLElement).style.width).toBe(docked);
  expect(screen.getByRole("complementary").classList.contains("pb-32")).toBe(true);
  expect(push).toHaveBeenCalledExactlyOnceWith(root + "?panel=sources", { scroll: false });

  // Only the URL opens it: a fresh visit starts with the chat alone.
  cleanup();
  mount({ width });
  expect(screen.queryByRole("complementary")).toBeNull();
});

it("opens a sheet at 1328px, where chat 420px + panel 400px do not fit", () => {
  mount({ width: 1328 });
  fireEvent.click(screen.getByRole("button", { name: "Show project panel" }));
  expect(screen.getByRole("dialog")).toBeTruthy();
});

it("uses the available row width when the global sidebar is collapsed", () => {
  mount({ width: 1280, rowWidth: 1280 - 88 - 240 });
  fireEvent.click(screen.getByRole("button", { name: "Show project panel" }));
  expect(screen.getByRole("complementary", { name: "Project panel" })).toBeTruthy();
  expect(screen.queryByRole("dialog")).toBeNull();
});

it.each([1280, 1024, 360])("opens the full-screen sheet at %ipx and traps and restores focus", (width) => {
  mount({ width });
  const trigger = screen.getByRole("button", { name: "Show project panel" });
  act(() => trigger.focus());
  fireEvent.click(trigger);
  const drawer = screen.getByRole("dialog", { name: "Project panel" });
  expect(drawer.classList.contains("h-dvh")).toBe(true);
  expect(drawer.parentElement?.classList.contains("inset-0")).toBe(true);
  const first = within(drawer).getByRole("button", { name: "Back to chat" });
  const last = within(drawer).getByRole("button", { name: /Classroom Notes/ });
  expect(document.activeElement).toBe(first);
  fireEvent.keyDown(first, { key: "Tab", shiftKey: true });
  expect(document.activeElement).toBe(last);
  fireEvent.keyDown(last, { key: "Tab" });
  expect(document.activeElement).toBe(first);
  fireEvent.keyDown(first, { key: "Escape" });
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(document.activeElement).toBe(trigger);
});

const widthKey = "thales:research-panel-width:owner";
const asideWidth = () => (screen.getByRole("complementary", { name: "Project panel" }) as HTMLElement).style.width;

it("docks at the default width with a resize handle bounded by the chat's 420px", () => {
  mount({ search: "?panel=citations", rowWidth: 1100 });
  expect(asideWidth()).toBe("560px");
  const handle = screen.getByRole("separator", { name: "Resize panel" });
  expect(handle.getAttribute("aria-valuemax")).toBe("680");
  fireEvent.keyDown(handle, { key: "ArrowLeft" });
  expect(asideWidth()).toBe("584px");
  expect(window.localStorage.getItem(widthKey)).toBe("584");
  fireEvent.doubleClick(handle);
  expect(asideWidth()).toBe("560px");
  expect(window.localStorage.getItem(widthKey)).toBe("560");
});

it("re-clamps a width saved on a wide screen when the window is narrower", () => {
  window.localStorage.setItem(widthKey, "900");
  mount({ search: "?panel=citations", rowWidth: 1100 });
  expect(asideWidth()).toBe("680px");
});

it("ignores an unreadable saved width", () => {
  window.localStorage.setItem(widthKey, "wide");
  mount({ search: "?panel=citations", rowWidth: 1100 });
  expect(asideWidth()).toBe("560px");
});

it("survives localStorage throwing: default width, and resizing still works for the session", () => {
  vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => { throw new Error("blocked"); });
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("blocked"); });
  try {
    mount({ search: "?panel=citations", rowWidth: 1100 });
    expect(asideWidth()).toBe("560px");
    fireEvent.keyDown(screen.getByRole("separator", { name: "Resize panel" }), { key: "ArrowLeft" });
    expect(asideWidth()).toBe("584px");
  } finally {
    vi.restoreAllMocks();
  }
});

it("opens as a sheet when the chat and panel minimums do not fit", () => {
  mount({ search: "?panel=citations", rowWidth: 819 });
  expect(screen.queryByRole("separator", { name: "Resize panel" })).toBeNull();
  expect(screen.getByRole("dialog")).toBeTruthy();
});

it("lands on a hash target when a link reaches the tab that is already open", async () => {
  // "Next step" uses scroll={false}, which also stops the router's own hash
  // scroll, so the panel has to land on the target itself.
  viewport(1920);
  window.history.replaceState({}, "", root + "?chat=chat-1&panel=citations");
  const rect = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    return this.id === "context-uncited-heading" ? new DOMRect(0, 900, 300, 20) : new DOMRect(0, 0, 1100, 40);
  });
  const element = () => <ProjectContextProvider userId="owner"><MeasuredContextPanel data={fixtures()} /></ProjectContextProvider>;
  const view = render(element());
  const aside = screen.getByRole("complementary", { name: "Project panel" });
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(aside.scrollTop).toBe(0);

  window.history.pushState(null, "", root + "?panel=citations#context-uncited-heading");
  view.rerender(element());
  await waitFor(() => expect(aside.scrollTop).toBe(852));
  rect.mockRestore();
});

it("lands on a hash target under StrictMode, whose remount cancels the first frame", async () => {
  viewport(1920);
  window.history.replaceState({}, "", root + "?panel=citations#context-uncited-heading");
  const rect = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    return this.id === "context-uncited-heading" ? new DOMRect(0, 900, 300, 20) : new DOMRect(0, 0, 1100, 40);
  });
  render(<StrictMode><ProjectContextProvider userId="owner"><MeasuredContextPanel data={fixtures()} /></ProjectContextProvider></StrictMode>);
  const aside = screen.getByRole("complementary", { name: "Project panel" });
  await waitFor(() => expect(aside.scrollTop).toBe(852));
  rect.mockRestore();
});

it("lands when a link keeps the chat open and its query is in another order", async () => {
  viewport(1920);
  window.history.replaceState({}, "", root + "?chat=chat-1&panel=citations");
  const rect = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    return this.id === "context-uncited-heading" ? new DOMRect(0, 900, 300, 20) : new DOMRect(0, 0, 1100, 40);
  });
  const element = () => <ProjectContextProvider userId="owner"><MeasuredContextPanel data={fixtures()} /></ProjectContextProvider>;
  const view = render(element());
  const aside = screen.getByRole("complementary", { name: "Project panel" });
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(aside.scrollTop).toBe(0);

  // The href Next step builds: its own query, with the open chat added.
  window.history.pushState(null, "", root + "?panel=citations&chat=chat-1#context-uncited-heading");
  view.rerender(element());
  await waitFor(() => expect(aside.scrollTop).toBe(852));
  rect.mockRestore();
});

/** Stands in for the Next step link: asks the panel to land as it navigates. */
function LandingLink({ hash }: { hash: string }) {
  const panel = useResearchContextPanel() as { landOn?: (hash: string) => void } | null;
  return <button type="button" onClick={() => panel?.landOn?.(hash)}>Next step</button>;
}

it("lands on a Next step target even when the query is unchanged, and again after the student scrolls away", async () => {
  // A new chat's first reply leaves ?panel=…&chat=X: the Next step link has
  // the same query plus a hash, so only an explicit request can land it.
  viewport(1920);
  window.history.replaceState({}, "", root + "?panel=citations&chat=chat-1");
  const rect = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    return this.id === "context-uncited-heading" ? new DOMRect(0, 900, 300, 20) : new DOMRect(0, 0, 1100, 40);
  });
  render(<ProjectContextProvider userId="owner">
    <LandingLink hash="context-uncited-heading" /><MeasuredContextPanel data={fixtures()} />
  </ProjectContextProvider>);
  const aside = screen.getByRole("complementary", { name: "Project panel" });
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(aside.scrollTop).toBe(0);

  fireEvent.click(screen.getByRole("button", { name: "Next step" }));
  window.history.pushState(null, "", root + "?panel=citations&chat=chat-1#context-uncited-heading");
  await waitFor(() => expect(aside.scrollTop).toBe(852));

  aside.scrollTop = 100;
  fireEvent.click(screen.getByRole("button", { name: "Next step" }));
  await waitFor(() => expect(aside.scrollTop).toBe(952));
  rect.mockRestore();
});

it("lands a Next step request once the tab it opens has rendered", async () => {
  viewport(1920);
  window.history.replaceState({}, "", root + "?chat=chat-1&panel=question");
  const rect = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    return this.id === "context-uncited-heading" ? new DOMRect(0, 900, 300, 20) : new DOMRect(0, 0, 1100, 40);
  });
  const element = () => <ProjectContextProvider userId="owner">
    <LandingLink hash="context-uncited-heading" /><MeasuredContextPanel data={fixtures()} />
  </ProjectContextProvider>;
  const view = render(element());
  const aside = screen.getByRole("complementary", { name: "Project panel" });

  // Asked as the link navigates, before the citations tab is shown.
  fireEvent.click(screen.getByRole("button", { name: "Next step" }));
  await new Promise((resolve) => setTimeout(resolve, 50));
  window.history.pushState(null, "", root + "?chat=chat-1&panel=citations#context-uncited-heading");
  view.rerender(element());
  await waitFor(() => expect(aside.scrollTop).toBe(852));

  // Answered once: a later re-render leaves the student's scroll alone.
  aside.scrollTop = 100;
  view.rerender(element());
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(aside.scrollTop).toBe(100);
  rect.mockRestore();
});

it("keeps a landing request made on a URL that still shows an older hash", async () => {
  viewport(1920);
  window.history.replaceState({}, "", root + "?panel=citations&chat=chat-1#context-older");
  const rect = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    return this.id === "context-uncited-heading" ? new DOMRect(0, 900, 300, 20) : new DOMRect(0, 0, 1100, 40);
  });
  const element = () => <ProjectContextProvider userId="owner">
    <LandingLink hash="context-uncited-heading" /><MeasuredContextPanel data={fixtures()} />
  </ProjectContextProvider>;
  const view = render(element());
  const aside = screen.getByRole("complementary", { name: "Project panel" });
  fireEvent.click(screen.getByRole("button", { name: "Next step" }));
  window.history.pushState(null, "", root + "?panel=citations&chat=chat-1#context-uncited-heading");
  view.rerender(element());
  await waitFor(() => expect(aside.scrollTop).toBe(852));
  rect.mockRestore();
});

it("drops a landing request that never landed once the URL brings another hash", async () => {
  viewport(1920);
  window.history.replaceState({}, "", root + "?chat=chat-1&panel=sources");
  const rect = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    return this.id === "context-uncited-heading" ? new DOMRect(0, 900, 300, 20) : new DOMRect(0, 0, 1100, 40);
  });
  const element = () => <ProjectContextProvider userId="owner">
    <LandingLink hash="nowhere-in-the-panel" /><MeasuredContextPanel data={fixtures()} />
  </ProjectContextProvider>;
  const view = render(element());
  const aside = screen.getByRole("complementary", { name: "Project panel" });
  fireEvent.click(screen.getByRole("button", { name: "Next step" }));
  await new Promise((resolve) => setTimeout(resolve, 50));

  // A later link to another target must still land on its own hash.
  window.history.pushState(null, "", root + "?chat=chat-1&panel=citations#context-uncited-heading");
  view.rerender(element());
  await waitFor(() => expect(aside.scrollTop).toBe(852));
  rect.mockRestore();
});

it("does not land again when only the query changes and the hash is the one it already landed on", async () => {
  viewport(1920);
  window.history.replaceState({}, "", root + "?panel=citations#context-uncited-heading");
  const rect = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    return this.id === "context-uncited-heading" ? new DOMRect(0, 900, 300, 20) : new DOMRect(0, 0, 1100, 40);
  });
  const element = () => <ProjectContextProvider userId="owner"><MeasuredContextPanel data={fixtures()} /></ProjectContextProvider>;
  const view = render(element());
  const aside = screen.getByRole("complementary", { name: "Project panel" });
  await waitFor(() => expect(aside.scrollTop).toBe(852));

  // The student scrolls the panel, then a new chat's first reply adds ?chat=
  // to the URL and keeps the hash: the panel must stay where they left it.
  aside.scrollTop = 100;
  window.history.replaceState(null, "", root + "?panel=citations&chat=chat-2#context-uncited-heading");
  view.rerender(element());
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(aside.scrollTop).toBe(100);
  rect.mockRestore();
});

it("renders no panel on the server, so a docked page never first paints as a sheet", async () => {
  const { renderToString } = await import("react-dom/server");
  window.history.replaceState({}, "", root + "?panel=citations");
  const html = renderToString(<ProjectContextProvider userId="owner">
    <ContextPanelToggle /><ProjectContextPanel data={fixtures()} />
  </ProjectContextProvider>);
  expect(html).not.toContain('role="dialog"');
  expect(html).not.toContain('aria-label="Project panel"');
  expect(html).toContain("Show project panel".replace("Show", "Hide"));
});

it("scrolls a hash target inside the opened tab into view below the tab header", async () => {
  viewport(1920);
  window.history.replaceState({}, "", root + "?panel=citations#context-uncited-heading");
  const rect = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    return this.id === "context-uncited-heading" ? new DOMRect(0, 900, 300, 20) : new DOMRect(0, 0, 1100, 40);
  });
  render(<ProjectContextProvider userId="owner"><MeasuredContextPanel data={fixtures()} /></ProjectContextProvider>);
  const aside = screen.getByRole("complementary", { name: "Project panel" });
  // Target 900px down, the sticky header 40px tall, 8px of breathing room.
  await waitFor(() => expect(aside.scrollTop).toBe(852));
  expect(aside.style.scrollPaddingTop).toBe("48px");
  rect.mockRestore();
});

const located = "Sleep deprivation reduced recall by a third in the delayed test.";
const locatedPaper = {
  ...paper,
  sourceCard: { ...card, findings: [
    { claim: "Practice improved recall.", pageRef: "p. 12", id: "f-1", quote: "", pdfPage: null, section: null },
    { claim: "Sleep loss cut recall.", pageRef: "p. 4", id: "f-2", quote: located, pdfPage: 4, section: null },
  ] },
};
const pageLocation = { findingId: "f-2", label: "PDF p. 4", quote: located, pdfPage: 4, section: null };

function mountFinding(finding: Parameters<typeof ContextSourceDetail>[0]["finding"], search = "?panel=sources&source=source-1") {
  const data = fixtures();
  mount({ search, data: { ...data, sourceDetail: {
    id: paper.id, content: <ContextSourceDetail source={locatedPaper} notes={[]} finding={finding} askAboutSelection={false} />,
  } } });
}

it("opens the reader at the finding's page above the source card", () => {
  mountFinding({ location: pageLocation, reader: { kind: "pdf", fileUrl: "/api/uploads/documents/pdf-1/file", fallbackText: null } });
  const reader = document.getElementById("source-reader")!;
  expect(within(reader).getByRole("heading", { name: "PDF, page 4" })).toBeTruthy();
  expect(within(reader).getByTestId("pdf").dataset).toMatchObject({ page: "4", highlight: located });
  const cardHeading = screen.getByRole("heading", { name: "Source card" });
  expect(reader.compareDocumentPosition(cardHeading) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(document.querySelector("[data-highlighted-finding]")).toBeNull();
});

it("highlights the finding on the card when there is no file and no text to open", () => {
  mountFinding({ location: pageLocation, reader: null });
  expect(screen.queryByTestId("pdf")).toBeNull();
  const target = document.getElementById("source-reader")!;
  expect(target.hasAttribute("data-highlighted-finding")).toBe(true);
  expect(target.textContent).toContain("Sleep loss cut recall.");
  expect(document.querySelectorAll("[data-highlighted-finding]")).toHaveLength(1);
});

it("shows the source as today when no finding resolved", () => {
  mountFinding(undefined);
  expect(document.getElementById("source-reader")).toBeNull();
  expect(screen.getByRole("heading", { name: paper.title })).toBeTruthy();
  expect(screen.getByText("Sleep loss cut recall.")).toBeTruthy();
  expect(document.querySelector("[data-highlighted-finding]")).toBeNull();
});

it("keeps the chat in the URL while the finding is open in the panel", async () => {
  const href = findingHref("project-1", "chat-1", "source-1", "f-2");
  const url = new URL(href, "http://localhost");
  expect(url.searchParams.get("chat")).toBe("chat-1");
  mountFinding({ location: pageLocation, reader: { kind: "pdf", fileUrl: "/api/uploads/documents/pdf-1/file", fallbackText: null } },
    url.search + url.hash);
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("heading", { name: paper.title })));
  expect(screen.getByRole("heading", { name: "PDF, page 4" })).toBeTruthy();
  const now = new URLSearchParams(window.location.search);
  expect(now.get("chat")).toBe("chat-1");
  expect(now.get("finding")).toBe("f-2");
  expect(window.location.hash).toBe("#source-reader");
});

it("lands a second chip on the reader when the Sources tab is already open", async () => {
  const data = fixtures();
  const element = (finding?: Parameters<typeof ContextSourceDetail>[0]["finding"]) => (
    <ProjectContextProvider userId={data.userId}>
      <MeasuredContextPanel data={{ ...data, sourceDetail: {
        id: paper.id, content: <ContextSourceDetail source={locatedPaper} notes={[]} finding={finding} askAboutSelection={false} />,
      } }} />
    </ProjectContextProvider>
  );
  viewport(1920);
  window.history.replaceState({}, "", root + "?panel=sources&source=source-1");
  const bounds = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 1100, 40));
  const view = render(element());
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("heading", { name: paper.title })));
  bounds.mockRestore();
  const aside = screen.getByRole("complementary", { name: "Project panel" });
  aside.scrollTop = 0;

  // The chip's link: same tab, same source, now with a finding and #source-reader.
  const rect = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    return this.id === "source-reader" ? new DOMRect(0, 900, 300, 20) : new DOMRect(0, 0, 1100, 40);
  });
  const url = new URL(findingHref("project-1", null, "source-1", "f-2"), "http://localhost");
  window.history.pushState(null, "", url.pathname + url.search + url.hash);
  view.rerender(element({ location: pageLocation, reader: { kind: "pdf", fileUrl: "/api/uploads/documents/pdf-1/file", fallbackText: null } }));
  // The reader 900px down, below the 40px sticky header and 8px of room.
  await waitFor(() => expect(aside.scrollTop).toBe(844));
  rect.mockRestore();
});

it("returns focus to the location chip that opened the panel when it closes", async () => {
  const data = fixtures();
  const href = findingHref("project-1", null, "source-1", "f-2");
  const element = (open: boolean) => (
    <ProjectContextProvider userId={data.userId}>
      <ResearchChatMarkdown text="A claim [@source-1#f-2]." answerId="answer-1" sourceIds={[paper.id]} sources={chatSourceLabels}
        projectId="project-1" chatSessionId={null} findingLocations={{ [paper.id]: { "f-2": pageLocation } }} />
      <MeasuredContextPanel data={{ ...data, sourceDetail: open ? {
        id: paper.id, content: <ContextSourceDetail source={locatedPaper} notes={[]}
          finding={{ location: pageLocation, reader: null }} askAboutSelection={false} />,
      } : null }} />
    </ProjectContextProvider>
  );
  viewport(1360);
  window.history.replaceState({}, "", root);
  const bounds = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 1360 - 528, 700));
  const view = render(element(false));
  bounds.mockRestore();
  const chip = screen.getByRole("link", { name: /Reyes 2024 · PDF p. 4/ });
  expect(chip.id).toMatch(/^citation-answer-1-source-1-/);
  chip.focus();
  fireEvent.click(chip);
  window.history.pushState(null, "", href);
  view.rerender(element(true));
  const panel = screen.getByRole("complementary", { name: "Project panel" });
  await waitFor(() => expect(document.activeElement).toBe(within(panel).getByRole("heading", { name: paper.title })));
  fireEvent.click(within(panel).getByRole("button", { name: "Close panel" }));
  await waitFor(() => expect(document.activeElement).toBe(chip));
});

it("says who read the card in the source detail, never as a backup", () => {
  render(<ContextSourceDetail source={{ ...paper, cardProvider: "GROQ" }} notes={[]} />);
  expect(screen.getByText("Read by Groq")).toBeTruthy();
  expect(document.body.textContent).not.toContain("a backup AI");
});

it("leaves an unchecked page out of the sample it repeats from an unedited card", () => {
  const sourceCard = { ...card, method: { sample: "120 learners (p. 4)" } };
  const { rerender } = render(<ContextSourceDetail source={{ ...paper, sourceCard }} notes={[]} />);
  expect(screen.getByText("Sample as reported: 120 learners.")).toBeTruthy();
  rerender(<ContextSourceDetail source={{ ...paper, sourceCard, cardEditedAt: timestamp }} notes={[]} />);
  expect(screen.getByText("Sample as reported: 120 learners (p. 4).")).toBeTruthy();
});
