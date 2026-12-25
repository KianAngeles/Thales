// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import {
  DocumentExtractionStatus,
  ResearchSourceAccess,
  ResearchSourceState,
} from "@prisma/client";

// The two Sources surfaces with real logic in them, rendered.
//
// Neither is layout: the access badge is the only place a student is told that
// a listed source was never analysed, and the triage form is the only place
// the exclusion rule is visible before a round trip. Both are the kind of
// thing testing.md §3 means by "where it earns it".

// The source row (now the side panel's Sources tab) renders the reorder
// controls, which reach for their own action. Mocked alongside triage rather
// than left out: an unmocked export makes the module fail to load, which reads
// as a component failure.
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn() }),
  useSearchParams: () => new URLSearchParams(window.location.search),
  usePathname: () => window.location.pathname,
}));
vi.mock("@/src/features/research/actions/sources", () => ({
  setSourceTriageAction: vi.fn(async () => ({})),
  reorderSourcesAction: vi.fn(async () => ({})),
}));

import {
  accessMeaning,
  AccessBadge,
  UnverifiedMetadataBadge,
} from "@/src/features/research/ui/access-badge";
import {
  ProjectContextPanel,
  ProjectContextProvider,
  type ProjectContextData,
} from "@/src/features/research/ui/project-context-panel";
import { reorderSourcesAction } from "@/src/features/research/actions/sources";
import { SourceOrderControls } from "@/src/features/research/ui/source-order-controls";
import { TriageControls } from "@/src/features/research/ui/triage-controls";

afterEach(cleanup);

// One row of the Sources tab, as the side panel lists it.
function renderRow(source: ProjectContextData["sources"][number] | Omit<ProjectContextData["sources"][number], "hasCard">) {
  window.history.replaceState(null, "", "/research/p1?panel=sources");
  return render(
    <ProjectContextProvider userId="owner">
      <ProjectContextPanel data={{
        userId: "owner", projectId: "p1", archived: false, sourceDetail: null, sourceTools: null,
        sources: [{ hasCard: false, ...source }], content: {} as ProjectContextData["content"],
      }} />
    </ProjectContextProvider>,
  );
}

describe("the access badge", () => {
  it("says what each tier means for synthesis, in words", () => {
    // The design claim: a student never assumes a metadata-only source was
    // analysed. Every tier has to carry that, not just the readable one.
    for (const tier of Object.values(ResearchSourceAccess)) {
      expect(accessMeaning(tier).length).toBeGreaterThan(20);
    }
  });

  it("tells a metadata-only source apart from a full-text one", () => {
    expect(accessMeaning(ResearchSourceAccess.METADATA_ONLY)).toMatch(
      /no text was read|takes no part/i,
    );
    expect(accessMeaning(ResearchSourceAccess.FULL_TEXT)).toMatch(
      /takes part in synthesis/i,
    );
  });

  it("says an abstract-only source stays out of synthesis", () => {
    // The tier most likely to be misread: it sounds like Thales has read
    // something, and it has — just not the findings.
    expect(accessMeaning(ResearchSourceAccess.ABSTRACT_ONLY)).toMatch(
      /stays out of synthesis|has read its findings/i,
    );
  });

  it("renders the sentence when asked, and only the pill otherwise", () => {
    const { unmount } = render(
      <AccessBadge tier={ResearchSourceAccess.METADATA_ONLY} />,
    );
    expect(
      screen.queryByText(accessMeaning(ResearchSourceAccess.METADATA_ONLY)),
    ).toBeNull();
    unmount();

    render(<AccessBadge tier={ResearchSourceAccess.METADATA_ONLY} withMeaning />);
    expect(
      screen.getByText(accessMeaning(ResearchSourceAccess.METADATA_ONLY)),
    ).toBeTruthy();
  });
});

