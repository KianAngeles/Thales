// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ComponentProps, ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The line under each chat box. What the server sends for it, and that no real
// hold passes it, is in test/chat-message-price-server.test.ts.

const mocks = vi.hoisted(() => ({ search: "", refresh: vi.fn(), allowanceCredits: 2_000 }));

vi.mock("next/navigation", () => ({
  usePathname: () => "/library",
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: mocks.refresh }),
  useSearchParams: () => new URLSearchParams(mocks.search),
  unstable_rethrow: vi.fn(),
}));
vi.mock("@/src/features/auth/ui/sign-in-prompt", () => ({
  useSignInPrompt: () => ({ requireAuth: () => true, promptSignIn: vi.fn() }),
}));
vi.mock("@/src/features/usage/ui/usage-context", () => ({
  useUsage: () => ({ applyUsage: vi.fn(), usage: { remainingCredits: 900, allowanceCredits: mocks.allowanceCredits } }),
}));
vi.mock("@/src/features/study-partner/actions/study-partner", () => ({
  sendStudyPartnerMessageAction: vi.fn(), renameStudyPartnerSessionAction: vi.fn(), deleteStudyPartnerSessionAction: vi.fn(),
}));
vi.mock("@/src/features/documents/actions/uploads", () => ({ uploadPdfForComposerAction: vi.fn() }));
vi.mock("@/src/features/documents/actions/pdf-upload", () => ({ startPdfUploadAction: vi.fn() }));

import { ResearchPhase } from "@prisma/client";
import { ProjectWorkspace } from "@/src/features/research/ui/project-workspace";
import { ResearchChat } from "@/src/features/research/ui/research-chat";
import { StudyPartnerWorkspace } from "@/src/features/study-partner/ui/study-partner-workspace";
import { ChatWidget } from "@/src/features/study-partner/ui/widget/chat-widget";
import { chatMessagePrice, estimateSizedChatTurn } from "@/src/features/usage/domain/chat-message-price";
import { ChatMessagePriceLine } from "@/src/features/usage/ui/chat-message-price-line";

const LINE = /^Each message: up to about ([\d,]+) credits$/;
const text = (credits: number) => `Each message: up to about ${new Intl.NumberFormat("en-US").format(credits)} credits`;
const priceOf = (history = 0, document: { chars: number; hasPdf: boolean } | null = null, navigationChars = 0) =>
  chatMessagePrice({ provider: "GEMINI", historyChars: history, navigationChars, document });

const resources = { hasSummary: false, flashcardCount: 0, quizQuestionCount: 0, lastScorePercent: null, needsGeminiToRead: false };
const option = (id: string, title: string, chatSize?: { chars: number; hasPdf: boolean }) =>
  ({ id, title, sourceType: "MANUAL", origin: "LIBRARY", updatedAt: new Date("2026-12-24"), resources, chatSize });
const small = { chars: 8_000, hasPdf: false };
const large = { chars: 80_000, hasPdf: true };

let events: object[];
let widget: Record<string, unknown>;
const requests = () => vi.mocked(fetch).mock.calls.map(([url]) => String(url));

