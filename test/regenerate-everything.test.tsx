// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { StrictMode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";

// "Regenerate everything" as separate jobs, from the open page. The page's own
// header, dialog, forms and editor run here; the server actions are faked, and
// each stays running until the test answers it.

const mocks = vi.hoisted(() => ({
  check: vi.fn(),
  part: vi.fn(),
  refresh: vi.fn(),
  saveNotes: vi.fn(),
  saveSummary: vi.fn(),
  summary: vi.fn(),
  flashcards: vi.fn(),
  quiz: vi.fn(),
  remove: vi.fn(),
  fetch: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  usePathname: () => "/documents/doc",
  useRouter: () => ({ refresh: mocks.refresh, push: vi.fn(), replace: vi.fn() }),
}));
vi.mock("@/src/features/documents/actions/regenerate", () => ({
  checkRegenerateAction: mocks.check, regeneratePartAction: mocks.part,
}));
vi.mock("@/src/features/documents/actions/documents", () => ({
  updateDocumentAction: mocks.saveNotes, deleteDocumentAction: mocks.remove,
}));
vi.mock("@/src/features/documents/actions/summaries", () => ({
  generateSummaryAction: mocks.summary, updateSummaryAction: mocks.saveSummary,
}));
vi.mock("@/src/features/flashcards/actions/flashcards", () => ({ generateFlashcardsAction: mocks.flashcards }));
vi.mock("@/src/features/quizzes/actions/generate", () => ({ generateQuizAction: mocks.quiz }));

import type { RegeneratePartResult, RegeneratePrices } from "@/src/features/documents/domain/regenerate";
import { regenerateReport, type RegenerateOutcome } from "@/src/features/documents/domain/regenerate";
import { DocumentDetailHeader } from "@/src/features/documents/ui/detail/document-detail-header";
import { DocumentTabs, DocumentWorkspace } from "@/src/features/documents/ui/detail/document-workspace";
import { GenerateFlashcardsForm } from "@/src/features/documents/ui/generate-flashcards-form";
import { GenerateQuizForm } from "@/src/features/documents/ui/generate-quiz-form";
import { GenerateSummaryForm } from "@/src/features/documents/ui/generate-summary-form";
import { SummaryEditor } from "@/src/features/documents/ui/summary-editor";
import { UpdateDocumentForm } from "@/src/features/documents/ui/update-document-form";

const CHANGED = "The price changed. Check it and try again.";
const CHECKING = "Checking the price...";
const BUSY = "Something else is still being saved or made. Nothing was started. Try again when it's done.";
const ALL: RegeneratePrices = { summary: 500, flashcards: 300, quiz: 490 };
const setPrices = { 10: 85, 20: 145, 30: 205 };
const DONE: RegeneratePartResult = { status: "done" };

function page({ prices = ALL, summary = "The old summary.", notes = "My notes." }: { prices?: RegeneratePrices; summary?: string; notes?: string } = {}) {
  const tabs = [
    { value: "summary" as const, label: "Summary" }, { value: "original" as const, label: "Original" },
    { value: "flashcards" as const, label: "Flashcards" }, { value: "quiz" as const, label: "Quiz" },
  ];

  return (
    <DocumentWorkspace
      initialView="summary"
      tabs={tabs}
      header={
        <DocumentDetailHeader
          documentId="doc" title="Biology" meta={[]} collection={null}
          primary={{ kind: "tab", tab: "original", label: "Open notes" } as never} secondary={null}
          studyPartnerHref="/study-partner" fileUrl={null} exportHref="/export"
          regenerateTargets={["the summary", "8 flashcards", "12 quiz questions"].slice(0, Object.keys(prices).length)}
          regeneratePrices={prices}
          summaryEdited={false} summaryCount={1} flashcardCount={8} quizQuestionCount={12}
          tabs={<DocumentTabs items={tabs} />}
        />
      }
      aside={null}
      panels={{
        summary: (
          <>
            <GenerateSummaryForm documentId="doc" hasSummary price={500} />
            <SummaryEditor documentId="doc" content={summary} editedAt={null}><p>{summary}</p></SummaryEditor>
          </>
        ),
        original: (
          <UpdateDocumentForm
            document={{ id: "doc", title: "Biology", content: notes, storagePath: null, originalFileName: null, collectionId: null }}
            collections={[]}
          />
        ),
        flashcards: <GenerateFlashcardsForm documentId="doc" prices={setPrices} existing={{ cards: 8 }} />,
        quiz: <GenerateQuizForm documentId="doc" prices={setPrices} existing={null} />,
      }}
    />
  );
}

