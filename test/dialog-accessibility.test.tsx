// @vitest-environment jsdom

import { useState } from "react";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Dialog } from "@/src/ui/dialog";
import { CreateProjectDialog } from "@/src/features/research/ui/create-project-dialog";
import { DeleteSourceButton } from "@/src/features/research/ui/delete-source-button";
import { SettingsDialog } from "@/src/features/settings/ui/settings-dialog";
import { AddDocumentDialog } from "@/src/features/documents/ui/add-document-dialog";

const mocks = vi.hoisted(() => ({ back: vi.fn(), createProject: vi.fn(), deleteSource: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ back: mocks.back }) }));
vi.mock("@/src/features/research/actions/projects", () => ({ createResearchProjectAction: mocks.createProject }));
vi.mock("@/src/features/research/actions/sources", () => ({ deleteSourceAction: mocks.deleteSource }));

vi.mock("@/src/features/auth/ui/sign-in-prompt", () => ({
  useSignInPrompt: () => ({
    requireAuth: (continuation: () => void) => continuation(),
  }),
}));
vi.mock(
  "@/src/features/documents/ui/documents-upload-context",
  () => ({ useRegisterDocumentsFormOpener: vi.fn() }),
);
vi.mock("@/src/features/documents/ui/upload-pdf-form", () => ({
  UploadPdfForm: () => <input aria-label="PDF file" />,
}));
vi.mock("@/src/features/documents/ui/create-document-form", () => ({
  CreateDocumentForm: () => <textarea aria-label="Document notes" />,
}));

