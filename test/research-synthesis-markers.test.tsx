// @vitest-environment jsdom

import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import type { ClaimSourceLabel } from "@/src/features/research/ui/claim-chip";
import { ContradictionsView } from "@/src/features/research/ui/contradictions";
import { GapAnalysisView } from "@/src/features/research/ui/gap-analysis";
import { ThemeMapView } from "@/src/features/research/ui/theme-map";

// No raw `[Sn]` reaches a student. Ever, in any field.
//
// The validator *keeps* a marker that resolves — that is deliberate, because
// keeping it is what lets the UI render it as a chip. The consequence is that
// every generated string arrives here still carrying markers, and a field
// rendered as plain text shows the student "[S7]": a reference with no way to
// follow it, which is the exact opposite of what §4 promises. The claim
// bullets were never the only prose on this tab.
//
// A whole-subtree assertion rather than a per-field one, so a field added
// later is covered by this test before anyone remembers it exists.

const projectId = "p1";

/** Two sources, in the pack order the artifact recorded. */
const packSourceIds = ["src-a", "src-b", "src-c"];

const sources = new Map<string, ClaimSourceLabel>([
  ["src-a", { id: "src-a", label: "Hartwell 2011" }],
  ["src-b", { id: "src-b", label: "Bennett 2012" }],
  ["src-c", { id: "src-c", label: "Kim 2022" }],
]);

function claim(text: string, sourceIds: string[]) {
  return { text, sourceIds, kind: "finding" as const };
}

afterEach(cleanup);

/** Every marker in the DOM the student actually sees. */
function renderedMarkers() {
  return (document.body.textContent ?? "").match(/\[\s*S\d+\s*\]/gi) ?? [];
}

describe("no raw source marker survives to rendered output", () => {
  it("resolves the markers inside a contradiction's explanation", () => {
    // The field the manual pass caught: every claim around it rendered chips,
    // and this one paragraph kept "[S3]" and "[S7]" as literal text.
    render(
      <ContradictionsView
        projectId={projectId}
        packSourceIds={packSourceIds}
        sources={sources}
        contradictions={{
          contradictions: [
            {
              summary: "The two disagree about [S1] and its setting.",
              claims: [claim("Tablet use was structured.", ["src-a"])],
              explanation:
                "[S1] specifies structured tablet use with teacher-guided tasks, whereas [S2] and [S3] refer more generally to screen exposure.",
            },
          ],
        }}
      />,
    );

    expect(renderedMarkers()).toEqual([]);

    // Resolved, not merely stripped: the sentence still has its subject, and
    // the student can click through to the paper it names.
    expect(screen.getAllByRole("link", { name: "Hartwell 2011" }).length)
      .toBeGreaterThan(0);
    expect(
      screen.getByRole("link", { name: "Bennett 2012" }).getAttribute("href"),
    ).toBe(`/research/${projectId}/sources/src-b`);
  });

  it("resolves the markers in a gap analysis's justification and mismatch", () => {
    render(
      <GapAnalysisView
        projectId={projectId}
        packSourceIds={packSourceIds}
        sources={sources}
        hasResearchQuestion
        gapAnalysis={{
          gaps: [claim("Nothing measures [S2] in rural households.", ["src-b"])],
          justification:
            "A study here would extend [S1] and [S3] to a population neither covers.",
          matchesResearchQuestion: false,
          mismatchExplanation:
            "Your question asks about social media, but [S2] and [S3] are about screen time in general.",
        }}
      />,
    );

    expect(renderedMarkers()).toEqual([]);
  });

  it("resolves the markers in a theme name", () => {
    render(
      <ThemeMapView
        projectId={projectId}
        packSourceIds={packSourceIds}
        sources={sources}
        themeMap={{
          themes: [
            {
              name: "Confounding, as raised by [S1]",
              claims: [claim("Sleep confounds the association.", ["src-a"])],
            },
          ],
          unthemedSourceIds: [],
        }}
      />,
    );

    expect(renderedMarkers()).toEqual([]);
  });

  it("drops a marker that resolves to nothing rather than showing it", () => {
    // The validator removes these at write time. This is the second line, for
    // an artifact a student has since edited by hand: an out-of-range number
    // must leave no scar, not a literal "[S9]".
    render(
      <ThemeMapView
        projectId={projectId}
        packSourceIds={packSourceIds}
        sources={sources}
        themeMap={{
          themes: [
            {
              name: "A theme",
              claims: [claim("An edited sentence [S9] with no such source.", [])],
            },
          ],
          unthemedSourceIds: [],
        }}
      />,
    );

    expect(renderedMarkers()).toEqual([]);
    expect(document.body.textContent).toContain(
      "An edited sentence with no such source.",
    );
  });

  it("does not chip the same source twice when a claim names it inline", () => {
    render(
      <ThemeMapView
        projectId={projectId}
        packSourceIds={packSourceIds}
        sources={sources}
        themeMap={{
          themes: [
            {
              name: "A theme",
              claims: [claim("[S1] found an association.", ["src-a"])],
            },
          ],
          unthemedSourceIds: [],
        }}
      />,
    );

    expect(screen.getAllByRole("link", { name: "Hartwell 2011" })).toHaveLength(
      1,
    );
  });
});