type Answer<T> = { give: (value: T) => Promise<void>; lose: () => Promise<void> };

/** Ends what a test left running: the page counts it until it answers, as Next does. */
const unanswered: Array<() => void> = [];

/** Leaves an action running, and gives back what ends each of its calls, in order. */
function held<T>(action: ReturnType<typeof vi.fn>): Answer<T>[] {
  const calls: Answer<T>[] = [];
  action.mockImplementation(() => new Promise<T>((resolve, reject) => {
    unanswered.push(() => resolve({} as T));
    calls.push({
      give: (value) => act(async () => resolve(value)),
      lose: () => act(async () => reject(new TypeError("Failed to fetch"))),
    });
  }));
  return calls;
}

const button = (name: string | RegExp) => screen.getByRole<HTMLButtonElement>("button", { name });
const press = (name: string | RegExp) => act(async () => { fireEvent.click(button(name)); });
const tab = (name: string) => fireEvent.click(screen.getByRole("tab", { name }));
const dialog = () => screen.queryByRole("dialog");
const partsAsked = () => mocks.part.mock.calls.map(([input]) => input.part);
/** Everything a screen reader was told, in order: each new text in a live region. */
let told: string[];
let watcher: MutationObserver;

function open() {
  fireEvent.click(button("More document actions"));
  fireEvent.click(screen.getByRole("menuitem", { name: "Regenerate everything" }));
}
async function start() {
  open();
  await press(/^Regenerate everything · up to/);
}

beforeEach(() => {
  for (const mock of Object.values(mocks)) mock.mockReset().mockResolvedValue({});
  mocks.check.mockResolvedValue({ status: "ready" });
  mocks.part.mockResolvedValue(DONE);
  mocks.fetch.mockResolvedValue(new Response("{}"));
  vi.stubGlobal("fetch", mocks.fetch);
  told = [];
  // Only a change inside a region that was already there is read out.
  watcher = new MutationObserver((changes) => {
    for (const { target } of changes) {
      const region = (target instanceof Element ? target : target.parentElement)?.closest('[role="status"]');
      if (region?.isConnected && region.textContent) told.push(region.textContent);
    }
  });
  watcher.observe(document.body, { childList: true, characterData: true, subtree: true });
});
afterEach(async () => {
  watcher.disconnect();
  cleanup();
  for (const answer of unanswered.splice(0)) answer();
  await new Promise((resolve) => { setTimeout(resolve); });
  vi.unstubAllGlobals();
});

