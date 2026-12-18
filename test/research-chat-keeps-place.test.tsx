// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import type { AnchorHTMLAttributes } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Opening a side-panel tab from a chat card keeps the chat where it was: the
// link must not scroll the page, and the card must stay in view when the panel
// narrows the chat or an earlier card grows.

const mocks = vi.hoisted(() => ({ push: vi.fn() }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: mocks.push, refresh: vi.fn(), replace: vi.fn() }),
  usePathname: () => window.location.pathname,
  useSearchParams: () => new URLSearchParams(window.location.search),
}));
vi.mock("next/link", () => ({
  default: ({ scroll, href, className, children, "aria-label": label }: AnchorHTMLAttributes<HTMLAnchorElement> & { scroll?: boolean }) =>
    <a href={href} className={className} aria-label={label} data-scroll={String(scroll ?? true)} onClick={(event) => event.preventDefault()}>{children}</a>,
}));
vi.mock("@/src/features/research/actions/chat-section-card", () => ({
  setSectionCardTargetAction: vi.fn(), runSectionCardAction: vi.fn(), addSectionCardPartAction: vi.fn(),
}));
vi.mock("@/src/features/research/actions/outline", () => ({
  addPartAction: vi.fn(), addSectionAction: vi.fn(), createOutlineAction: vi.fn(),
}));
vi.mock("@/src/features/research/actions/source-cards", () => ({ planMissingCardsAction: vi.fn(), generateNextMissingCardAction: vi.fn() }));
vi.mock("@/src/features/research/actions/scholar", () => ({ attachScholarPdfAction: vi.fn() }));
vi.mock("@/src/features/research/actions/sources", () => ({ setSourceTriageAction: vi.fn() }));

import { offeredModes } from "@/src/features/research/domain/assist-mode";
import type { ChatTurnSectionCard, SectionCardLive } from "@/src/features/research/domain/chat-section-card";
import type { ResearchChatTurn } from "@/src/features/research/domain/chats";
import { ResearchChat } from "@/src/features/research/ui/research-chat";
import type { WriteHandoffSection } from "@/src/features/research/ui/write-handoff-card";

type Ready = Extract<SectionCardLive, { state: "ready" }>;
const assist = {
  offered: offeredModes({ preference: "up_to_draft", hasAssignedSources: true }),
  preference: "up_to_draft" as const, holds: { COACH: 12, STRUCTURE: 40, DRAFT: 75 }, hasResearchQuestion: true,
};
const ready = (over: Partial<Ready> = {}): Ready => ({
  state: "ready",
  part: { id: "p1", title: "Background", chapterTitle: "Introduction", slot: "custom-x", formats: [], format: null, beneficiaries: [], assistMode: "COACH" },
  picked: [], assigned: [], assist, readCredits: 40, ...over,
});
const turns = (live: SectionCardLive, over: Partial<ChatTurnSectionCard> = {}): ResearchChatTurn[] => [
  { role: "user", text: "write the background" },
  { role: "assistant", text: "", messageId: "m1", card: {
    kind: "section", sectionId: "p1", candidateIds: [], missingPart: null, pickedSourceIds: [], format: null, outcome: null, live, ...over,
  } as ChatTurnSectionCard },
];
const chat = (initialTurns: ResearchChatTurn[], writeSections: WriteHandoffSection[] = []) =>
  <ResearchChat projectId="proj" projectTitle="Papers" sessionId="s1" sourceCount={2} initialTurns={initialTurns} writeSections={writeSections} />;

