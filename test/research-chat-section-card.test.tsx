// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  push: vi.fn(), refresh: vi.fn(), replace: vi.fn(), setTarget: vi.fn(), run: vi.fn(), addPart: vi.fn(), addSection: vi.fn(),
  triage: vi.fn(),
  addCardPart: vi.fn(), createOutline: vi.fn(), plan: vi.fn(), next: vi.fn(), attach: vi.fn(), start: vi.fn(),
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: mocks.push, refresh: mocks.refresh, replace: mocks.replace }),
  usePathname: () => window.location.pathname,
  useSearchParams: () => new URLSearchParams(window.location.search),
}));
vi.mock("@/src/features/research/actions/chat-section-card", () => ({
  setSectionCardTargetAction: mocks.setTarget, runSectionCardAction: mocks.run, addSectionCardPartAction: mocks.addCardPart,
}));
vi.mock("@/src/features/research/actions/outline", () => ({
  addPartAction: mocks.addPart, addSectionAction: mocks.addSection, createOutlineAction: mocks.createOutline,
}));
vi.mock("@/src/features/research/actions/source-cards", () => ({ planMissingCardsAction: mocks.plan, generateNextMissingCardAction: mocks.next }));
vi.mock("@/src/features/research/actions/scholar", () => ({ attachScholarPdfAction: mocks.attach }));
vi.mock("@/src/features/documents/actions/pdf-upload", () => ({ startPdfUploadAction: mocks.start }));
// The Sources tab's own triage action: the only way a source becomes Read.
vi.mock("@/src/features/research/actions/sources", () => ({ setSourceTriageAction: mocks.triage }));

import { ChatSectionCard } from "@/src/features/research/ui/chat-section-card";
import { ResearchChat } from "@/src/features/research/ui/research-chat";
import { DRAFT_CONFIRM_BODY, offeredModes } from "@/src/features/research/domain/assist-mode";
import type { SectionCard } from "@/src/features/research/domain/chat-reply";
import type { ChatTurnSectionCard, SectionCardLive } from "@/src/features/research/domain/chat-section-card";
import type { ResearchChatTurn } from "@/src/features/research/domain/chats";
import { panelHrefKeepingChat } from "@/src/features/research/domain/panel-param";
import { BENEFICIARY_REQUIRED } from "@/src/features/research/domain/part-formats";
import { startReading, stopReading } from "@/src/features/research/ui/card-reading-store";
import type { WriteHandoffSection } from "@/src/features/research/ui/write-handoff-card";
import { ADDRESS, InstantXhr } from "@/test/support/fake-upload";

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal("XMLHttpRequest", InstantXhr);
  mocks.start.mockResolvedValue({ uploadId: "up-1", url: ADDRESS });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

type Ready = Extract<SectionCardLive, { state: "ready" }>;
type Assist = NonNullable<Ready["assist"]>;

const stored = (over: Partial<SectionCard> = {}): SectionCard => ({
  kind: "section", sectionId: "p1", candidateIds: [], missingPart: null, pickedSourceIds: [], format: null, outcome: null, ...over,
});
const assist = (over: Partial<Assist> = {}): Assist => ({
  offered: offeredModes({ preference: "up_to_draft", hasAssignedSources: true }),
  preference: "up_to_draft",
  holds: { COACH: 12, STRUCTURE: 40, DRAFT: 75 },
  hasResearchQuestion: true,
  ...over,
});
const ready = (over: Partial<Ready> = {}, part: Partial<Ready["part"]> = {}): Ready => ({
  state: "ready",
  part: {
    id: "p1", title: "Background of the Study", chapterTitle: "Introduction", slot: "custom-x",
    formats: [], format: null, beneficiaries: [], assistMode: "COACH", ...part,
  },
  picked: [],
  assigned: [{ id: "a1", title: "Assigned paper", state: "read" }],
  assist: assist(),
  readCredits: 40,
  ...over,
});
const ids = { projectId: "proj", sessionId: "s1", messageId: "m1" };
const show = (live: SectionCardLive | undefined, over: Partial<SectionCard> = {}, extra: Partial<Parameters<typeof ChatSectionCard>[0]> = {}) =>
  render(<ChatSectionCard card={{ ...stored(over), ...(live ? { live } : {}) } as ChatTurnSectionCard} {...ids} {...extra} />);
const form = (call: unknown[]) => call[1] as FormData;
const runButton = (name: RegExp | string = /^(Get coaching|Write structure|Write draft)$/) =>
  screen.getByRole("button", { name }) as HTMLButtonElement;
const radio = (name: string) => screen.getByRole("radio", { name: new RegExp("^" + name) }) as HTMLInputElement;
const box = (name: string) => screen.getByRole("checkbox", { name }) as HTMLInputElement;