describe("the price first", () => {
  it("is one price, the sum of the parts, and every part is asked for at its own", async () => {
    render(page());
    await start();

    expect(mocks.check).toHaveBeenCalledExactlyOnceWith({ documentId: "doc", prices: ALL });
    expect(mocks.part.mock.calls.map(([input]) => input)).toEqual([
      { documentId: "doc", part: "summary", quotedCredits: 500 },
      { documentId: "doc", part: "flashcards", quotedCredits: 300 },
      { documentId: "doc", part: "quiz", quotedCredits: 490 },
    ]);
  });

  it("runs nothing when a part costs more, shows the new total, and uses it next time", async () => {
    mocks.check.mockResolvedValueOnce({ status: "price", prices: { ...ALL, quiz: 600 } });
    render(page());
    open();
    await press("Regenerate everything · up to 1,290 credits");

    expect(screen.getByRole("alert").textContent).toBe(CHANGED);
    expect(mocks.part).not.toHaveBeenCalled();
    await press("Regenerate everything · up to 1,400 credits");
    expect(mocks.check).toHaveBeenLastCalledWith({ documentId: "doc", prices: { ...ALL, quiz: 600 } });
    expect(partsAsked()).toHaveLength(3);
  });

  it("says why when the check itself is refused or can't be made, and starts nothing", async () => {
    render(page());
    mocks.check.mockResolvedValueOnce({ status: "failed", message: "Document not found." });
    await start();
    expect(screen.getByRole("alert").textContent).toBe("Document not found.");
    mocks.check.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    await press(/^Regenerate everything · up to/);
    expect(screen.getByRole("alert").textContent).toBe("Thales can't be reached right now. Nothing was started. Try again in a moment.");
    mocks.check.mockResolvedValueOnce({ status: "gone" });
    await press(/^Regenerate everything · up to/);
    expect(screen.getByRole("alert").textContent).toBe("There is nothing left here to regenerate.");
    expect(mocks.part).not.toHaveBeenCalled();
  });

  it("keeps a refusal for the page when the dialog was closed first", async () => {
    const checks = held(mocks.check);
    render(page());
    await start();
    await press("Close");
    await checks[0]!.give({ status: "price", prices: { ...ALL, quiz: 600 } });
    expect(dialog()).toBeNull();
    expect(screen.getByRole("alert").textContent).toBe(CHANGED);
  });
});

describe("what is said while the price is checked", () => {
  it("is said once each time, and again after a refusal", async () => {
    const checks = held(mocks.check);
    render(page());
    await start();
    expect(told).toEqual([CHECKING]);
    await press("Close");
    open();
    expect(told).toEqual([CHECKING]);
    await checks[0]!.give({ status: "price", prices: { ...ALL, quiz: 600 } });
    await press(/^Regenerate everything · up to/);
    expect(told).toEqual([CHECKING, CHECKING]);
  });
});