beforeEach(() => {
  Object.assign(mocks, { search: "", allowanceCredits: 2_000 });
  Element.prototype.scrollIntoView = vi.fn();
  events = [
    { type: "chunk", text: "y".repeat(9_000) },
    { type: "done", sessionId: "chat", sessionTitle: "Chat", documentId: null, documentTitle: null },
  ];
  widget = { sessionId: null, documentId: null, documentTitle: null, messages: [], messagePricing: { provider: "GEMINI", navigationChars: 6_000, document: null } };
  vi.stubGlobal("fetch", vi.fn(async (url: string) => (url.includes("/messages")
    ? new Response(events.map((event) => `${JSON.stringify(event)}\n`).join(""))
    : Response.json(widget))));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

/** The one line on screen, which must describe the message box and stay quiet. */
function shown(box: HTMLElement) {
  const line = screen.getByText(LINE);
  expect(box.getAttribute("aria-describedby")?.split(" ")).toContain(line.id);
  expect(line.closest("[aria-live], [role=status], [role=alert], [role=log]")).toBeNull();
  return line.textContent;
}

describe("the number", () => {
  // Hold for "Why?" and the line's price, as they were when an AI named each new
  // chat (92ff2c67). Naming chats without one must not make a message dearer.
  it.each([
    ["nothing else", 0, 0, 0, false, [45, 70], [27, 45], [18, 30]],
    ["a history", 5_000, 0, 0, false, [65, 90], [39, 55], [26, 35]],
    ["the small window", 0, 6_000, 0, false, [68, 95], [41, 55], [27, 40]],
    ["notes and a long history", 10_240, 0, 12_000, false, [115, 150], [69, 90], [46, 60]],
    ["a short PDF", 0, 0, 24_000, true, [129, 165], [77, 100], [52, 65]],
    ["a long PDF in the small window", 5_000, 1_000, 80_000, true, [302, 375], [181, 225], [121, 150]],
    ["a very long PDF", 0, 0, 580_000, true, [1_686, 2_055], [1_011, 1_235], [674, 825]],
  ] as const)("is no higher than when an AI named the chat: %s", (_what, historyChars, navigationChars, chars, hasPdf, gemini, groq, openRouter) => {
    for (const [provider, [held, line]] of [["GEMINI", gemini], ["GROQ", groq], ["OPENROUTER", openRouter]] as const) {
      const sizes = { provider, historyChars, navigationChars, document: chars ? { chars, hasPdf } : null };
      expect(estimateSizedChatTurn({ ...sizes, message: "Why?" }).credits, provider).toBeLessThanOrEqual(held);
      expect(chatMessagePrice(sizes), provider).toBeLessThanOrEqual(line);
    }
  });

  const holds = (message: string, sizes = { historyChars: 5_000, navigationChars: 1_000, document: large }) =>
    estimateSizedChatTurn({ provider: "GEMINI", message, ...sizes }).credits;

  it("is the next 5 above the most a message of 2,000 characters holds, whatever it says", () => {
    const line = priceOf(5_000, large, 1_000);
    const messages = [
      "Why?", "x".repeat(2_000), "compare ".repeat(250), "Explain why, step by step: ```const x = 1```",
      `compare \`\`\`const\`\`\` ${"x".repeat(1_981)}`.slice(0, 2_000),
    ];
    const most = Math.max(...messages.map((message) => holds(message)));

    expect(line % 5).toBe(0);
    expect(line).toBe(Math.ceil(most / 5) * 5);
    // A plain message holds less than one that asks for reasoning about code.
    expect(holds("x".repeat(2_000))).toBeLessThan(most);
  });

  it("grows with the history, the document and the app's own text", () => {
    expect(priceOf(20_000)).toBeGreaterThan(priceOf());
    expect(priceOf(0, large)).toBeGreaterThan(priceOf(0, small));
    expect(priceOf(0, null, 20_000)).toBeGreaterThan(priceOf());
  });

  it("groups thousands, and keeps its row while there is no number", () => {
    const { rerender, container } = render(<ChatMessagePriceLine id="price" credits={1_205} />);
    expect(container.textContent).toBe("Each message: up to about 1,205 credits");
    const row = container.querySelector("#price")!;
    // One row that can't wrap, there before the number is: nothing shifts at 360 px.
    expect(row.className).toContain("whitespace-nowrap");
    expect(row.className).toContain("min-h-");
    const { className } = row;
    rerender(<ChatMessagePriceLine id="price" credits={null} />);
    expect(container.querySelector("#price")!.className).toBe(className);
    expect(container.textContent).toBe("");
  });
});

describe("the Study Partner page", () => {
  const options = [option("a", "Notes", small), option("b", "Thesis", large)];
  type Props = ComponentProps<typeof StudyPartnerWorkspace>;
  const open = async (props: object = {}) => {
    const given = { sessions: [], attachmentOptions: options, askAboutSelection: false, preferredProvider: "GEMINI", messageProvider: "GEMINI", ...props };
    await act(async () => { render(<StudyPartnerWorkspace {...given as unknown as Props} />); });
    return document.getElementById("study-partner-message-input") as HTMLTextAreaElement;
  };
  const attach = (name: string) => {
    fireEvent.click(document.getElementById("study-partner-attach-trigger")!);
    fireEvent.click(screen.getByRole("menuitemradio", { name }));
  };

  it("follows the attached document, without asking the server", async () => {
    const box = await open();
    expect(shown(box)).toBe(text(priceOf()));
    attach("Notes");
    expect(shown(box)).toBe(text(priceOf(0, small)));
    attach("Thesis");
    expect(shown(box)).toBe(text(priceOf(0, large)));
    attach("Nothing — general study");
    expect(shown(box)).toBe(text(priceOf()));
    fireEvent.input(box, { target: { value: "A question I am still typing" } });
    expect(requests()).toEqual([]);
  });

  it("counts the last 12 saved messages, and the ones sent since", async () => {
    mocks.search = "session=chat";
    const messages = Array.from({ length: 14 }, (_, index) => ({
      id: `m${index}`, role: index % 2 ? "ASSISTANT" : "USER", content: "z".repeat(1_000), createdAt: new Date("2026-12-24"),
    }));
    const box = await open({ sessions: [{ id: "chat", title: "Chat", document: null, messages }] });
    expect(shown(box)).toBe(text(priceOf(12_000)));

    fireEvent.input(box, { target: { value: "Why?" } });
    await act(async () => { fireEvent.submit(box.form!); });
    expect(shown(box)).toBe(text(priceOf(10_000 + 4 + 9_000)));
  });

  it("isn't lowered by a turn that broke off and may not have been saved", async () => {
    mocks.search = "session=chat";
    const messages = Array.from({ length: 12 }, (_, index) => ({
      id: `m${index}`, role: index % 2 ? "ASSISTANT" : "USER", content: "z".repeat(4_000), createdAt: new Date("2026-12-24"),
    }));
    events = [{ type: "chunk", text: "Half" }, { type: "error", message: "Busy." }];
    const box = await open({ sessions: [{ id: "chat", title: "Chat", document: null, messages }] });
    fireEvent.input(box, { target: { value: "Why?" } });
    await act(async () => { fireEvent.submit(box.form!); });

    expect(screen.getByRole("alert").textContent).toBe("Busy.");
    expect(shown(box)).toBe(text(priceOf(48_000)));
  });

  it("says nothing about a document it has no size for, and keeps the row", async () => {
    mocks.search = "documentId=new";
    const box = await open({ attachmentOptions: [option("new", "New")] });
    expect(screen.queryByText(LINE)).toBeNull();
    expect(box.getAttribute("aria-describedby")).toBeNull();
    attach("Nothing — general study");
    expect(shown(box)).toBe(text(priceOf()));
  });

  it("is hidden when signed out or when no AI is set up", async () => {
    const box = await open({ messageProvider: null });
    expect(screen.queryByText(/Each message/)).toBeNull();
    expect(box.getAttribute("aria-describedby")).toBeNull();
  });
});

describe("the small window", () => {
  const open = async (props: ComponentProps<typeof ChatWidget> = {}) => {
    await act(async () => { render(<ChatWidget preferredProvider="GEMINI" {...props} />); });
    if (!props.variant) await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Open the study helper" })); });
    return screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Message Thales" });
  };

  it("counts the navigation text and this session's messages", async () => {
    widget.messages = [{ id: "one", role: "USER", content: "z".repeat(3_000) }];
    const box = await open();
    expect(shown(box)).toBe(text(priceOf(3_000, null, 6_000)));

    fireEvent.change(box, { target: { value: "Why?" } });
    const before = requests().length;
    await act(async () => { fireEvent.submit(box.form!); });
    expect(shown(box)).toBe(text(priceOf(3_000 + 4 + 9_000, null, 6_000)));
    expect(requests().slice(before)).toEqual(["/api/study-partner/messages"]);
  });

  it("counts the document it was opened on", async () => {
    Object.assign(widget, { documentId: "a", documentTitle: "Notes", messagePricing: { provider: "GEMINI", navigationChars: 6_000, document: large } });
    const box = await open({ variant: "inline", document: { id: "a", title: "Notes" } });
    expect(shown(box)).toBe(text(priceOf(0, large, 6_000)));
  });

  it("follows its document when the page around it changes, without asking again", async () => {
    Object.assign(widget, { documentId: "a", documentTitle: "Notes", messagePricing: { provider: "GEMINI", navigationChars: 6_000, document: small } });
    const chat = (chatSize: typeof small) => <ChatWidget variant="inline" document={{ id: "a", title: "Notes", chatSize }} preferredProvider="GEMINI" />;
    let rerender!: (node: ReactNode) => void;
    await act(async () => { ({ rerender } = render(chat(small))); });
    const box = screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Message Thales" });
    expect(shown(box)).toBe(text(priceOf(0, small, 6_000)));

    // A summary was made beside it: the page renders again with the new size.
    const before = requests().length;
    await act(async () => { rerender(chat({ chars: 20_000, hasPdf: false })); });
    expect(shown(box)).toBe(text(priceOf(0, { chars: 20_000, hasPdf: false }, 6_000)));
    expect(requests()).toHaveLength(before);
  });

  describe("after a message that counted the pages of its PDF", () => {
    const counted = { chars: 293_280, hasPdf: true };
    async function send(chat: (chatSize: typeof small) => ReactNode) {
      Object.assign(widget, { documentId: "a", documentTitle: "Notes", messagePricing: { provider: "GEMINI", navigationChars: 6_000, document: large } });
      mocks.refresh.mockReset();
      let rerender!: (node: ReactNode) => void;
      await act(async () => { ({ rerender } = render(chat(large))); });
      // The page, asked again, gives the size as the server now has it.
      mocks.refresh.mockImplementation(() => rerender(chat(counted)));
      const box = screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Message Thales" });
      fireEvent.change(box, { target: { value: "Why?" } });
      await act(async () => { fireEvent.submit(box.form!); });
      return box;
    }
    const inline = (chatSize: typeof small) => <ChatWidget variant="inline" document={{ id: "a", title: "Notes", chatSize }} preferredProvider="GEMINI" />;

    it("shows the price at the real pages", async () => {
      const box = await send(inline);
      expect(mocks.refresh).toHaveBeenCalledOnce();
      expect(shown(box)).toBe(text(priceOf(4 + 9_000, counted, 6_000)));
    });

    it("shows it too when the reply failed, since the pages are counted by then", async () => {
      events = [{ type: "error", message: "Try again." }];
      const box = await send(inline);
      expect(mocks.refresh).toHaveBeenCalledOnce();
      expect(shown(box)).toBe(text(priceOf(0, counted, 6_000)));
    });

    it("leaves the page alone when the session ended, so the sign-in prompt stays", async () => {
      const answer = vi.mocked(fetch).getMockImplementation()!;
      vi.mocked(fetch).mockImplementation(async (url, init) => (String(url).includes("/messages") ? Response.json({}, { status: 401 }) : answer(url, init)));
      await send(inline);
      expect(mocks.refresh).not.toHaveBeenCalled();
    });

    it("leaves the page alone from the corner of another page, where no document is read", async () => {
      mocks.refresh.mockReset();
      const box = await open();
      fireEvent.change(box, { target: { value: "Why?" } });
      await act(async () => { fireEvent.submit(box.form!); });
      expect(mocks.refresh).not.toHaveBeenCalled();
    });
  });

  it.each([
    ["no AI is set up", () => { widget.messagePricing = null; }],
    ["the visitor is signed out", () => { vi.mocked(fetch).mockImplementation(async () => Response.json({}, { status: 401 })); }],
    ["the thread couldn't be loaded", () => { vi.mocked(fetch).mockRejectedValue(new Error("offline")); }],
  ])("says nothing when %s", async (_, given) => {
    given();
    const box = await open();
    expect(screen.queryByText(LINE)).toBeNull();
    expect(box.getAttribute("aria-describedby")).toBeNull();
  });
});

describe("a document too long for one message", () => {
  const PAGE = 520 * 4;
  const tooLong = { chars: 700 * PAGE, hasPdf: true };
  const TOO_LONG = "This PDF is too long for one message.";
  const page = async (size: { chars: number; hasPdf: boolean }) => {
    mocks.search = "documentId=a";
    const given = { sessions: [], attachmentOptions: [option("a", "Handbook", size)], askAboutSelection: false, preferredProvider: "GEMINI", messageProvider: "GEMINI" };
    await act(async () => { render(<StudyPartnerWorkspace {...given as unknown as ComponentProps<typeof StudyPartnerWorkspace>} />); });
    return document.getElementById("study-partner-message-input")!;
  };
  const window = async (size: { chars: number; hasPdf: boolean }) => {
    Object.assign(widget, { documentId: "a", documentTitle: "Handbook", messagePricing: { provider: "GEMINI", navigationChars: 6_000, document: size } });
    await act(async () => { render(<ChatWidget variant="inline" document={{ id: "a", title: "Handbook", chatSize: size }} preferredProvider="GEMINI" />); });
    return screen.getByRole("textbox", { name: "Message Thales" });
  };

  describe.each([["the Study Partner page", page], ["the small window", window]])("in %s", (_, open) => {
    it("is named under the box instead of a price no day could pay", async () => {
      const box = await open(tooLong);
      const line = screen.getByText(TOO_LONG);
      expect(box.getAttribute("aria-describedby")!.split(" ")).toContain(line.id);
      expect(screen.queryByText(LINE)).toBeNull();
    });

    it("isn't called a PDF when it is typed notes", async () => {
      await open({ ...tooLong, hasPdf: false });
      expect(screen.getByText("This document is too long for one message.")).toBeTruthy();
    });

    it("keeps its price when a raised allowance is enough", async () => {
      mocks.allowanceCredits = 9_000;
      shown(await open(tooLong));
    });

    it("keeps its price while a short message would still fit, whatever today's allowance", async () => {
      mocks.allowanceCredits = 1_000;
      const nearly = { chars: 325 * PAGE, hasPdf: true };
      expect(priceOf(0, nearly)).toBeGreaterThan(2_000);
      shown(await open(nearly));
    });
  });
});

describe("project chat", () => {
  const open = (messagePrice?: number | null) => {
    render(<ResearchChat projectId="p1" projectTitle="Sleep" sourceCount={4} messagePrice={messagePrice} />);
    return screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Ask about your sources" });
  };

  it("adds the line to the description the box already has", () => {
    const box = open(1_205);
    expect(shown(box)).toBe("Each message: up to about 1,205 credits");
    const described = box.getAttribute("aria-describedby")!.split(" ").map((id) => document.getElementById(id)!.textContent);
    expect(described).toEqual(["Grounded on 4 sources", "Each message: up to about 1,205 credits"]);
    fireEvent.change(box, { target: { value: "x".repeat(3_900) } });
    expect(box.getAttribute("aria-describedby")!.split(" ")).toHaveLength(3);
  });

  // Beside the chat on a wide screen, and over it as a sheet on a narrow one.
  it.each([1_100, 360])("stays under its box with a panel open and after it is closed (%i px)", async (width) => {
    mocks.search = "panel=outline";
    const bounds = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, width, 700));
    const content = Object.fromEntries(["question", "synthesis", "outline", "draft", "review", "outputs", "citations", "project"].map((tab) => [tab, <p key={tab}>{tab}</p>]));
    await act(async () => {
      render(<ProjectWorkspace project={{ id: "p1", title: "Sleep", phase: ResearchPhase.SOURCES, meta: "", details: [], archived: false }} chats={[]}
        context={{ userId: "sam", projectId: "p1", archived: false, sources: [], sourceDetail: null, content: content as never }}
        chat={{ sourceCount: 4, messagePrice: 135 }} />);
    });
    bounds.mockRestore();
    const box = () => screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Ask about your sources", hidden: true });
    expect(screen.getByRole("tabpanel", { name: "Outline" })).toBeTruthy();
    expect(shown(box())).toBe(text(135));
    // Whatever hides the box hides the line.
    expect(box().closest(".sticky")!.contains(screen.getByText(LINE))).toBe(true);

    await act(async () => { fireEvent.click(screen.getByRole("button", { name: width > 400 ? "Close panel" : "Back to chat" })); });
    expect(screen.queryByRole("tabpanel", { name: "Outline" })).toBeNull();
    expect(shown(box())).toBe(text(135));
  });

  it.each([null, undefined])("says nothing without a price", (price) => {
    const box = open(price);
    expect(screen.queryByText(LINE)).toBeNull();
    expect(box.getAttribute("aria-describedby")!.split(" ")).toHaveLength(1);
  });
});
