// @vitest-environment jsdom

import { cleanup, render, screen } from "@testing-library/react";
import { useEffect, type ReactNode, type Ref } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

// react-pdf, reduced to what the viewer relies on: Document reports its page
// count (or a load error), and each Page renders its text layer as spans and
// reports when the page and its text layer have rendered.
const pageText: Record<number, string[]> = {
  1: ["Abstract. A study of sleep."],
  2: ["Background."],
  3: ["Methods."],
  4: ["Results. Sleep depri", "vation reduced recall by a third", " in the delayed test.", " Discussion follows."],
  5: ["References."],
};

vi.mock("react-pdf", () => ({
  pdfjs: { GlobalWorkerOptions: {} },
  Document: ({ file, children, onLoadSuccess, onLoadError }: {
    file: string; children: ReactNode; onLoadSuccess: (doc: { numPages: number }) => void; onLoadError: (error: Error) => void;
  }) => {
    useEffect(() => {
      if (file === "/broken.pdf") onLoadError(new Error("bad"));
      else onLoadSuccess({ numPages: 5 });
      // Once per file, as react-pdf loads it once.
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [file]);
    return <div data-testid="document">{children}</div>;
  },
  Page: ({ pageNumber, inputRef, onRenderSuccess, onRenderTextLayerSuccess }: {
    pageNumber: number; inputRef?: Ref<HTMLDivElement>; onRenderSuccess?: () => void; onRenderTextLayerSuccess?: () => void;
  }) => {
    useEffect(() => {
      onRenderSuccess?.();
      onRenderTextLayerSuccess?.();
      // Once, as a page renders once at a given width.
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);
    return (
      <div ref={inputRef} className="react-pdf__Page" data-page-number={pageNumber}>
        <div className="react-pdf__Page__textContent textLayer">
          {pageText[pageNumber].map((text, index) => <span key={index} role="presentation">{text}</span>)}
        </div>
      </div>
    );
  },
}));
vi.mock("@/src/features/study-partner/ui/widget/ask-about-selection", () => ({
  AskAboutSelection: ({ children }: { children: ReactNode }) => <>{children}</>,
}));

const { PdfSelectableViewer } = await import("@/src/features/documents/ui/pdf-selectable-viewer");

const quote = "Sleep deprivation reduced recall by a third in the delayed test.";

beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(600);
  // Each page sits 800px below the last; the scroll box starts at the top.
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    const page = Number(this.dataset.pageNumber);
    return page ? new DOMRect(0, (page - 1) * 800, 568, 780) : new DOMRect(0, 0, 600, 700);
  });
});
afterEach(cleanup);

function scrollBox() {
  return screen.getByTestId("document").parentElement!.closest<HTMLElement>(".overflow-y-auto")!;
}

it("scrolls the requested page into view once the pages before it have rendered", async () => {
  render(<PdfSelectableViewer fileUrl="/paper.pdf" title="Paper" askAboutSelection={false} initialPage={4} />);
  await screen.findByText("References.");
  // Page 4 starts 2400px down; the 16px page gap stays visible above it.
  expect(scrollBox().scrollTop).toBe(2400 - 16);
});

it("marks the text-layer spans that cover the quote on the requested page", async () => {
  const missed = vi.fn();
  render(<PdfSelectableViewer fileUrl="/paper.pdf" title="Paper" askAboutSelection={false}
    initialPage={4} highlight={quote} onHighlightMissed={missed} />);
  await screen.findByText("References.");
  const marked = Array.from(document.querySelectorAll("[data-quote-highlight]")).map((span) => span.textContent);
  expect(marked).toEqual(["Results. Sleep depri", "vation reduced recall by a third", " in the delayed test."]);
  expect(missed).not.toHaveBeenCalled();
});

it("marks nothing and reports a miss when the quote is not in that page's text layer", async () => {
  const missed = vi.fn();
  render(<PdfSelectableViewer fileUrl="/paper.pdf" title="Paper" askAboutSelection={false}
    initialPage={3} highlight={quote} onHighlightMissed={missed} />);
  await screen.findByText("References.");
  expect(document.querySelector("[data-quote-highlight]")).toBeNull();
  expect(missed).toHaveBeenCalled();
});

it("reports a miss when the requested page is past the end of the PDF", async () => {
  const missed = vi.fn();
  render(<PdfSelectableViewer fileUrl="/paper.pdf" title="Paper" askAboutSelection={false}
    initialPage={9} highlight={quote} onHighlightMissed={missed} />);
  await screen.findByText("References.");
  expect(missed).toHaveBeenCalled();
  expect(scrollBox().scrollTop).toBe(0);
});

it("tells the caller when the PDF fails to load, and still shows its own fallback", async () => {
  const failed = vi.fn();
  render(<PdfSelectableViewer fileUrl="/broken.pdf" title="Paper" askAboutSelection={false} onLoadError={failed} />);
  expect(await screen.findByText("This PDF is temporarily unavailable.")).toBeTruthy();
  expect(failed).toHaveBeenCalledOnce();
});

it("behaves as before without the new props: every page, no scroll, no marks", async () => {
  render(<PdfSelectableViewer fileUrl="/paper.pdf" title="Paper" askAboutSelection={false} />);
  await screen.findByText("References.");
  expect(document.querySelectorAll(".react-pdf__Page")).toHaveLength(5);
  expect(scrollBox().scrollTop).toBe(0);
  expect(document.querySelector("[data-quote-highlight]")).toBeNull();
});