describe("the parts", () => {
  it("run one after another, each said once, with the page's content refreshed after each", async () => {
    const parts = held<RegeneratePartResult>(mocks.part);
    render(page());
    await start();

    expect(within(dialog()!).getByText("1 of 3: summary", { selector: "p" })).toBeTruthy();
    expect(partsAsked()).toEqual(["summary"]);
    expect(mocks.refresh).not.toHaveBeenCalled();
    await parts[0]!.give(DONE);
    expect(partsAsked()).toEqual(["summary", "flashcards"]);
    // Asked for before the next part, which would hold it up.
    expect(mocks.refresh.mock.invocationCallOrder[0]).toBeLessThan(mocks.part.mock.invocationCallOrder[1]!);
    await parts[1]!.give(DONE);
    expect(partsAsked()).toEqual(["summary", "flashcards", "quiz"]);
    await parts[2]!.give(DONE);

    expect(mocks.refresh).toHaveBeenCalledTimes(3);
    expect(told).toEqual([
      CHECKING, "1 of 3: summary", "2 of 3: flashcards", "3 of 3: quiz", "Your new summary, flashcards and quiz are ready.",
    ]);
    expect(within(dialog()!).getByText("Your new summary, flashcards and quiz are ready.", { selector: "p" })).toBeTruthy();
  });

  it("are only the ones there are, with the real number of them", async () => {
    const parts = held<RegeneratePartResult>(mocks.part);
    render(page({ prices: { flashcards: 300, quiz: 490 } }));
    await start();
    await parts[0]!.give(DONE);
    await parts[1]!.give(DONE);
    expect(told).toEqual([CHECKING, "1 of 2: flashcards", "2 of 2: quiz", "Your new flashcards and quiz are ready."]);
  });

  it("keep the price agreed to when the page's prices change between them", async () => {
    const parts = held<RegeneratePartResult>(mocks.part);
    const { rerender } = render(page());
    await start();
    rerender(page({ prices: { summary: 900, flashcards: 900 } }));
    await parts[0]!.give(DONE);
    await parts[1]!.give(DONE);
    expect(mocks.part.mock.calls.map(([input]) => input.quotedCredits)).toEqual([500, 300, 490]);
    expect(told.slice(0, 4)).toEqual([CHECKING, "1 of 3: summary", "2 of 3: flashcards", "3 of 3: quiz"]);
  });

  it("go on after one that failed, cost more or is gone, and name it at the end", async () => {
    mocks.part
      .mockResolvedValueOnce({ status: "failed", message: "Thales is busy right now. Nothing was saved. Please come back in a little while." })
      .mockResolvedValueOnce({ status: "price", credits: 700 })
      .mockResolvedValueOnce({ status: "gone" });
    render(page());
    await start();

    expect(partsAsked()).toEqual(["summary", "flashcards", "quiz"]);
    expect(told.at(-1)).toBe(
      "The summary failed. It wasn't charged, and your old one is still here. Thales is busy right now. Please come back in a little while. " +
      "The flashcards were skipped because their price went up. The quiz was skipped because it's no longer here.",
    );
  });

  it("stop when the credits or the day run out", async () => {
    mocks.part.mockResolvedValueOnce(DONE).mockResolvedValueOnce({ status: "limit", message: "You have used your daily AI allowance. It resets in 3h." });
    render(page());
    await start();

    expect(partsAsked()).toEqual(["summary", "flashcards"]);
    expect(told.at(-1)).toBe("Your new summary is ready. You have used your daily AI allowance. It resets in 3h. The flashcards and quiz were skipped.");
  });

  it("stop after a lost connection, without trying again, and say it may have finished", async () => {
    mocks.part.mockResolvedValueOnce(DONE).mockRejectedValueOnce(new TypeError("Failed to fetch"));
    render(page());
    await start();

    expect(partsAsked()).toEqual(["summary", "flashcards"]);
    expect(told.at(-1)).toBe(
      "Your new summary is ready. Thales lost the connection while making the flashcards. They may still finish and be charged, so reload this page in a few minutes before you try again. The quiz wasn't started.",
    );
    expect(mocks.refresh).toHaveBeenCalledTimes(2);
  });

  it("don't refresh a page that is offline, which would lose it, until it's back", async () => {
    mocks.part.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    mocks.fetch.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    render(page());
    await start();
    expect(mocks.refresh).not.toHaveBeenCalled();
    await act(async () => { window.dispatchEvent(new Event("online")); });
    expect(mocks.refresh).toHaveBeenCalledOnce();
    await act(async () => { window.dispatchEvent(new Event("online")); });
    expect(mocks.refresh).toHaveBeenCalledOnce();
  });

  it("leave nothing waiting for the connection once the page is gone", async () => {
    mocks.part.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    mocks.fetch.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    const { unmount } = render(page());
    await start();
    expect(mocks.fetch).toHaveBeenCalledOnce();
    unmount();
    await act(async () => { window.dispatchEvent(new Event("online")); });
    expect(mocks.fetch).toHaveBeenCalledOnce();
    expect(mocks.refresh).not.toHaveBeenCalled();
  });
});