function DialogHarness() {
  const [open, setOpen] = useState(false);

  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        Open dialog
      </button>
      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        title="Test dialog"
      >
        <button type="button">First action</button>
        <button type="button">Last action</button>
      </Dialog>
    </>
  );
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("existing modal callers retain the centered Dialog variant", () => {
  function centeredDialog(name: string, width: string) {
    const dialog = screen.getByRole("dialog", { name });
    expect(dialog.classList.contains(width)).toBe(true);
    expect(dialog.classList.contains("rounded-dialog")).toBe(true);
    expect(dialog.parentElement?.classList.contains("justify-center")).toBe(true);
    expect(dialog.getAttribute("aria-modal")).toBe("true");
    return dialog;
  }

  it("keeps the Settings overlay centered and goes back on Escape", () => {
    render(<SettingsDialog><p>Preferences</p></SettingsDialog>);
    // The bare frame: 960 wide from sm up, the whole screen on a phone.
    const dialog = screen.getByRole("dialog", { name: "Settings" });
    expect(dialog.classList.contains("sm:max-w-[960px]")).toBe(true);
    expect(dialog.classList.contains("h-dvh")).toBe(true);
    expect(dialog.classList.contains("sm:rounded-dialog")).toBe(true);
    expect(dialog.parentElement?.classList.contains("justify-center")).toBe(true);
    expect(dialog.getAttribute("aria-modal")).toBe("true");
    expect(within(dialog).getByText("Preferences")).toBeTruthy();
    const close = within(dialog).getByRole("button", { name: "Close settings" });
    expect(document.activeElement).toBe(close);
    fireEvent.keyDown(close, { key: "Escape" });
    expect(mocks.back).toHaveBeenCalledOnce();
  });

  it("keeps delete confirmation centered and makes cancelling safe", () => {
    render(<DeleteSourceButton projectId="p1" sourceId="s1" title="A paper" noteCount={1} />);
    const opener = screen.getByRole("button", { name: "Remove this source" });
    opener.focus();
    fireEvent.click(opener);
    const dialog = centeredDialog("Remove this source?", "max-w-lg");
    expect(within(dialog).getByRole("button", { name: "Remove source" })).toBeTruthy();
    expect(mocks.deleteSource).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole("button", { name: "Keep it" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(opener);
    expect(mocks.deleteSource).not.toHaveBeenCalled();
  });

  it("keeps project creation centered and focuses the title input", () => {
    const close = vi.fn();
    render(<CreateProjectDialog open onClose={close} defaultCitationStyle="APA7" />);
    const dialog = centeredDialog("Start a research project", "max-w-2xl");
    expect(document.activeElement).toBe(within(dialog).getByRole("textbox", { name: "Working title" }));
    expect(within(dialog).getByRole("button", { name: "Create project" })).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(close).toHaveBeenCalledOnce();
    expect(mocks.createProject).not.toHaveBeenCalled();
  });
});

describe("shared dialog behavior", () => {
  it("moves focus inside, traps Tab in both directions, and restores the opener", () => {
    render(<DialogHarness />);
    const opener = screen.getByRole("button", { name: "Open dialog" });

    opener.focus();
    fireEvent.click(opener);
    const first = screen.getByRole("button", { name: "First action" });
    const last = screen.getByRole("button", { name: "Last action" });

    expect(document.activeElement).toBe(first);
    last.focus();
    expect(fireEvent.keyDown(document, { key: "Tab" })).toBe(false);
    expect(document.activeElement).toBe(first);

    first.focus();
    expect(
      fireEvent.keyDown(document, { key: "Tab", shiftKey: true }),
    ).toBe(false);
    expect(document.activeElement).toBe(last);

    opener.focus();
    expect(fireEvent.keyDown(document, { key: "Tab" })).toBe(false);
    expect(document.activeElement).toBe(first);

    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(opener);
  });

  it("dismisses from the backdrop but not from a click inside the panel", () => {
    const { container } = render(<DialogHarness />);
    const opener = screen.getByRole("button", { name: "Open dialog" });

    opener.focus();
    fireEvent.click(opener);
    fireEvent.click(screen.getByRole("button", { name: "First action" }));
    expect(screen.getByRole("dialog")).not.toBeNull();

    const backdrop = container.querySelector<HTMLElement>(
      "[data-dialog-backdrop]",
    );
    expect(backdrop).not.toBeNull();
    fireEvent.click(backdrop!);

    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(opener);
  });

  // A panel taller than the viewport makes the wrapper scroll, and an
  // absolutely positioned backdrop is sized to that wrapper's own box rather
  // than its scrollable contents — so it scrolled out of view and left the
  // strip beside the panel undimmed and unclickable. jsdom does no layout, so
  // the scroll itself is not observable here; the positioning the fix turns on
  // is, and it is the whole of the fix.
  it("pins the backdrop to the viewport so a scrolled panel stays covered", () => {
    const { container } = render(<DialogHarness />);

    fireEvent.click(screen.getByRole("button", { name: "Open dialog" }));
    const backdrop = container.querySelector<HTMLElement>(
      "[data-dialog-backdrop]",
    );

    expect(backdrop).not.toBeNull();
    expect(backdrop!.classList.contains("fixed")).toBe(true);
    expect(backdrop!.classList.contains("absolute")).toBe(false);
    expect(backdrop!.classList.contains("inset-0")).toBe(true);
  });
});

describe("add-document dialog", () => {
  it("stays mounted while closed and restores its opener on close", () => {
    const { container } = render(<AddDocumentDialog collections={[]} />);
    const opener = screen.getByRole("button", { name: "Upload PDF" });

    expect(container.querySelector('[aria-label="PDF file"]')).not.toBeNull();
    expect(screen.queryByRole("dialog")).toBeNull();

    opener.focus();
    fireEvent.click(opener);
    expect(screen.getByRole("dialog").getAttribute("aria-modal")).toBe("true");
    expect(document.activeElement).toBe(
      screen.getByRole("button", { name: "Close" }),
    );

    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(opener);
  });

  it("opens on the notes tab from Write notes and on the PDF tab from Upload PDF", () => {
    render(<AddDocumentDialog collections={[]} />);

    fireEvent.click(screen.getByRole("button", { name: "Write notes" }));
    expect(screen.getByRole("tab", { name: "Write notes" }).getAttribute("aria-selected")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: "Close" }));

    fireEvent.click(screen.getByRole("button", { name: "Upload PDF" }));
    expect(screen.getByRole("tab", { name: "Upload a PDF" }).getAttribute("aria-selected")).toBe("true");
  });

  it("wires panels and supports arrow, Home, and End tab navigation", () => {
    render(<AddDocumentDialog collections={[]} />);
    fireEvent.click(screen.getByRole("button", { name: "Upload PDF" }));
    const pdfTab = screen.getByRole("tab", { name: "Upload a PDF" });
    const notesTab = screen.getByRole("tab", { name: "Write notes" });

    expect(pdfTab.getAttribute("aria-selected")).toBe("true");
    expect(pdfTab.getAttribute("aria-controls")).toBe(
      "add-document-source-panel-pdf",
    );
    expect(
      document
        .getElementById("add-document-source-panel-pdf")
        ?.getAttribute("aria-labelledby"),
    ).toBe("add-document-source-tab-pdf");

    pdfTab.focus();
    expect(fireEvent.keyDown(pdfTab, { key: "ArrowRight" })).toBe(false);
    expect(document.activeElement).toBe(notesTab);
    expect(notesTab.getAttribute("aria-selected")).toBe("true");
    expect(document.getElementById("add-document-source-panel-pdf")?.hidden).toBe(
      true,
    );
    expect(
      document.getElementById("add-document-source-panel-notes")?.hidden,
    ).toBe(false);

    fireEvent.keyDown(notesTab, { key: "Home" });
    expect(document.activeElement).toBe(pdfTab);
    fireEvent.keyDown(pdfTab, { key: "End" });
    expect(document.activeElement).toBe(notesTab);
  });
});