describe("unconfirmed metadata", () => {
  const row = {
    id: "s1",
    title: "Teacher workload and burnout",
    authors: [{ family: "Reyes", given: "A." }],
    year: 2019,
    publication: "Philippine Journal of Education",
    metadataVerified: false,
    access: ResearchSourceAccess.FULL_TEXT,
    state: ResearchSourceState.TO_READ,
    exclusionReason: null,
    cardGeneratedAt: null,
    cardDegradedGrounding: false,
    cardPartialRead: false,
    documentId: "d1",
    document: { extractionStatus: DocumentExtractionStatus.READY },
  };

  it("is marked on a row that has not been checked", () => {
    renderRow(row);

    expect(screen.getByText(/unconfirmed/i)).toBeTruthy();
  });

  it("is not marked once it has been", () => {
    renderRow({ ...row, metadataVerified: true });

    expect(screen.queryByText(/unconfirmed/i)).toBeNull();
  });

  it("reads visually distinct rather than as another status pill", () => {
    // A student scanning a list has to tell "we could not read it" from "you
    // have not checked it". The dashed outline is what carries that.
    const { container } = render(<UnverifiedMetadataBadge />);

    expect(container.querySelector(".border-dashed")).toBeTruthy();
  });

  it("separates a scanned PDF from one still being read", () => {
    // Identical from the outside, completely different about what to do next.
    const { unmount } = renderRow({
          ...row,
          document: { extractionStatus: DocumentExtractionStatus.INSUFFICIENT },
        });
    expect(screen.getByText(/scanned pdf/i)).toBeTruthy();
    unmount();

    renderRow({
          ...row,
          document: { extractionStatus: DocumentExtractionStatus.PENDING },
        });
    expect(screen.getByText(/still reading/i)).toBeTruthy();
  });

  it("says when a card read only part of its paper", () => {
    // The free path trims long papers to fit, and the row is where a student
    // scanning eleven sources finds the ones worth checking against the PDF.
    const { unmount } = renderRow({
          ...row,
          cardGeneratedAt: new Date("2026-09-14T00:00:00Z"),
          cardDegradedGrounding: true,
          cardPartialRead: true,
        });
    expect(screen.getByText(/partial read/i)).toBeTruthy();
    unmount();

    renderRow({
          ...row,
          cardGeneratedAt: new Date("2026-09-14T00:00:00Z"),
          cardDegradedGrounding: true,
        });
    expect(screen.queryByText(/partial read/i)).toBeNull();
    expect(screen.getByText(/from extracted text/i)).toBeTruthy();
  });
});

describe("excluding a source", () => {
  function renderTriage(state: ResearchSourceState) {
    render(
      <TriageControls
        sourceId="s1"
        state={state}
        relevance={null}
        exclusionReason={null}
      />,
    );
  }

  it("asks for a reason as soon as Excluded is chosen", () => {
    renderTriage(ResearchSourceState.TO_READ);

    expect(screen.queryByLabelText(/why is it excluded/i)).toBeNull();

    // Wrapped so React flushes the state change before the assertion; the
    // button is a plain toggle, not a form submit.
    act(() => {
      screen.getByRole("button", { name: "Excluded" }).click();
    });

    expect(screen.getByLabelText(/why is it excluded/i)).toBeTruthy();
  });

  it("blocks the save until one is given", () => {
    // The server enforces this too; the point of doing it here is that the
    // student finds out before the round trip rather than after it.
    renderTriage(ResearchSourceState.EXCLUDED);

    expect(
      screen.getByRole("button", { name: /save triage/i }).hasAttribute("disabled"),
    ).toBe(true);
    expect(screen.getByText(/give a reason before excluding/i)).toBeTruthy();
  });

  it("does not block any other state", () => {
    renderTriage(ResearchSourceState.READ);

    expect(
      screen.getByRole("button", { name: /save triage/i }).hasAttribute("disabled"),
    ).toBe(false);
  });
});

describe("an excluded source in the list", () => {
  it("keeps its reason in view", () => {
    renderRow({
      id: "s2", title: "Off-topic survey", authors: [], year: 2020, publication: null, metadataVerified: true,
      access: ResearchSourceAccess.METADATA_ONLY, state: ResearchSourceState.EXCLUDED,
      exclusionReason: "Different population", cardGeneratedAt: null, cardDegradedGrounding: false,
      cardPartialRead: false, documentId: null, document: null,
    });
    expect(screen.getByText(/Excluded: Different population/)).toBeTruthy();
  });
});

describe("reordering sources", () => {
  it("shows the refusal when the order could not be saved", async () => {
    vi.mocked(reorderSourcesAction).mockResolvedValueOnce({ message: "That order could not be saved. Reload and try again." });
    render(<SourceOrderControls projectId="p1" orderedIds={["a", "b"]} sourceId="a" title="Paper A" />);
    fireEvent.click(screen.getByRole("button", { name: "Move \u201cPaper A\u201d down" }));
    const alert = await waitFor(() => screen.getByRole("alert"));
    expect(alert.textContent).toBe("That order could not be saved. Reload and try again.");
  });
});