describe("a link pressed while a part runs", () => {
  /** Presses a link beside the page; the test's browser goes nowhere. */
  function pressLink(attributes: Record<string, string>, init: MouseEventInit = {}, cancelled = false) {
    const link = document.body.appendChild(document.createElement("a"));
    for (const [name, value] of Object.entries(attributes)) link.setAttribute(name, value);
    const stop = (event: Event) => event.preventDefault();
    if (cancelled) window.addEventListener("click", stop, { capture: true, once: true });
    // As Next's Link does, in the bubble phase.
    link.addEventListener("click", stop);
    fireEvent.click(link.appendChild(document.createElement("span")), init);
    link.remove();
  }
  const STOPPED = "Your new summary is ready. The flashcards and quiz weren't started.";

  beforeEach(() => window.history.replaceState({ __NA: true }, "", "/documents/doc"));

  it("stops before the next part, and says so if the student stays after all", async () => {
    const parts = held<RegeneratePartResult>(mocks.part);
    render(page());
    await start();
    pressLink({ href: "/library" });
    await parts[0]!.give(DONE);
    expect(partsAsked()).toEqual(["summary"]);
    expect(told.at(-1)).toBe(STOPPED);
  });

  it("starts nothing when it was pressed during the price check, and says so too", async () => {
    const checks = held(mocks.check);
    render(page());
    await start();
    pressLink({ href: "/library" });
    await checks[0]!.give({ status: "ready" });
    expect(mocks.part).not.toHaveBeenCalled();
    expect(told.at(-1)).toBe("The summary, flashcards and quiz weren't started.");
  });

  it.each<[string, Record<string, string>, MouseEventInit?, boolean?]>([
    ["to this page", { href: "/documents/doc?view=quiz" }],
    ["to a file", { href: "/api/documents/doc/export" }],
    ["that downloads", { href: "/library", download: "" }],
    ["in a new tab", { href: "/library", target: "_blank" }],
    ["with Ctrl", { href: "/library" }, { ctrlKey: true }],
    ["with Cmd", { href: "/library" }, { metaKey: true }],
    ["with Shift", { href: "/library" }, { shiftKey: true }],
    ["with the middle button", { href: "/library" }, { button: 1 }],
    ["that writes an email", { href: "mailto:someone@example.com" }],
    ["that something else cancelled", { href: "/library" }, {}, true],
  ])("goes on for one %s", async (_, attributes, init, cancelled) => {
    const parts = held<RegeneratePartResult>(mocks.part);
    render(page());
    await start();
    pressLink(attributes, init, cancelled);
    await parts[0]!.give(DONE);
    expect(partsAsked()).toEqual(["summary", "flashcards"]);
  });

  it.each([["/library", ["summary"]], ["/documents/doc?view=quiz", ["summary", "flashcards"]]])("stops for Back only when that leaves the page: %s", async (address, asked) => {
    const parts = held<RegeneratePartResult>(mocks.part);
    render(page());
    await start();
    window.history.replaceState({ __NA: true }, "", address);
    window.dispatchEvent(new PopStateEvent("popstate"));
    await parts[0]!.give(DONE);
    expect(partsAsked()).toEqual(asked);
  });
});