describe("states", () => {
  it("removed: one line and nothing to press", () => {
    show({ state: "removed" });
    expect(screen.getByText("Part removed.")).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("choose: Which part? posts the picked part, then refreshes", async () => {
    mocks.setTarget.mockResolvedValue({ saved: true });
    show({ state: "choose", candidates: [
      { id: "a", title: "Scope", chapterTitle: "Introduction" }, { id: "b", title: "Scope", chapterTitle: "Methods" },
    ] }, { sectionId: null, candidateIds: ["a", "b"] });
    expect(screen.getByText("Which part?")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Scope · Methods" }));
    await waitFor(() => expect(mocks.refresh).toHaveBeenCalled());
    const data = form(mocks.setTarget.mock.calls[0]);
    expect(Object.fromEntries(data)).toEqual({ projectId: "proj", sessionId: "s1", messageId: "m1", sectionId: "b" });
  });

  it("choose: a refused pick says why and does not refresh", async () => {
    mocks.setTarget.mockResolvedValue({ message: "That section could not be found." });
    show({ state: "choose", candidates: [{ id: "a", title: "Scope", chapterTitle: "Introduction" }] }, { sectionId: null });
    fireEvent.click(screen.getByRole("button", { name: "Scope · Introduction" }));
    expect((await screen.findByRole("alert")).textContent).toBe("That section could not be found.");
    expect(mocks.refresh).not.toHaveBeenCalled();
  });

  it("missing: adds the part through the card's own action (which never duplicates), then refreshes", async () => {
    mocks.addCardPart.mockResolvedValue({ saved: true });
    const missingPart = { slot: "significance", title: "Significance of the Study", chapterSlot: "introduction" };
    show({ state: "missing", chapterId: "ch1", chapterTitle: "Introduction", chapters: [{ id: "ch1", title: "Introduction" }], hasResearchQuestion: true },
      { sectionId: null, missingPart });
    expect(screen.getByText("Introduction has no Significance of the Study yet.")).toBeTruthy();
    expect(screen.queryByText("Save a research question first.")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Add Significance of the Study to Introduction" }));
    await waitFor(() => expect(mocks.refresh).toHaveBeenCalled());
    expect(Object.fromEntries(form(mocks.addCardPart.mock.calls[0]))).toEqual({ projectId: "proj", sessionId: "s1", messageId: "m1", chapterId: "ch1" });
    expect(mocks.addPart).not.toHaveBeenCalled();
    expect(mocks.setTarget).not.toHaveBeenCalled();
  });

  it("missing with the template chapter gone: a chapter select, posting the chosen chapter", async () => {
    mocks.addCardPart.mockResolvedValue({ saved: true });
    const missingPart = { slot: "significance", title: "Significance of the Study", chapterSlot: "introduction" };
    show({ state: "missing", chapterId: null, chapterTitle: null, chapters: [{ id: "c1", title: "Opening" }, { id: "c2", title: "Methods" }], hasResearchQuestion: true },
      { sectionId: null, missingPart });
    fireEvent.change(screen.getByRole("combobox", { name: "Chapter" }), { target: { value: "c2" } });
    fireEvent.click(screen.getByRole("button", { name: "Add Significance of the Study to Methods" }));
    await waitFor(() => expect(mocks.addCardPart).toHaveBeenCalled());
    expect(form(mocks.addCardPart.mock.calls[0]).get("chapterId")).toBe("c2");
  });

  it("missing: a refused add says why and does not refresh", async () => {
    mocks.addCardPart.mockResolvedValue({ message: "That chapter could not be found." });
    const missingPart = { slot: "significance", title: "Significance of the Study", chapterSlot: "introduction" };
    show({ state: "missing", chapterId: "ch1", chapterTitle: "Introduction", chapters: [{ id: "ch1", title: "Introduction" }], hasResearchQuestion: true },
      { sectionId: null, missingPart });
    fireEvent.click(screen.getByRole("button", { name: "Add Significance of the Study to Introduction" }));
    expect((await screen.findByRole("alert")).textContent).toBe("That chapter could not be found.");
    expect(mocks.refresh).not.toHaveBeenCalled();
  });
});

describe("what's missing, in order", () => {
  const missingPart = { slot: "significance", title: "Significance of the Study", chapterSlot: "introduction" };

  it("no outline and no question: both steps in order, each with its action, never Part removed.", () => {
    show({ state: "no-outline", hasResearchQuestion: false }, { sectionId: null, missingPart });
    expect(screen.queryByText("Part removed.")).toBeNull();
    const steps = within(screen.getByRole("list", { name: "To write Significance of the Study" })).getAllByRole("listitem");
    expect(steps.map((step) => step.textContent)).toEqual([
      "Save a research question first.Open Question",
      "This project has no outline yet.Create the outline",
    ]);
    expect(within(steps[0]).getByRole("link", { name: "Open Question" }).getAttribute("href")).toBe("/research/proj?panel=question&chat=s1");
  });

  it("Create the outline runs the free outline action, then refreshes so the card finds its part", async () => {
    mocks.createOutline.mockResolvedValue({ saved: true });
    show({ state: "no-outline", hasResearchQuestion: true }, { sectionId: null, missingPart });
    expect(screen.queryByText("Save a research question first.")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Create the outline" }));
    await waitFor(() => expect(mocks.refresh).toHaveBeenCalled());
    expect(Object.fromEntries(form(mocks.createOutline.mock.calls[0]))).toEqual({ projectId: "proj" });
    expect(mocks.run).not.toHaveBeenCalled();
  });

  it("a refused outline says why and does not refresh", async () => {
    mocks.createOutline.mockResolvedValue({ message: "That project could not be found." });
    show({ state: "no-outline", hasResearchQuestion: true }, { sectionId: null, missingPart });
    fireEvent.click(screen.getByRole("button", { name: "Create the outline" }));
    expect((await screen.findByRole("alert")).textContent).toBe("That project could not be found.");
    expect(mocks.refresh).not.toHaveBeenCalled();
  });

  it("a missing part in a project with no question: the question step first, then Add", () => {
    show({ state: "missing", chapterId: "ch1", chapterTitle: "Introduction", chapters: [{ id: "ch1", title: "Introduction" }], hasResearchQuestion: false },
      { sectionId: null, missingPart });
    const steps = within(screen.getByRole("list", { name: "To write Significance of the Study" })).getAllByRole("listitem");
    expect(steps[0].textContent).toContain("Save a research question first.");
    expect(steps[1].textContent).toContain("Introduction has no Significance of the Study yet.");
  });

  it("ready: title, chapter, papers with their states, and the assigned list without checkboxes", () => {
    show(ready({ picked: [
      { id: "r", title: "Read paper", state: "read" },
      { id: "g", title: "Unread paper", state: "unread" },
      { id: "u", title: "Unmarked paper", state: "unmarked", triage: { relevance: null, exclusionReason: "" } },
      { id: "n", title: "No text paper", state: "no-text" },
      { id: "x", title: "Gone paper", state: "removed" },
    ] }));
    expect(screen.getByRole("heading", { name: "Background of the Study" })).toBeTruthy();
    expect(screen.getByText("in Introduction")).toBeTruthy();
    expect(screen.getByText("Using")).toBeTruthy();
    expect(box("Read paper").checked).toBe(true);
    expect(box("Unread paper").checked).toBe(true);
    expect(box("Unmarked paper").checked).toBe(true);
    expect(box("Unmarked paper").disabled).toBe(false);
    expect(box("No text paper").checked).toBe(false);
    expect(box("No text paper").disabled).toBe(true);
    expect(box("Gone paper").checked).toBe(false);
    expect(box("Gone paper").disabled).toBe(true);
    expect(screen.getByText("Not read by Thales yet.")).toBeTruthy();
    expect(screen.queryByText("Reading…")).toBeNull();
    expect(screen.getByText("Not marked read yet.")).toBeTruthy();
    expect(screen.getByText("No full text yet.")).toBeTruthy();
    expect(screen.getByText("Removed from project")).toBeTruthy();
    const assigned = screen.getByRole("list", { name: "Already assigned to this part" });
    expect(within(assigned).getByText("Assigned paper")).toBeTruthy();
    expect(within(assigned).queryByRole("checkbox")).toBeNull();
  });

  it("a row with no full text links to the paper's page in a new tab, when there is one", () => {
    show(ready({
      picked: [{ id: "n", title: "Paywalled paper", state: "no-text", url: "https://example.org/paper" }, { id: "m", title: "No page", state: "no-text" }],
      assigned: [{ id: "a", title: "Assigned abstract", state: "no-text", url: "https://doi.org/10.1/a" }, { id: "r", title: "Read one", state: "read" }],
    }));
    const links = screen.getAllByRole("link", { name: /^Open paper: / });
    expect(links.map((link) => [link.getAttribute("aria-label"), link.getAttribute("href")])).toEqual([
      ["Open paper: Paywalled paper (opens in a new tab)", "https://example.org/paper"],
      ["Open paper: Assigned abstract (opens in a new tab)", "https://doi.org/10.1/a"],
    ]);
    for (const link of links) {
      expect(link.textContent).toBe("Open paper");
      expect(link.getAttribute("target")).toBe("_blank");
      expect(link.getAttribute("rel")).toContain("noopener");
    }
    expect(screen.getAllByRole("button", { name: /^Add PDF: / })).toHaveLength(3);
  });

  it("describes Coach with the word part", () => {
    show(ready());
    expect(screen.getByText("Questions about your own writing, and what to weigh. Writes nothing into your part.")).toBeTruthy();
    expect(screen.queryByText(/Writes nothing into your section/)).toBeNull();
  });

  it("renders a <script> paper title as text", () => {
    const title = "<script>alert(1)</script>";
    const { container } = show(ready({ picked: [{ id: "r", title, state: "read" }] }));
    expect(box(title)).toBeTruthy();
    expect(container.querySelector("script")).toBeNull();
  });

  it("an older card with an outcome shows the outcome and Open <Part> only", () => {
    show(ready({ assist: null }), { outcome: { status: "written", mode: "DRAFT", sectionId: "p1", at: "2026-12-07T00:00:00Z" } });
    expect(screen.getByText("Done. Draft is in the AI column of Background of the Study.")).toBeTruthy();
    const open = screen.getByRole("link", { name: "Open Background of the Study" });
    expect(open.getAttribute("href")).toBe("/research/proj?panel=draft&section=p1&mode=DRAFT&chat=s1#research-draft-section");
    expect(screen.queryByRole("checkbox")).toBeNull();
    expect(screen.queryByRole("radio")).toBeNull();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("an older card nobody ran offers only Open <Part>", () => {
    show(ready({ assist: null }));
    expect(screen.getByRole("link", { name: "Open Background of the Study" }).getAttribute("href"))
      .toBe("/research/proj?panel=draft&section=p1&chat=s1#research-draft-section");
    expect(screen.queryByRole("radio")).toBeNull();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("a coached outcome shows its points, then Open <Part>", () => {
    show(ready({ assist: null }), { outcome: { status: "coached", sectionId: "p1", at: "x", points: [
      { decision: "Which gap does this study fill?", considerations: ["Local studies"], justifyAgainst: "Why now?" },
    ] } });
    expect(screen.getByText("Which gap does this study fill?")).toBeTruthy();
    expect(screen.getByText("Local studies")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Open Background of the Study" })).toBeTruthy();
  });
});

describe("which AI coached", () => {
  const points = [{ decision: "Which gap?", considerations: [], justifyAgainst: "" }];

  it("is said on the fresh answer", async () => {
    mocks.run.mockResolvedValue({ coach: { points, provider: "GROQ", wasBackup: true }, done: { href: "/research/proj" } });
    show(ready());
    fireEvent.click(runButton());
    expect(await screen.findByText("Written by Groq, a backup AI")).toBeTruthy();
  });

  it("is still said after a reload, and not when it was never saved or is unknown", () => {
    const coached = (extra: object) => ({ outcome: { status: "coached" as const, sectionId: "p1", at: "x", points, ...extra } });
    show(ready({ assist: null }), coached({ provider: "GEMINI", wasBackup: false }));
    expect(screen.getByText("Written by Gemini")).toBeTruthy();
    cleanup();
    show(ready({ assist: null }), coached({}));
    expect(screen.queryByText(/Written by/)).toBeNull();
    cleanup();
    show(ready({ assist: null }), coached({ provider: "OTHER", wasBackup: true }));
    expect(screen.queryByText(/Written by/)).toBeNull();
  });
});

describe("a paper not marked read yet", () => {
  const unmarked = (id: string, title: string, relevance: number | null = null, exclusionReason = "") =>
    ({ id, title, state: "unmarked" as const, triage: { relevance, exclusionReason } });

  it("gets Open and Mark read on its row, picked or assigned; other rows get neither", () => {
    show(ready({
      picked: [unmarked("u", "Unmarked pick"), { id: "r", title: "Read pick", state: "read" }, { id: "g", title: "Unread pick", state: "unread" }],
      assigned: [unmarked("a2", "Unmarked assigned"), { id: "a1", title: "Assigned paper", state: "read" }],
    }));
    expect(screen.getAllByText("Not marked read yet.")).toHaveLength(2);
    expect(screen.getByRole("button", { name: "Mark read: Unmarked pick" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Mark read: Unmarked assigned" })).toBeTruthy();
    expect(screen.getAllByRole("button", { name: /^Mark read/ })).toHaveLength(2);
    expect(screen.getAllByRole("link", { name: /^Open (Unmarked|Read|Reading|Assigned)/ })).toHaveLength(2);
  });

  it("Open opens that source in the Sources tab, keeping chat=", () => {
    show(ready({ picked: [unmarked("u", "Unmarked pick")], assigned: [unmarked("a2", "Unmarked assigned")] }));
    expect(screen.getByRole("link", { name: "Open Unmarked pick" }).getAttribute("href"))
      .toBe(panelHrefKeepingChat("proj", "s1", "sources", { source: "u" }));
    expect(screen.getByRole("link", { name: "Open Unmarked pick" }).getAttribute("href")).toBe("/research/proj?panel=sources&source=u&chat=s1");
    expect(screen.getByRole("link", { name: "Open Unmarked assigned" }).getAttribute("href")).toBe("/research/proj?panel=sources&source=a2&chat=s1");
  });

  it("Mark read calls the Sources tab's triage action for that source only, keeping its triage, then refreshes", async () => {
    mocks.triage.mockResolvedValue({ saved: true });
    show(ready({ picked: [unmarked("u", "Unmarked pick", 2), unmarked("v", "Other pick")], assigned: [unmarked("a2", "Unmarked assigned", null, "Old note")] }));
    fireEvent.click(screen.getByRole("button", { name: "Mark read: Unmarked pick" }));
    await waitFor(() => expect(mocks.refresh).toHaveBeenCalledTimes(1));
    expect(mocks.triage).toHaveBeenCalledTimes(1);
    expect(Object.fromEntries(form(mocks.triage.mock.calls[0]))).toEqual({ sourceId: "u", state: "READ", relevance: "2", exclusionReason: "" });
    expect(mocks.run).not.toHaveBeenCalled();
    expect(mocks.setTarget).not.toHaveBeenCalled();
  });

  it("Mark read posts the stored exclusion note and an empty relevance as the Sources tab would", async () => {
    mocks.triage.mockResolvedValue({ saved: true });
    show(ready({ picked: [], assigned: [unmarked("a2", "Unmarked assigned", null, "Old note")] }));
    fireEvent.click(screen.getByRole("button", { name: "Mark read: Unmarked assigned" }));
    await waitFor(() => expect(mocks.triage).toHaveBeenCalledTimes(1));
    expect(Object.fromEntries(form(mocks.triage.mock.calls[0]))).toEqual({ sourceId: "a2", state: "READ", relevance: "", exclusionReason: "Old note" });
  });

  it("a refused Mark read says why under that paper's row and does not refresh", async () => {
    mocks.triage.mockResolvedValue({ message: "That source could not be found." });
    show(ready({ picked: [unmarked("u", "Unmarked pick"), unmarked("v", "Other pick")] }));
    fireEvent.click(screen.getByRole("button", { name: "Mark read: Unmarked pick" }));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toBe("That source could not be found.");
    expect(alert.closest("li")?.textContent).toContain("Unmarked pick");
    expect(alert.closest("li")?.textContent).not.toContain("Other pick");
    expect(mocks.refresh).not.toHaveBeenCalled();
    expect((screen.getByRole("button", { name: "Mark read: Unmarked pick" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("Mark read stays busy after saving until the refreshed card shows the paper read", async () => {
    mocks.triage.mockResolvedValue({ saved: true });
    const before = ready({ picked: [unmarked("u", "Unmarked pick"), unmarked("v", "Other pick")] });
    const { rerender } = show(before);
    fireEvent.click(screen.getByRole("button", { name: "Mark read: Unmarked pick" }));
    await waitFor(() => expect(mocks.refresh).toHaveBeenCalled());
    const button = screen.getByRole("button", { name: "Mark read: Unmarked pick" }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    expect(button.getAttribute("aria-busy")).toBe("true");
    rerender(<ChatSectionCard card={{ ...stored(), live: { ...before, picked: [{ id: "u", title: "Unmarked pick", state: "read" }, unmarked("v", "Other pick")] } }} {...ids} />);
    expect((screen.getByRole("button", { name: "Mark read: Other pick" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("Mark read works again if the paper later shows as not marked read (set back in Sources)", async () => {
    mocks.triage.mockResolvedValue({ saved: true });
    const before = ready({ picked: [unmarked("u", "Unmarked pick")] });
    const card = (live: typeof before) => <ChatSectionCard card={{ ...stored(), live }} {...ids} />;
    const { rerender } = show(before);
    fireEvent.click(screen.getByRole("button", { name: "Mark read: Unmarked pick" }));
    await waitFor(() => expect(mocks.refresh).toHaveBeenCalled());
    rerender(card({ ...before, picked: [{ id: "u", title: "Unmarked pick", state: "read" }] }));
    rerender(card(before));
    const button = screen.getByRole("button", { name: "Mark read: Unmarked pick" }) as HTMLButtonElement;
    expect(button.disabled).toBe(false);
    expect(button.getAttribute("aria-busy")).toBeNull();
  });

  it("Mark read is described by the row's note", () => {
    show(ready({ picked: [unmarked("u", "Unmarked pick")], assigned: [unmarked("a2", "Unmarked assigned")] }));
    for (const name of ["Mark read: Unmarked pick", "Mark read: Unmarked assigned"]) {
      const id = screen.getByRole("button", { name }).getAttribute("aria-describedby");
      expect(id && document.getElementById(id)?.textContent).toBe("Not marked read yet.");
    }
  });

  it("an excluded paper says so, offers Open only, and cannot be ticked", () => {
    show(ready({ picked: [{ id: "ex", title: "Excluded pick", state: "excluded" }], assigned: [{ id: "ex2", title: "Excluded assigned", state: "excluded" }] }));
    expect(screen.getAllByText("You excluded it from the review.")).toHaveLength(2);
    expect(screen.queryByText("Not marked read yet.")).toBeNull();
    expect(screen.queryByRole("button", { name: /^Mark read/ })).toBeNull();
    expect(screen.getByRole("link", { name: "Open Excluded pick" }).getAttribute("href")).toBe("/research/proj?panel=sources&source=ex&chat=s1");
    expect(screen.getByRole("link", { name: "Open Excluded assigned" }).getAttribute("href")).toBe("/research/proj?panel=sources&source=ex2&chat=s1");
    expect(box("Excluded pick").disabled).toBe(true);
    expect(box("Excluded pick").checked).toBe(false);
  });

  it("after Mark read the refreshed row counts as read: Structure becomes available and its price shows", async () => {
    mocks.triage.mockResolvedValue({ saved: true });
    const before = ready({ assigned: [], picked: [unmarked("u", "Unmarked pick")],
      assist: assist({ offered: offeredModes({ preference: "up_to_draft", hasAssignedSources: false }) }) });
    const { rerender } = show(before, { pickedSourceIds: ["u"] });
    expect(radio("Structure").disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Mark read: Unmarked pick" }));
    await waitFor(() => expect(mocks.refresh).toHaveBeenCalled());
    // The refreshed live view the server sends: the paper is read, the pack priced with it.
    const after = { ...before, picked: [{ id: "u", title: "Unmarked pick", state: "read" as const }], assist: assist() };
    rerender(<ChatSectionCard card={{ ...stored({ pickedSourceIds: ["u"] }), live: after }} {...ids} />);
    expect(screen.queryByText("Not marked read yet.")).toBeNull();
    expect(screen.queryByRole("button", { name: /^Mark read/ })).toBeNull();
    expect(radio("Structure").disabled).toBe(false);
    fireEvent.click(radio("Structure"));
    expect(screen.getByText("Up to 40 credits · Goes to the AI column of Background of the Study, never into your text")).toBeTruthy();
    expect(mocks.run).not.toHaveBeenCalled();
  });
});

describe("a paper Thales has not read yet", () => {
  const unread = (id: string, title: string) => ({ id, title, state: "unread" as const });
  const planned = { plan: { count: 1, cardCredits: 40, remainingCredits: 900, allowanceCredits: 1000, resetsAt: "2026-12-10T00:00:00.000Z" } };

  it("offers Read it with the cost on its row, picked or assigned", () => {
    show(ready({ picked: [unread("g", "Unread pick")], assigned: [unread("a", "Unread assigned")] }));
    expect(screen.getByRole("button", { name: "Read it · up to 40 credits: Unread pick" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Read it · up to 40 credits: Unread assigned" })).toBeTruthy();
    expect(screen.getAllByText("Read it · up to 40 credits")).toHaveLength(2);
  });

  it("Read it plans that paper only, runs the batch on it, shows it reading, then refreshes", async () => {
    mocks.plan.mockResolvedValue(planned);
    let finish!: (value: unknown) => void;
    mocks.next.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; })).mockResolvedValue({ status: "done" });
    show(ready({ assigned: [], picked: [unread("g", "Unread pick"), unread("h", "Other")] }));
    fireEvent.click(screen.getByRole("button", { name: "Read it · up to 40 credits: Unread pick" }));
    await waitFor(() => expect(mocks.next).toHaveBeenCalledTimes(1));
    expect(Object.fromEntries(form(mocks.plan.mock.calls[0]))).toEqual({ projectId: "proj", onlySourceIds: "g" });
    expect(mocks.next.mock.calls[0]).toEqual(["proj", [], ["g"], 40]);
    expect(screen.getByText("Reading…")).toBeTruthy();
    expect(screen.getAllByText("Waiting for 1 paper to finish reading.")).toHaveLength(2);
    await act(async () => { finish({ status: "saved", sourceId: "g", title: "Unread pick", partialRead: false, remaining: 0 }); });
    await waitFor(() => expect(mocks.refresh).toHaveBeenCalled());
    expect(mocks.run).not.toHaveBeenCalled();
  });

  it("a plan that refuses says why under the row and runs nothing", async () => {
    mocks.plan.mockResolvedValue({ message: "There is no full text to read for these papers yet. Add their PDFs in Sources to read them." });
    show(ready({ picked: [unread("g", "Unread pick")] }));
    fireEvent.click(screen.getByRole("button", { name: "Read it · up to 40 credits: Unread pick" }));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toBe("There is no full text to read for these papers yet. Add their PDFs in Sources to read them.");
    expect(alert.closest("li")?.textContent).toContain("Unread pick");
    expect(mocks.next).not.toHaveBeenCalled();
    expect(screen.queryByText("Reading…")).toBeNull();
  });

  it("a batch that stops says why under the row", async () => {
    mocks.plan.mockResolvedValue(planned);
    mocks.next.mockResolvedValue({ status: "stopped", message: "You are out of credits for today.", reason: "out-of-credits" });
    show(ready({ picked: [unread("g", "Unread pick")] }));
    fireEvent.click(screen.getByRole("button", { name: "Read it · up to 40 credits: Unread pick" }));
    expect((await screen.findByRole("alert")).textContent).toBe("You are out of credits for today.");
  });
});

describe("Read it, past the first click", () => {
  const unread = (id: string, title: string) => ({ id, title, state: "unread" as const });
  const planAt = (cardCredits: number) => ({ plan: { count: 1, cardCredits, remainingCredits: 900, allowanceCredits: 1000, resetsAt: "2026-12-10T00:00:00.000Z" } });

  it("a cost that rose since the button was drawn is shown first, and runs only on a second press", async () => {
    mocks.plan.mockResolvedValue(planAt(60));
    mocks.next.mockResolvedValue({ status: "done" });
    show(ready({ picked: [unread("g", "Unread pick")] }));
    fireEvent.click(screen.getByRole("button", { name: "Read it · up to 40 credits: Unread pick" }));
    expect((await screen.findByRole("alert")).textContent).toBe("Reading this paper now uses up to 60 credits. Press Read it again to go ahead.");
    expect(mocks.next).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Read it · up to 60 credits: Unread pick" }));
    await waitFor(() => expect(mocks.next).toHaveBeenCalledTimes(1));
  });

  it("a cost that rose between the check and the run is shown the same way, and sent on the next press", async () => {
    mocks.plan.mockResolvedValue(planAt(40));
    mocks.next.mockResolvedValueOnce({ status: "stopped", reason: "price-changed", message: "The price changed. Check it and try again.", quote: 60 })
      .mockResolvedValue({ status: "done" });
    show(ready({ picked: [unread("g", "Unread pick")] }));
    fireEvent.click(screen.getByRole("button", { name: "Read it · up to 40 credits: Unread pick" }));
    expect((await screen.findByRole("alert")).textContent).toBe("Reading this paper now uses up to 60 credits. Press Read it again to go ahead.");
    mocks.plan.mockResolvedValue(planAt(60));
    fireEvent.click(await screen.findByRole("button", { name: "Read it · up to 60 credits: Unread pick" }));
    await waitFor(() => expect(mocks.next).toHaveBeenCalledTimes(2));
    expect(mocks.next.mock.calls.map((call) => call[3])).toEqual([40, 60]);
  });

  it("refreshes when the batch ends with nothing read, so the row shows what changed", async () => {
    mocks.plan.mockResolvedValue(planAt(40));
    mocks.next.mockResolvedValue({ status: "done" });
    show(ready({ picked: [unread("g", "Unread pick")] }));
    fireEvent.click(screen.getByRole("button", { name: "Read it · up to 40 credits: Unread pick" }));
    await waitFor(() => expect(mocks.refresh).toHaveBeenCalled());
  });

  it("a Read it refusal does not hide a later Mark read refusal on another row", async () => {
    mocks.plan.mockResolvedValue({ message: "No provider." });
    mocks.triage.mockResolvedValue({ message: "That source could not be found." });
    show(ready({ picked: [unread("g", "Unread pick"), { id: "u", title: "Unmarked pick", state: "unmarked" as const, triage: { relevance: null, exclusionReason: "" } }] }));
    fireEvent.click(screen.getByRole("button", { name: "Read it · up to 40 credits: Unread pick" }));
    await screen.findByText("No provider.");
    fireEvent.click(screen.getByRole("button", { name: "Mark read: Unmarked pick" }));
    expect((await screen.findByText("That source could not be found.")).closest("li")?.textContent).toContain("Unmarked pick");
  });
});

describe("a paper with no full text yet", () => {
  const bare = (id: string, title: string) => ({ id, title, state: "no-text" as const });
  const pdf = () => new File(["%PDF-1.4"], "paper.pdf", { type: "application/pdf" });

  it("offers Add PDF on its row, picked or assigned, with a picker", () => {
    show(ready({ picked: [bare("n", "Bare pick")], assigned: [bare("b", "Bare assigned")] }));
    expect(screen.getByRole("button", { name: "Add PDF: Bare pick" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Add PDF: Bare assigned" })).toBeTruthy();
    expect(screen.getByLabelText("Choose a PDF for Bare pick")).toBeTruthy();
  });

  it("uploads a picked file through the existing upload path for that source, then refreshes", async () => {
    mocks.attach.mockResolvedValue({ saved: true, textExtracted: true });
    show(ready({ picked: [bare("n", "Bare pick")] }));
    fireEvent.change(screen.getByLabelText("Choose a PDF for Bare pick"), { target: { files: [pdf()] } });
    await waitFor(() => expect(mocks.refresh).toHaveBeenCalled());
    const sent = form(mocks.attach.mock.calls[0]);
    expect([sent.get("projectId"), sent.get("sourceId"), sent.get("uploadId"), sent.has("file")]).toEqual(["proj", "n", "up-1", false]);
  });

  it("takes a PDF dropped on the row", async () => {
    mocks.attach.mockResolvedValue({ saved: true, textExtracted: true });
    show(ready({ assigned: [bare("b", "Bare assigned")] }));
    const row = screen.getByText("Bare assigned").closest("li")!;
    fireEvent.dragOver(row, { dataTransfer: { types: ["Files"], files: [pdf()] } });
    fireEvent.drop(row, { dataTransfer: { types: ["Files"], files: [pdf()] } });
    await waitFor(() => expect(mocks.attach).toHaveBeenCalledTimes(1));
    expect(form(mocks.attach.mock.calls[0]).get("sourceId")).toBe("b");
  });

  it("a PDF saved without readable text says so under the row, then refreshes", async () => {
    mocks.attach.mockResolvedValue({ saved: true, textExtracted: false });
    show(ready({ picked: [bare("n", "Bare pick")] }));
    fireEvent.change(screen.getByLabelText("Choose a PDF for Bare pick"), { target: { files: [pdf()] } });
    const note = await screen.findByText("The PDF was saved, but its text could not be read. Try another copy.");
    expect(note.closest("li")?.textContent).toContain("Bare pick");
    expect(mocks.refresh).toHaveBeenCalled();
  });

  it("a refused upload says why under the row and does not refresh", async () => {
    mocks.attach.mockResolvedValue({ message: "This PDF could not be linked. It may already belong to another source." });
    show(ready({ picked: [bare("n", "Bare pick")] }));
    fireEvent.change(screen.getByLabelText("Choose a PDF for Bare pick"), { target: { files: [pdf()] } });
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toBe("This PDF could not be linked. It may already belong to another source.");
    expect(alert.closest("li")?.textContent).toContain("Bare pick");
    expect(mocks.refresh).not.toHaveBeenCalled();
  });
});

describe("running", () => {
  it("posts only the picks still ticked, and says the price updates once one is unticked", async () => {
    mocks.run.mockResolvedValue({ message: "nope" });
    show(ready({ picked: [
      { id: "r1", title: "First", state: "read" }, { id: "r2", title: "Second", state: "read" },
      { id: "n", title: "No text", state: "no-text" },
    ] }));
    expect(screen.queryByText("Price updates when you run")).toBeNull();
    fireEvent.click(box("Second"));
    expect(screen.getByText("Price updates when you run")).toBeTruthy();
    fireEvent.click(runButton("Get coaching"));
    await waitFor(() => expect(mocks.run).toHaveBeenCalledTimes(1));
    const data = form(mocks.run.mock.calls[0]);
    expect(data.getAll("sourceId")).toEqual(["r1"]);
    expect(Object.fromEntries(data)).toMatchObject({ projectId: "proj", sessionId: "s1", messageId: "m1", mode: "COACH", quotedCredits: "12" });
    expect(data.get("confirmDraft")).toBeNull();
    expect((await screen.findByRole("alert")).textContent).toBe("nope");
  });

  it("shows the cost line for the selected mode", () => {
    show(ready());
    expect(screen.getByText("Up to 12 credits · Coach asks questions and writes nothing into your part")).toBeTruthy();
    fireEvent.click(radio("Structure"));
    expect(screen.getByText("Up to 40 credits · Goes to the AI column of Background of the Study, never into your text")).toBeTruthy();
    expect(runButton("Write structure")).toBeTruthy();
  });

  it("preselects the part's mode, falling back to Coach when it is unavailable", () => {
    show(ready({}, { assistMode: "STRUCTURE" }));
    expect(radio("Structure").checked).toBe(true);
    cleanup();
    show(ready({ assigned: [] }, { assistMode: "STRUCTURE" }));
    expect(radio("Coach").checked).toBe(true);
  });

  it("waits Structure and Draft only while a reading batch runs for that paper", () => {
    const unread = ready({ assigned: [], picked: [{ id: "g", title: "Unread paper", state: "unread" }] });
    const { rerender } = show(unread);
    expect(screen.queryByText(/Waiting for/)).toBeNull();
    expect(screen.queryByText("Reading…")).toBeNull();
    expect(radio("Structure").disabled).toBe(true);
    // A batch starts for it (from the results card, say): now it is reading.
    act(() => startReading(["g"]));
    expect(screen.getByText("Reading…")).toBeTruthy();
    expect(screen.getAllByText("Waiting for 1 paper to finish reading.")).toHaveLength(2);
    expect(radio("Coach").disabled).toBe(false);
    act(() => stopReading(["g"]));
    expect(screen.queryByText(/Waiting for/)).toBeNull();
    rerender(<ChatSectionCard card={{ ...stored(), live: { ...unread, picked: [{ id: "g", title: "Unread paper", state: "read" }] } }} {...ids} />);
    expect(radio("Structure").disabled).toBe(false);
  });

  it("says papers in the plural while several are reading", () => {
    show(ready({ picked: [{ id: "g1", title: "One", state: "unread" }, { id: "g2", title: "Two", state: "unread" }] }));
    act(() => startReading(["g1", "g2"]));
    expect(screen.getAllByText("Waiting for 2 papers to finish reading.")).toHaveLength(2);
    act(() => stopReading(["g1", "g2"]));
  });

  it("names what is missing instead of waiting: read, mark read, add a PDF", () => {
    show(ready({ assigned: [{ id: "a", title: "Assigned unread", state: "unread" }], picked: [
      { id: "u", title: "Unmarked", state: "unmarked", triage: { relevance: null, exclusionReason: "" } },
      { id: "n", title: "No text", state: "no-text" },
    ], assist: assist({ offered: offeredModes({ preference: "up_to_draft", hasAssignedSources: false }) }) }));
    expect(screen.getAllByText("Needs a read paper first: read 1 paper with Thales, or mark 1 paper read, or add the PDF for 1 paper.")).toHaveLength(2);
    expect(screen.queryByText(/Waiting for/)).toBeNull();
  });

  it("unticking the reading paper enables Structure when another read source remains (Review Focus 4)", () => {
    show(ready({ assigned: [], picked: [{ id: "r", title: "Read one", state: "read" }, { id: "g", title: "Reading one", state: "unread" }] }));
    act(() => startReading(["g"]));
    expect(radio("Structure").disabled).toBe(true);
    fireEvent.click(box("Reading one"));
    expect(radio("Structure").disabled).toBe(false);
    expect(screen.queryByText(/Waiting for/)).toBeNull();
    act(() => stopReading(["g"]));
  });

  it("unticking the only unread paper with no read source leaves the plain no-sources reason", () => {
    show(ready({ assigned: [], picked: [{ id: "g", title: "Unread one", state: "unread" }],
      assist: assist({ offered: offeredModes({ preference: "up_to_draft", hasAssignedSources: false }) }) }));
    fireEvent.click(box("Unread one"));
    expect(radio("Structure").disabled).toBe(true);
    expect(screen.getByText(/Structure writes from this section's own sources/)).toBeTruthy();
  });

  it("without a research question disables all three and links to the Question tab", () => {
    show(ready({ assist: assist({ hasResearchQuestion: false }) }));
    expect(screen.getByText("Save a research question first.")).toBeTruthy();
    for (const mode of ["Coach", "Structure", "Draft"]) expect(radio(mode).disabled).toBe(true);
    expect(runButton().disabled).toBe(true);
    expect(screen.getByRole("link", { name: "Open Question" }).getAttribute("href")).toBe("/research/proj?panel=question&chat=s1");
  });

  it("Draft asks to be turned on in the card before the run button works", async () => {
    mocks.run.mockResolvedValue({});
    show(ready());
    fireEvent.click(radio("Draft"));
    const confirm = screen.getByRole("group", { name: 'Turn on Draft for "Background of the Study"?' });
    expect(within(confirm).getByText(DRAFT_CONFIRM_BODY)).toBeTruthy();
    expect(runButton("Write draft").disabled).toBe(true);
    fireEvent.click(within(confirm).getByRole("button", { name: "Turn on Draft" }));
    expect(screen.queryByRole("group", { name: /Turn on Draft/ })).toBeNull();
    expect(runButton("Write draft").disabled).toBe(false);
    fireEvent.click(runButton("Write draft"));
    await waitFor(() => expect(mocks.run).toHaveBeenCalled());
    expect(Object.fromEntries(form(mocks.run.mock.calls[0]))).toMatchObject({ mode: "DRAFT", confirmDraft: "1", quotedCredits: "75" });
  });

  it("is busy and disabled while running, so it cannot be sent twice", async () => {
    let finish!: (value: object) => void;
    mocks.run.mockReturnValue(new Promise((resolve) => { finish = resolve; }));
    show(ready());
    fireEvent.click(runButton("Get coaching"));
    const busy = await screen.findByRole("button", { name: "Working…" });
    expect(busy.getAttribute("aria-busy")).toBe("true");
    expect((busy as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(busy);
    expect(mocks.run).toHaveBeenCalledTimes(1);
    await act(async () => { finish({ message: "x" }); });
  });

  it("after Structure, says where it went and opens the Draft panel keeping the chat", async () => {
    const href = panelHrefKeepingChat("proj", "s1", "draft", { section: "p1", mode: "STRUCTURE" }, "research-draft-section");
    expect(href).toBe("/research/proj?panel=draft&section=p1&mode=STRUCTURE&chat=s1#research-draft-section");
    mocks.run.mockResolvedValue({ saved: true, done: { href } });
    show(ready());
    fireEvent.click(radio("Structure"));
    fireEvent.click(runButton("Write structure"));
    await waitFor(() => expect(mocks.push).toHaveBeenCalledWith(href, { scroll: false }));
    expect(screen.getByRole("status").textContent).toContain("Done. Structure is in the AI column of Background of the Study.");
    expect(screen.queryByRole("button", { name: "Write structure" })).toBeNull();
  });

  it("after Coach, shows the points then Open <Part>, and opens the Draft panel keeping the chat", async () => {
    const href = panelHrefKeepingChat("proj", "s1", "draft", { section: "p1", mode: "COACH" }, "research-draft-section");
    mocks.run.mockResolvedValue({ coach: { points: [{ decision: "What is new here?", considerations: [], justifyAgainst: "" }] }, done: { href } });
    show(ready());
    fireEvent.click(runButton("Get coaching"));
    expect(await screen.findByText("What is new here?")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Open Background of the Study" }).getAttribute("href")).toBe(href);
    expect(href).toBe("/research/proj?panel=draft&section=p1&mode=COACH&chat=s1#research-draft-section");
    await waitFor(() => expect(mocks.push).toHaveBeenCalledWith(href, { scroll: false }));
  });

  it("shows a higher price from the server and asks for another press", async () => {
    mocks.run.mockResolvedValueOnce({ message: "The estimate went up.", updatedQuote: { sectionId: "p1", mode: "COACH", credits: 90 } });
    mocks.run.mockResolvedValueOnce({ message: "x" });
    show(ready());
    fireEvent.click(runButton("Get coaching"));
    expect(await screen.findByText("Up to 90 credits · Coach asks questions and writes nothing into your part")).toBeTruthy();
    expect(screen.getByText("The credit estimate changed. Review the updated amount before trying again.")).toBeTruthy();
    expect(mocks.run).toHaveBeenCalledTimes(1);
    fireEvent.click(runButton("Get coaching"));
    await waitFor(() => expect(mocks.run).toHaveBeenCalledTimes(2));
    expect(form(mocks.run.mock.calls[1]).get("quotedCredits")).toBe("90");
  });

  it("Cancel collapses the card without posting", () => {
    show(ready());
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.getByText("Cancelled.")).toBeTruthy();
    expect(screen.queryByRole("radio")).toBeNull();
    expect(mocks.run).not.toHaveBeenCalled();
  });

  it("posts the chosen format, and with Per beneficiary its groups; none picked holds Structure back", async () => {
    mocks.run.mockResolvedValue({ message: "x" });
    const formats = [
      { key: "per-beneficiary", label: "Per beneficiary", needsBeneficiaries: true },
      { key: "paragraphs", label: "Paragraphs", needsBeneficiaries: false },
    ];
    show(ready({}, { slot: "significance", title: "Significance", formats, format: "per-beneficiary", beneficiaries: [] }), { format: "paragraphs" });
    // The request's named format wins over the part's.
    expect(radio("Paragraphs").checked).toBe(true);
    fireEvent.click(radio("Per beneficiary"));
    fireEvent.click(radio("Structure"));
    expect(screen.getAllByText(BENEFICIARY_REQUIRED).length).toBeGreaterThan(0);
    expect(runButton("Write structure").disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Students" }));
    expect(runButton("Write structure").disabled).toBe(false);
    fireEvent.click(runButton("Write structure"));
    await waitFor(() => expect(mocks.run).toHaveBeenCalled());
    const data = form(mocks.run.mock.calls[0]);
    expect(data.get("format")).toBe("per-beneficiary");
    expect(data.get("setBeneficiaries")).toBe("1");
    expect(data.getAll("beneficiary")).toEqual(["Students"]);
  });

  it("switching to Per beneficiary shows the part's saved groups, and Coach posts them unchanged", async () => {
    mocks.run.mockResolvedValue({ message: "x" });
    const formats = [
      { key: "per-beneficiary", label: "Per beneficiary", needsBeneficiaries: true },
      { key: "paragraphs", label: "Paragraphs", needsBeneficiaries: false },
    ];
    show(ready({}, { slot: "significance", title: "Significance", formats, format: "per-beneficiary", beneficiaries: ["Teachers", "Parents"] }), { format: "paragraphs" });
    expect(radio("Paragraphs").checked).toBe(true);
    fireEvent.click(radio("Per beneficiary"));
    expect(screen.getByRole("button", { name: "Teachers" }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByRole("button", { name: "Parents" }).getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(runButton("Get coaching"));
    await waitFor(() => expect(mocks.run).toHaveBeenCalled());
    const data = form(mocks.run.mock.calls[0]);
    expect(data.get("format")).toBe("per-beneficiary");
    expect(data.getAll("beneficiary")).toEqual(["Teachers", "Parents"]);
  });

  it("posts no groups for a format that needs none, and ignores a request format the part does not offer", async () => {
    mocks.run.mockResolvedValue({ message: "x" });
    const formats = [
      { key: "per-beneficiary", label: "Per beneficiary", needsBeneficiaries: true },
      { key: "paragraphs", label: "Paragraphs", needsBeneficiaries: false },
    ];
    show(ready({}, { slot: "significance", title: "Significance", formats, format: "paragraphs", beneficiaries: ["Teachers"] }), { format: "funnel" });
    expect(radio("Paragraphs").checked).toBe(true);
    fireEvent.click(runButton("Get coaching"));
    await waitFor(() => expect(mocks.run).toHaveBeenCalled());
    const data = form(mocks.run.mock.calls[0]);
    expect(data.get("format")).toBe("paragraphs");
    expect(data.get("setBeneficiaries")).toBeNull();
    expect(data.getAll("beneficiary")).toEqual([]);
  });

  it("Change part lists every part and points the card at the one picked", async () => {
    mocks.setTarget.mockResolvedValue({ saved: true });
    show(ready(), {}, { parts: [
      { id: "p1", title: "Background of the Study", chapterTitle: "Introduction" }, { id: "p2", title: "Sample", chapterTitle: "Methods" },
    ] });
    const toggle = screen.getByRole("button", { name: "Change part" });
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(toggle);
    // The same label as the Which part? list.
    fireEvent.click(screen.getByRole("button", { name: "Sample · Methods" }));
    await waitFor(() => expect(mocks.refresh).toHaveBeenCalled());
    expect(form(mocks.setTarget.mock.calls[0]).get("sectionId")).toBe("p2");
  });
});

describe("in the project chat", () => {
  const sections: WriteHandoffSection[] = [{
    id: "p1", title: "Background of the Study",
    assist: { offered: offeredModes({ preference: "up_to_draft", hasAssignedSources: true }), preference: "up_to_draft", holds: { COACH: 12 }, hasResearchQuestion: true },
  }];

  it("Change part names each part as <Part> · <Chapter> from the page's parts", () => {
    const parts: WriteHandoffSection[] = [
      { ...sections[0], partTitle: "Background of the Study", chapterTitle: "Introduction" },
      { ...sections[0], id: "p2", title: "Methods — Sample", partTitle: "Sample", chapterTitle: "Methods" },
    ];
    const turns: ResearchChatTurn[] = [
      { role: "user", text: "Write my Background of the Study" },
      { role: "assistant", text: "", messageId: "m1", card: { ...stored(), live: ready() } },
    ];
    render(<ResearchChat projectId="proj" projectTitle="P" sourceCount={1} sessionId="s1" initialTurns={turns} writeSections={parts} />);
    fireEvent.click(screen.getByRole("button", { name: "Change part" }));
    expect(screen.getByRole("button", { name: "Sample · Methods" })).toBeTruthy();
  });

  it("a turn with no card still gets the write handoff card", () => {
    const turns: ResearchChatTurn[] = [
      { role: "user", text: "Write my Background of the Study" },
      { role: "assistant", text: "Here is how to start." },
    ];
    render(<ResearchChat projectId="proj" projectTitle="P" sourceCount={1} sessionId="s1" initialTurns={turns} writeSections={sections} />);
    expect(screen.getByRole("group", { name: "Background of the Study" })).toBeTruthy();
  });

  it("a no-sources card after a whole-paper request keeps the write handoff card", () => {
    const turns: ResearchChatTurn[] = [
      { role: "user", text: "write my whole paper" },
      { role: "assistant", text: "", messageId: "m1", card: { kind: "no-sources", suggestQuery: "sleep" } },
    ];
    render(<ResearchChat projectId="proj" projectTitle="P" sourceCount={0} sessionId="s1" initialTurns={turns} writeSections={sections} />);
    expect(screen.getByRole("group", { name: "Thales drafts one section at a time" })).toBeTruthy();
  });

  it("a section card renders the section card and no handoff card", () => {
    const turns: ResearchChatTurn[] = [
      { role: "user", text: "Write my Background of the Study" },
      { role: "assistant", text: "", messageId: "m1", card: { ...stored(), live: ready() } },
    ];
    render(<ResearchChat projectId="proj" projectTitle="P" sourceCount={1} sessionId="s1" initialTurns={turns} writeSections={sections} />);
    expect(screen.getByRole("heading", { name: "Background of the Study" })).toBeTruthy();
    expect(runButton("Get coaching")).toBeTruthy();
    expect(screen.queryByRole("group", { name: "Background of the Study" })).toBeNull();
  });

  it("re-renders a card from the refreshed live state", () => {
    const turn = (state: "unread" | "read"): ResearchChatTurn[] => [
      { role: "user", text: "Write my Background of the Study" },
      { role: "assistant", text: "", messageId: "m1", card: { ...stored({ pickedSourceIds: ["g"] }), live: ready({ assigned: [], picked: [{ id: "g", title: "Paper G", state }] }) } },
    ];
    const { rerender } = render(<ResearchChat projectId="proj" projectTitle="P" sourceCount={1} sessionId="s1" initialTurns={turn("unread")} writeSections={sections} />);
    expect(screen.getByText("Not read by Thales yet.")).toBeTruthy();
    rerender(<ResearchChat projectId="proj" projectTitle="P" sourceCount={1} sessionId="s1" initialTurns={turn("read")} writeSections={sections} />);
    expect(screen.queryByText("Not read by Thales yet.")).toBeNull();
    expect(radio("Structure").disabled).toBe(false);
  });
});
