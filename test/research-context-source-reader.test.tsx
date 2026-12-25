// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

// The PDF viewer, reduced to the props this reader passes and buttons that fire
// its two callbacks.
vi.mock("@/src/features/documents/ui/pdf-selectable-viewer-lazy", () => ({
  PdfSelectableViewer: (props: {
    fileUrl: string; initialPage?: number; highlight?: string;
    onHighlightMissed?: () => void; onLoadError?: () => void;
  }) => (
    <div data-testid="pdf" data-file={props.fileUrl} data-page={props.initialPage} data-highlight={props.highlight}>
      <button type="button" onClick={props.onHighlightMissed}>miss</button>
      <button type="button" onClick={props.onLoadError}>fail</button>
    </div>
  ),
}));
vi.mock("@/src/features/research/ui/note-composer", () => ({ NoteComposer: () => null }));

const { ContextSourceReader } = await import("@/src/features/research/ui/context-source-reader");

afterEach(cleanup);

const quote = "Sleep deprivation reduced recall by a third in the delayed test.";
const pageLocation = { findingId: "f1", label: "PDF p. 4", quote, pdfPage: 4, section: null };
const fallbackText = "## Page 4\n\nResults. " + quote + "\n\n## Page 5\n\nDiscussion.";

function renderPdf(text: string | null = fallbackText) {
  return render(<ContextSourceReader projectId="p1" sourceId="s1" title="Paper" askAboutSelection={false}
    location={pageLocation} reader={{ kind: "pdf", fileUrl: "/api/uploads/documents/doc-1/file", fallbackText: text }} />);
}

it("opens the PDF at the finding's page with the quote to highlight, under a page heading", () => {
  renderPdf();
  const section = document.getElementById("source-reader")!;
  expect(section).toBeTruthy();
  expect(screen.getByRole("heading", { name: "PDF, page 4" })).toBeTruthy();
  const pdf = screen.getByTestId("pdf");
  expect(pdf.dataset).toMatchObject({ file: "/api/uploads/documents/doc-1/file", page: "4", highlight: quote });
  expect(screen.queryByText(/Look for:/)).toBeNull();
});

it("shows the quote to look for, as text, when the highlight could not be placed", () => {
  renderPdf();
  fireEvent.click(screen.getByRole("button", { name: "miss" }));
  const line = screen.getByText(`Look for: "${quote}"`);
  expect(line.querySelector("*")).toBeNull();
  // Above the page, not below it.
  expect(line.compareDocumentPosition(screen.getByTestId("pdf")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
});

it("switches to the text reader at the quote when the PDF fails to load and text exists", () => {
  renderPdf();
  fireEvent.click(screen.getByRole("button", { name: "fail" }));
  expect(screen.queryByTestId("pdf")).toBeNull();
  const region = screen.getByRole("region", { name: "Full text of this source" });
  expect(Array.from(region.querySelectorAll("mark")).map((mark) => mark.textContent).join("")).toBe(quote);
  expect(screen.getByRole("heading", { name: "Page 4" })).toBeTruthy();
  expect(region.textContent).not.toContain("[Page");
  expect(screen.getByText("Extracted text, PDF pages 4–5")).toBeTruthy();
});

it("leaves the viewer's own failure message when the PDF fails and there is no text", () => {
  renderPdf(null);
  fireEvent.click(screen.getByRole("button", { name: "fail" }));
  expect(screen.getByTestId("pdf")).toBeTruthy();
  expect(screen.queryByRole("region", { name: "Full text of this source" })).toBeNull();
});

it("opens a text-only source at its section, headed by the section", () => {
  const text = "## §1 Methods\n\nWe recruited.\n\n## §2 Results\n\n" + quote;
  render(<ContextSourceReader projectId="p1" sourceId="s1" title="Paper" askAboutSelection={false}
    location={{ findingId: "f2", label: "§ §2 Results", quote, pdfPage: null, section: "§2 Results" }}
    reader={{ kind: "text", text }} />);
  const section = document.getElementById("source-reader")!;
  expect(section.querySelector(":scope > h3")?.textContent).toBe("§2 Results");
  expect(screen.getByRole("region", { name: "§2 Results" })).toBe(section);
  const region = screen.getByRole("region", { name: "Full text of this source" });
  expect(Array.from(region.querySelectorAll("mark")).map((mark) => mark.textContent).join("")).toBe(quote);
  expect(screen.getByText("Full text")).toBeTruthy();
});

it("shows the look-for line when the quote cannot be placed in the text", () => {
  render(<ContextSourceReader projectId="p1" sourceId="s1" title="Paper" askAboutSelection={false}
    location={{ findingId: "f2", label: "§ §2 Results", quote, pdfPage: null, section: "§2 Results" }}
    reader={{ kind: "text", text: "## §2 Results\n\nSomething else entirely." }} />);
  expect(screen.getByText(`Look for: "${quote}"`)).toBeTruthy();
});