describe("while something else on the page runs", () => {
  const settled = () => act(async () => { await new Promise((resolve) => { setTimeout(resolve, 5); }); });
  let replace: MockInstance<typeof window.history.replaceState>;
  /** The addresses Next's router was told: calls without Next's own mark. */
  const routerTold = () => replace.mock.calls.filter(([state]) => !(state as { __NA?: boolean } | null)?.__NA).map(([, , url]) => (url as URL).search);

  beforeEach(() => {
    window.history.replaceState({ __NA: true }, "", "/documents/doc");
    // Next's own version, which it puts in place of this, always leaves its mark.
    const write = window.history.replaceState.bind(window.history);
    replace = vi.spyOn(window.history, "replaceState").mockImplementation((data, unused, url) => write({ ...data, __NA: true }, unused, url));
  });
  afterEach(() => replace.mockRestore());

  const works: Array<[string, keyof typeof mocks, () => Promise<unknown>]> = [
    ["saving the notes", "saveNotes", () => { tab("Original"); return press("Save changes"); }],
    ["saving the summary", "saveSummary", () => { fireEvent.click(button("Edit summary")); return press("Save summary"); }],
    ["making a summary", "summary", () => press(/^Regenerate summary/)],
    ["making cards", "flashcards", async () => {
      tab("Flashcards");
      await press("Regenerate flashcards");
      await act(async () => { fireEvent.click(within(dialog()!).getByRole("button", { name: /up to/ })); });
    }],
    ["making a quiz", "quiz", () => { tab("Quiz"); return press(/^Generate quiz/); }],
    ["deleting, with the dialog closed", "remove", async () => {
      fireEvent.click(button("More document actions"));
      fireEvent.click(screen.getByRole("menuitem", { name: "Delete document" }));
      await press("Delete document");
      await press("Cancel");
    }],
    ["the price check", "check", () => start()],
    ["regenerating", "part", () => start()],
  ];

  it.each(works)("tells the router about a tab only after %s", async (_, action, begin) => {
    const calls = held<object>(mocks[action]);
    render(page({ prices: { summary: 500 } }));
    await begin();
    expect(calls).toHaveLength(1);
    replace.mockClear();

    tab("Original");
    tab("Quiz");
    expect(window.location.search).toBe("?view=quiz");
    expect(routerTold()).toEqual([]);
    // What Next writes when it draws the page for the answer: its own address.
    window.history.replaceState({ __NA: true }, "", "/documents/doc?notice=updated");
    await calls[0]!.give(action === "check" ? { status: "gone" } : action === "part" ? DONE : {});
    await settled();
    expect(routerTold()).toEqual(["?notice=updated&view=quiz"]);
    expect(screen.getByRole("tab", { name: "Quiz" }).getAttribute("aria-selected")).toBe("true");
  });

  it("tells the router at once when nothing runs, and nothing when no tab was opened", async () => {
    const calls = held<object>(mocks.saveSummary);
    render(page());
    tab("Quiz");
    expect(routerTold()).toEqual(["?view=quiz"]);
    tab("Summary");
    fireEvent.click(button("Edit summary"));
    await press("Save summary");
    replace.mockClear();
    await calls[0]!.give({});
    await settled();
    expect(routerTold()).toEqual([]);
  });

  it("tells the router the open tab before the refresh between two parts", async () => {
    const parts = held<RegeneratePartResult>(mocks.part);
    render(page());
    await start();
    replace.mockClear();
    tab("Quiz");
    await parts[0]!.give(DONE);
    expect(partsAsked()).toEqual(["summary", "flashcards"]);
    expect(routerTold()).toEqual(["?view=quiz"]);
    expect(replace.mock.invocationCallOrder.at(-1)).toBeLessThan(mocks.refresh.mock.invocationCallOrder[0]!);
  });

  // Not the cards: the dialog that makes them can't be closed until they are done.
  it.each(works.slice(0, 6).filter(([, action]) => action !== "flashcards"))("starts no regenerating during %s, and says why", async (_, action, begin) => {
    const calls = held<object>(mocks[action]);
    render(page());
    await begin();
    await start();
    expect(within(dialog()!).getByRole("alert").textContent).toBe(BUSY);
    expect(mocks.check).not.toHaveBeenCalled();

    await calls[0]!.give({});
    await press(/^Regenerate everything · up to/);
    expect(mocks.check).toHaveBeenCalledOnce();
  });
});

