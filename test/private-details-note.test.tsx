// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { readdirSync, readFileSync } from "node:fs";
import type { ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Every place a student adds a PDF, a paper or notes asks them to leave out
// other people's private details, on the page and to a screen reader.

vi.mock("next/navigation", async (original) => ({
  ...(await original<typeof import("next/navigation")>()),
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/research/p1",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/src/features/documents/actions/pdf-upload", () => ({ startPdfUploadAction: vi.fn() }));
vi.mock("@/src/features/documents/actions/uploads", () => ({ uploadPdfDocumentAction: vi.fn(), uploadPdfForComposerAction: vi.fn() }));
vi.mock("@/src/features/documents/actions/documents", () => ({ createDocumentAction: vi.fn(), updateDocumentAction: vi.fn() }));
vi.mock("@/src/features/research/actions/sources", () => ({ addUploadedSourceAction: vi.fn(), addManualSourceAction: vi.fn() }));
vi.mock("@/src/features/research/actions/scholar", () => ({ attachScholarPdfAction: vi.fn(), resolveScholarUploadAction: vi.fn() }));
vi.mock("@/src/features/research/actions/library-sources", () => ({ addFromLibraryAction: vi.fn() }));
vi.mock("@/src/features/research/actions/ai-source-details", () => ({ quoteAiDetailsAction: vi.fn(), fillAiDetailsAction: vi.fn() }));
vi.mock("@/src/features/research/actions/source-cards", () => ({ planMissingCardsAction: vi.fn(async () => ({})), generateNextMissingCardAction: vi.fn() }));
vi.mock("@/src/features/research/actions/notes", () => ({ createNoteAction: vi.fn(), updateNoteAction: vi.fn(), deleteNoteAction: vi.fn() }));
vi.mock("@/src/features/study-partner/actions/study-partner", () => ({ sendStudyPartnerMessageAction: vi.fn() }));
vi.mock("@/src/features/auth/ui/sign-in-prompt", () => ({ useSignInPrompt: () => ({ requireAuth: () => true, promptSignIn: vi.fn() }) }));
vi.mock("@/src/features/usage/ui/usage-context", () => ({ useUsage: () => ({ applyUsage: vi.fn() }) }));
vi.mock("@/src/features/study-partner/ui/study-partner-message-thread", () => ({ StudyPartnerMessageThread: () => null }));

import { CreateDocumentForm } from "@/src/features/documents/ui/create-document-form";
import { UpdateDocumentForm } from "@/src/features/documents/ui/update-document-form";
import { UploadPdfForm } from "@/src/features/documents/ui/upload-pdf-form";
import { AddSourceDialog } from "@/src/features/research/ui/add-source-dialog";
import { AttachScholarPdf } from "@/src/features/research/ui/attach-scholar-pdf";
import { ChatPapersCard } from "@/src/features/research/ui/chat-papers-card";
import { UsingPapers, type RowActions } from "@/src/features/research/ui/chat-section-card-parts";
import { NoteComposer } from "@/src/features/research/ui/note-composer";
import { NoteList } from "@/src/features/research/ui/note-list";
import { ResearchLandingComposer } from "@/src/features/research/ui/research-landing-composer";
import { StudyPartnerComposer } from "@/src/features/study-partner/ui/study-partner-composer";
import { StudyPartnerWorkspace } from "@/src/features/study-partner/ui/study-partner-workspace";

const LINE = "Don't add private details about other people, such as names from interviews.";

const press = (role: string, name: string | RegExp) => fireEvent.click(screen.getByRole(role, { name }));
const paper = (n: number) => ({
  key: `k${n}`, provider: "openalex", externalId: `W${n}`, doi: null, title: `Paper ${n}`, authors: [], year: 2020, publication: null,
  type: null, abstract: null, citedByCount: 1, isOpenAccess: false, pdfUrl: null, landingUrl: null,
});
const noText = (id: string) => ({ id, title: `Source ${id}`, state: "no-text", url: null });
const actions = { uploads: new Map(), reading: new Set(), refusals: [], openHref: () => "/", upload: vi.fn() } as unknown as RowActions;
const using = (picked: unknown[], assigned: unknown[]) => (
  <UsingPapers picked={picked as never} assigned={assigned as never} isTicked={() => false} onToggle={vi.fn()} disabled={false} actions={actions} />
);
const project = { id: "p1", title: "Sleep", phaseLabel: "Reading", sourceCount: 0, groundedCount: 1, sections: [] };
const dialog = <AddSourceDialog projectId="p1" atCap={false} sourceCount={0} maxSources={50} />;
const file = (root: ParentNode = document) => root.querySelector<HTMLElement>('input[type="file"]')!;

type Place = { file: string; page: ReactElement; open?: () => unknown; controls: () => HTMLElement[] };
const places: Record<string, Place> = {
  "the Library upload form": {
    file: "documents/ui/upload-pdf-form.tsx", page: <UploadPdfForm collections={[]} />, controls: () => [file()],
  },
  "the paste-notes form": {
    file: "documents/ui/create-document-form.tsx", page: <CreateDocumentForm collections={[]} />, controls: () => [screen.getByRole("textbox", { name: "Content" })],
  },
  "a document's notes": {
    file: "documents/ui/update-document-form.tsx",
    page: <UpdateDocumentForm document={{ id: "d1", title: "Sleep", content: "", storagePath: "a", originalFileName: null, collectionId: null }} collections={[]} />,
    controls: () => [screen.getByRole("textbox", { name: "Notes and extracted text" })],
  },
  "Add a source, upload": {
    file: "research/ui/add-source-dialog.tsx", page: dialog, open: () => press("button", "Add a source"), controls: () => [file()],
  },
  "Add a source, by hand": {
    file: "research/ui/manual-source-form.tsx", page: dialog,
    open: () => { press("button", "Add a source"); press("radio", "Enter it by hand"); },
    controls: () => [screen.getByRole("textbox", { name: "Title" })],
  },
  "a source's own page": {
    file: "research/ui/attach-scholar-pdf.tsx", page: <AttachScholarPdf projectId="p1" sourceId="s1" expanded />, controls: () => [file()],
  },
  "the paper results in a chat": {
    file: "research/ui/row-pdf-upload.tsx",
    page: <ChatPapersCard card={{ kind: "papers", query: "sleep", filters: {}, results: [paper(1), paper(2)], pages: [], failedProviders: [] } as never} projectId="p1" sessionId="s1" messageId="m1" />,
    open: async () => {
      expect(screen.queryByText(LINE)).toBeNull();
      press("button", "Select all new");
      press("button", "Add 2 to project");
      await waitFor(() => expect(screen.getAllByRole("button", { name: /^Add PDF/ })).toHaveLength(2));
    },
    controls: () => screen.getAllByRole("button", { name: /^Add PDF/ }),
  },
  "the papers of a part in a chat": {
    file: "research/ui/row-pdf-upload.tsx", page: using([noText("a"), noText("b")], [noText("c")]),
    controls: () => screen.getAllByRole("button", { name: /^Add PDF/ }),
  },
  "the Research start box": {
    file: "research/ui/research-landing-composer.tsx", page: <ResearchLandingComposer projects={[project] as never} />,
    open: () => press("button", "Add to research prompt"), controls: () => [screen.getByRole("menuitem", { name: "Upload a PDF" })],
  },
  "a chat's message box": {
    file: "study-partner/ui/study-partner-composer.tsx", page: <StudyPartnerComposer variant="immersive" returnTo="study-partner" />,
    open: () => press("button", "Add a file or document"), controls: () => [screen.getByRole("menuitem", { name: "Upload a new PDF" })],
  },
  "a new note": {
    file: "research/ui/note-composer.tsx", page: <NoteComposer projectId="p1" open onClose={vi.fn()} />,
    controls: () => [screen.getByRole("textbox", { name: "The note" })],
  },
  "a saved note": {
    file: "research/ui/note-list.tsx",
    page: <NoteList projectId="p1" emptyMessage="No notes yet." notes={[{ id: "n1", kind: "IDEA", content: "Sleep", pageRef: null, sourceId: null, sourceTitle: null, createdAt: new Date(0) }] as never} />,
    open: () => press("button", "Edit"), controls: () => [screen.getByRole("textbox", { name: "Note" })],
  },
};

beforeEach(() => {
  vi.stubGlobal("fetch", async (_url: string, init?: RequestInit) => {
    const { keys = [] } = JSON.parse(String(init?.body ?? "{}")) as { keys?: string[] };
    return Response.json({ results: keys.map((key) => ({ key, status: "added", sourceId: `src-${key}`, title: "T" })) });
  });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const describedBy = (control: HTMLElement) =>
  (control.getAttribute("aria-describedby") ?? "").split(" ").filter(Boolean).map((id) => document.getElementById(id)?.textContent);

describe("the private details line", () => {
  it.each(Object.entries(places))("is shown once, and read out with the control: %s", async (_name, { page, open, controls }) => {
    render(page);
    await open?.();

    const line = screen.getByText(LINE);
    expect(line.closest("[hidden], .sr-only, [role=menu]")).toBeNull();
    // Not a warning.
    expect(line.className).not.toContain("warning");
    expect(controls().length).toBeGreaterThan(0);
    for (const control of controls()) expect(describedBy(control)).toContain(LINE);
    // Every description still points at something.
    for (const control of document.querySelectorAll<HTMLElement>("[aria-describedby]")) expect(describedBy(control)).not.toContain(undefined);
  });

  it("isn't shown where no paper can take a PDF", () => {
    render(using([{ id: "a", title: "Read", state: "read" }], []));
    expect(screen.queryByText(LINE)).toBeNull();
  });

  it("is shown while a PDF is dragged over a chat, which sends it straight away", () => {
    render(<StudyPartnerWorkspace sessions={[]} askAboutSelection={false} preferredProvider={"AUTO" as never} attachmentOptions={[]} />);
    expect(screen.getByText("Drop your PDF to attach it").parentElement!.textContent).toContain(LINE);
  });

  it("covers every file box in the app", () => {
    const withFileBox = ["app", "src"].flatMap((folder) => readdirSync(folder, { recursive: true, encoding: "utf8" }).map((name) => `${folder}/${name.replaceAll("\\", "/")}`))
      .filter((name) => name.endsWith(".tsx") && /type="file"/.test(readFileSync(name, "utf8")));
    const covered = Object.values(places).map(({ file: name }) => `src/features/${name}`);
    expect(withFileBox.length).toBeGreaterThan(0);
    expect(withFileBox.filter((name) => !covered.includes(name))).toEqual([]);
  });
});