beforeEach(() => { vi.resetAllMocks(); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("links from a chat card into the panel do not scroll the page", () => {
  const scrollOf = (name: string | RegExp) => screen.getByRole("link", { name }).getAttribute("data-scroll");

  it("Open Question, on a card with no outline and on a ready card", () => {
    const missingPart = { slot: "background", title: "Background", chapterSlot: "introduction" };
    const view = render(chat(turns({ state: "no-outline", hasResearchQuestion: false }, { sectionId: null, missingPart })));
    expect(scrollOf("Open Question")).toBe("false");
    view.unmount();
    render(chat(turns(ready({ assist: { ...assist, hasResearchQuestion: false } }))));
    expect(scrollOf("Open Question")).toBe("false");
  });

  it("a source row's Open", () => {
    render(chat(turns(ready({ picked: [{ id: "x", title: "Excluded paper", state: "excluded" }] }))));
    expect(scrollOf("Open Excluded paper")).toBe("false");
  });

  it("Open <Part> after a run", () => {
    render(chat(turns(ready({ assist: null }), { outcome: { status: "written", mode: "DRAFT", sectionId: "p1", at: "2026-12-07T00:00:00Z" } })));
    expect(scrollOf("Open Background")).toBe("false");
  });

  it("Open Sources on a no-sources card", () => {
    render(chat([{ role: "user", text: "q" }, { role: "assistant", text: "", messageId: "m1", card: { kind: "no-sources", suggestQuery: "Sleep", sourceCount: 3 } }]));
    expect(scrollOf("Open Sources")).toBe("false");
  });

  it("the Choose-a-section card keeps the open chat as well as its scroll", () => {
    const sections: WriteHandoffSection[] = [{ id: "a", title: "Background", assist }];
    render(chat([{ role: "user", text: "draft my whole paper" }, { role: "assistant", text: "One at a time." }], sections));
    fireEvent.click(screen.getByRole("button", { name: "Background" }));
    expect(mocks.push).toHaveBeenCalledExactlyOnceWith(
      "/research/proj?panel=draft&section=a&mode=COACH&chat=s1#research-draft-section", { scroll: false });
    cleanup();
    mocks.push.mockClear();
    render(chat([{ role: "user", text: "draft my whole paper" }, { role: "assistant", text: "One at a time." }]));
    fireEvent.click(screen.getByRole("button", { name: "Open outline" }));
    expect(mocks.push).toHaveBeenCalledExactlyOnceWith("/research/proj?panel=outline&chat=s1", { scroll: false });
  });
});

describe("the clicked card stays in view when the chat's layout changes", () => {
  let resize: () => void;
  let width: number;
  const tops = new Map<Element, number>();
  const scrollBy = vi.fn();

  beforeEach(() => {
    width = 600;
    tops.clear();
    scrollBy.mockReset();
    const observers: { node: Element; run: () => void }[] = [];
    resize = () => observers.filter(({ node }) => node.matches("ul")).forEach(({ run }) => run());
    vi.stubGlobal("ResizeObserver", class {
      constructor(private callback: () => void) {}
      observe(node: Element) { observers.push({ node, run: this.callback }); }
      disconnect() {}
    });
    vi.stubGlobal("scrollBy", scrollBy);
    vi.stubGlobal("innerHeight", 900);
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
      return new DOMRect(0, tops.get(this) ?? 0, width, 200);
    });
  });

  function open() {
    render(chat(turns(ready({ picked: [{ id: "x", title: "Excluded paper", state: "excluded" }] }))));
    const link = screen.getByRole("link", { name: "Open Excluded paper" });
    const item = link.closest("ul[aria-label=Conversation] > li")!;
    tops.set(item, 300);
    tops.set(link, 500);
    resize();
    return { link, item };
  }

  it("scrolls by what the clicked control moved when the panel narrows the chat", () => {
    const { link, item } = open();
    fireEvent.click(link);
    width = 380;
    tops.set(item, 640);
    tops.set(link, 907);
    resize();
    expect(scrollBy).toHaveBeenCalledExactlyOnceWith({ top: 407, behavior: "instant" });
  });

  it("holds the card, not the control, when only heights change", () => {
    const { link, item } = open();
    fireEvent.click(link);
    // An earlier card grew by 226; this card's own new rows pushed the control further.
    tops.set(item, 526);
    tops.set(link, 900);
    resize();
    expect(scrollBy).toHaveBeenCalledExactlyOnceWith({ top: 226, behavior: "instant" });
  });

  it("falls back to the card when the clicked control is gone", () => {
    const { link, item } = open();
    fireEvent.click(link);
    link.remove();
    width = 380;
    tops.set(item, 640);
    resize();
    expect(scrollBy).toHaveBeenCalledExactlyOnceWith({ top: 340, behavior: "instant" });
  });

  it("follows the student's own scrolling, and lets go once the card is off screen", () => {
    const { link, item } = open();
    fireEvent.click(link);
    tops.set(item, 100);
    tops.set(link, 300);
    fireEvent.scroll(window);
    resize();
    expect(scrollBy).not.toHaveBeenCalled();
    tops.set(item, -700);
    tops.set(link, -650);
    fireEvent.scroll(window);
    tops.set(item, -100);
    resize();
    expect(scrollBy).not.toHaveBeenCalled();
  });

  it("does nothing before a click in the conversation", () => {
    const { item } = open();
    tops.set(item, 700);
    resize();
    expect(scrollBy).not.toHaveBeenCalled();
    expect(within(item as HTMLElement).getByText("Background")).toBeTruthy();
  });
});