describe("closing, leaving and pressing twice", () => {
  it("goes on with the dialog closed, shows it on the page, and says nothing twice", async () => {
    const parts = held<RegeneratePartResult>(mocks.part);
    render(page());
    await start();
    await press("Close");
    expect(dialog()).toBeNull();
    expect(screen.getByText("1 of 3: summary", { selector: "p" })).toBeTruthy();
    await parts[0]!.give(DONE);
    expect(screen.getByText("2 of 3: flashcards", { selector: "p" })).toBeTruthy();

    // The menu shows the same run again.
    open();
    expect(within(dialog()!).getByText("2 of 3: flashcards", { selector: "p" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /up to 1,290/ })).toBeNull();
    fireEvent.keyDown(document, { key: "Escape" });
    await parts[1]!.give(DONE);
    await parts[2]!.give(DONE);

    expect(mocks.check).toHaveBeenCalledOnce();
    expect(told).toEqual([CHECKING, "1 of 3: summary", "2 of 3: flashcards", "3 of 3: quiz", "Your new summary, flashcards and quiz are ready."]);
    expect(screen.getByText("Your new summary, flashcards and quiz are ready.", { selector: "p" })).toBeTruthy();
    await press("Dismiss");
    expect(screen.queryByText("Your new summary, flashcards and quiz are ready.", { selector: "p" })).toBeNull();
  });

  it("starts once for a double press", async () => {
    held(mocks.check);
    render(page());
    open();
    const submit = button(/^Regenerate everything · up to/);
    await act(async () => { submit.click(); submit.click(); });
    expect(mocks.check).toHaveBeenCalledOnce();
  });

  it.each(["unmounting", "the browser leaving"])("stops before the next part after %s", async (how) => {
    const parts = held<RegeneratePartResult>(mocks.part);
    const { unmount } = render(<StrictMode>{page()}</StrictMode>);
    await start();
    if (how === "unmounting") unmount();
    else window.dispatchEvent(new Event("pagehide"));
    await parts[0]!.give(DONE);
    expect(partsAsked()).toEqual(["summary"]);
  });

  it("starts nothing when the page was left during the check, or is opened again", async () => {
    const checks = held(mocks.check);
    const { unmount } = render(page());
    await start();
    unmount();
    await checks[0]!.give({ status: "ready" });
    render(page());
    await act(async () => {});
    expect(mocks.part).not.toHaveBeenCalled();
    expect(mocks.check).toHaveBeenCalledOnce();
  });

  it("keeps the keyboard inside the dialog when the button it was on goes away", async () => {
    held(mocks.part);
    render(page());
    open();
    button(/^Regenerate everything · up to/).focus();
    await press(/^Regenerate everything · up to/);
    expect(document.activeElement).toBe(button("Close"));
  });
});

describe("the rest of the page while it runs", () => {
  const WAIT = "You can do this when “Regenerate everything” is done.";

  it("turns off what would wait behind it, says why, and turns it back on", async () => {
    const parts = held<RegeneratePartResult>(mocks.part);
    render(page({ prices: { summary: 500 } }));
    for (const name of ["Original", "Flashcards", "Quiz", "Summary"]) tab(name);
    fireEvent.click(button("Edit summary"));
    const guarded = [/^Regenerate summary/, "Save summary", "Save changes", "Regenerate flashcards", /^Generate quiz/];
    const all = () => guarded.map((name) => screen.getByRole<HTMLButtonElement>("button", { name, hidden: true }));
    expect(all().map((entry) => entry.disabled)).toEqual([false, false, false, false, false]);

    await start();
    await press("Close");
    expect(all().map((entry) => entry.disabled)).toEqual([true, true, true, true, true]);
    for (const entry of all()) {
      expect(document.getElementById(entry.getAttribute("aria-describedby")!.split(" ")[0]!)?.textContent).toContain(WAIT);
    }
    fireEvent.click(button("More document actions"));
    fireEvent.click(screen.getByRole("menuitem", { name: "Delete document" }));
    expect(within(dialog()!).getByRole<HTMLButtonElement>("button", { name: "Delete document" }).disabled).toBe(true);
    expect(within(dialog()!).getByText(WAIT)).toBeTruthy();

    await parts[0]!.give(DONE);
    expect(within(dialog()!).getByRole<HTMLButtonElement>("button", { name: "Delete document" }).disabled).toBe(false);
    expect(all().map((entry) => entry.disabled)).toEqual([false, false, false, false, false]);
    expect(screen.queryByText(WAIT)).toBeNull();
  });

  it("keeps what is typed in the notes when the page is refreshed", async () => {
    const { rerender } = render(page());
    tab("Original");
    const notes = screen.getByDisplayValue<HTMLTextAreaElement>("My notes.");
    fireEvent.change(notes, { target: { value: "Half a sentence" } });
    rerender(page({ summary: "The new summary.", notes: "Notes from another tab." }));
    expect(screen.getByDisplayValue("Half a sentence")).toBe(notes);
  });

  it("keeps an unsaved summary edit when a new summary comes in, and says saving replaces it", async () => {
    const REPLACES = "A new summary was saved while you were editing. Your text is still here. Saving it replaces the new summary; Cancel keeps the new one.";
    const { rerender } = render(page());
    fireEvent.click(button("Edit summary"));
    const editor = screen.getByDisplayValue<HTMLTextAreaElement>("The old summary.");
    fireEvent.change(editor, { target: { value: "My own words" } });
    expect(screen.queryByText(REPLACES)).toBeNull();
    rerender(page({ summary: "The new summary." }));

    expect(screen.getByDisplayValue("My own words")).toBe(editor);
    expect(screen.getByText(REPLACES)).toBeTruthy();
    await press("Cancel");
    expect(screen.getByText("The new summary.")).toBeTruthy();
    // Opened again, it starts from the new one.
    fireEvent.click(button("Edit summary"));
    expect(screen.getByDisplayValue("The new summary.")).toBeTruthy();
    expect(screen.queryByText(REPLACES)).toBeNull();
  });

  it("follows the new summary in an editor nothing was typed in", async () => {
    const { rerender } = render(page());
    fireEvent.click(button("Edit summary"));
    rerender(page({ summary: "The new summary." }));
    await waitFor(() => expect(screen.getByDisplayValue("The new summary.")).toBeTruthy());
    expect(screen.queryByText(/while you were editing/)).toBeNull();
  });
});

describe("the sentence at the end", () => {
  const failed = (message: string) => ({ status: "failed" as const, message });
  it.each<[string, RegenerateOutcome[], string]>([
    ["one part", [{ part: "quiz", result: DONE }], "Your new quiz is ready."],
    ["two that failed the same way", [
      { part: "summary", result: DONE }, { part: "flashcards", result: failed("Try again in a moment.") }, { part: "quiz", result: failed("Try again in a moment.") },
    ], "Your new summary is ready. The flashcards and quiz failed. They weren't charged, and your old ones are still here. Try again in a moment."],
    ["two that failed in different ways", [
      { part: "flashcards", result: failed("One.") }, { part: "quiz", result: failed("Two.") },
    ], "The flashcards failed. They weren't charged, and your old ones are still here. One. The quiz failed. It wasn't charged, and your old one is still here. Two."],
    ["one that ran out of time", [
      { part: "summary", result: failed("That took too long, so it was stopped. You weren't charged. Try again in a moment.") }, { part: "quiz", result: DONE },
    ], "Your new quiz is ready. The summary failed. It wasn't charged, and your old one is still here. That took too long, so it was stopped. Try again in a moment."],
    ["the first at the limit", [
      { part: "summary", result: { status: "limit", message: "Come back later." } }, { part: "quiz", result: { status: "skipped" } },
    ], "Come back later. The summary and quiz were skipped."],
    ["left partway", [
      { part: "summary", result: DONE }, { part: "quiz", result: { status: "skipped" } },
    ], "Your new summary is ready. The quiz wasn't started."],
    ["lost at the last part", [{ part: "quiz", result: { status: "lost" } }],
      "Thales lost the connection while making the quiz. It may still finish and be charged, so reload this page in a few minutes before you try again."],
  ])("for %s", (_, outcomes, text) => {
    expect(regenerateReport(outcomes)).toEqual({ text, allDone: outcomes.every(({ result }) => result.status === "done") });
  });
});
