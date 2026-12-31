// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ refresh: vi.fn(), flag: vi.fn(), unflag: vi.fn() }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: mocks.refresh, replace: vi.fn(), push: vi.fn() }),
  usePathname: () => window.location.pathname,
  useSearchParams: () => new URLSearchParams(window.location.search),
}));
vi.mock("@/src/features/research/actions/reply-flags", () => ({
  flagReplyAction: mocks.flag, unflagReplyAction: mocks.unflag,
}));

import { ResearchChat } from "@/src/features/research/ui/research-chat";
import type { ResearchChatTurn } from "@/src/features/research/domain/chats";
import { ReportFormContext } from "@/src/features/support/ui/report-form-context";

const request = vi.fn<typeof fetch>();

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal("fetch", request);
  mocks.flag.mockResolvedValue({ saved: true });
  mocks.unflag.mockResolvedValue({ saved: true });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.history.replaceState(null, "", "/");
});

const q: ResearchChatTurn = { role: "user", text: "What does Smith say?" };
const answer = (extra: Partial<ResearchChatTurn> = {}): ResearchChatTurn =>
  ({ role: "assistant", text: "Smith says X.", provider: "openai", model: "m", messageId: "m1", canAskAgain: true, ...extra });

// Inside the app, where Report opens a form. Outside it, Report brings a live region of its own.
function renderChat(turns: ResearchChatTurn[]) {
  return render(
    <ReportFormContext.Provider value={vi.fn()}>
      <ResearchChat projectId="p1" projectTitle="P" sourceCount={2} sessionId="s1" initialTurns={turns} />
    </ReportFormContext.Provider>,
  );
}
const json = (body: object, status = 200) => new Response(JSON.stringify(body), { status });
const flagged = (extra: Partial<ResearchChatTurn> = {}) =>
  answer({ flag: { reason: "WRONG_PAPER", note: null }, ...extra });

it("offers Flag only on a finished model reply that is not a card", () => {
  renderChat([q, answer(), q, answer({ messageId: "m2", provider: undefined }),
    q, answer({ messageId: "m3", card: { kind: "papers", query: "x", filters: {}, results: [], pages: [], failedProviders: [] } })]);
  expect(screen.getAllByRole("button", { name: "Flag" })).toHaveLength(1);
});

it("does not offer Flag on a reply that is still streaming", async () => {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  request.mockImplementationOnce(async () => {
    await gate;
    return new Response(JSON.stringify({ type: "session", sessionId: "s1" }) + "\n" + JSON.stringify({ type: "meta", provider: "openai", model: "m" }) + "\n" + JSON.stringify({ type: "chunk", text: "Hi" }) + "\n");
  });
  renderChat([q, answer()]);
  fireEvent.change(screen.getByLabelText("Ask about your sources"), { target: { value: "Next?" } });
  fireEvent.submit(screen.getByLabelText("Ask about your sources").closest("form")!);
  await waitFor(() => expect(screen.getAllByRole("listitem", { name: "Thales" })).toHaveLength(2));
  expect(screen.getAllByRole("button", { name: "Flag" })).toHaveLength(1);
  release();
  await waitFor(() => expect(request).toHaveBeenCalled());
});

it("a just-streamed reply gets its message id from the saved event and can be flagged", async () => {
  request.mockResolvedValueOnce(new Response([
    { type: "session", sessionId: "s1" }, { type: "meta", provider: "openai", model: "m" },
    { type: "chunk", text: "Fresh." }, { type: "saved", text: "Fresh.", messageId: "new1", canAskAgain: true },
  ].map((e) => JSON.stringify(e)).join("\n") + "\n"));
  renderChat([]);
  fireEvent.change(screen.getByLabelText("Ask about your sources"), { target: { value: "Hello?" } });
  fireEvent.submit(screen.getByLabelText("Ask about your sources").closest("form")!);
  fireEvent.click(await screen.findByRole("button", { name: "Flag" }));
  fireEvent.click(screen.getByRole("radio", { name: "Wrong paper cited" }));
  fireEvent.submit(screen.getByRole("group", { name: "What's wrong?" }).closest("form")!);
  await waitFor(() => expect(mocks.flag).toHaveBeenCalled());
  expect((mocks.flag.mock.calls[0][1] as FormData).get("messageId")).toBe("new1");
});

function openForm() {
  fireEvent.click(screen.getByRole("button", { name: "Flag" }));
  return screen.getByRole("group", { name: "What's wrong?" }).closest("form")!;
}

it("submits the reason and note, then shows the marker with Undo", async () => {
  renderChat([q, answer()]);
  const form = openForm();
  expect(screen.getAllByRole("radio")).toHaveLength(5);
  fireEvent.click(screen.getByRole("radio", { name: "No source for this claim" }));
  fireEvent.change(screen.getByLabelText(/note/i), { target: { value: "Check page 4" } });
  fireEvent.submit(form);
  await waitFor(() => expect(mocks.flag).toHaveBeenCalled());
  const data = mocks.flag.mock.calls[0][1] as FormData;
  expect(data.get("messageId")).toBe("m1");
  expect(data.get("reason")).toBe("NO_SOURCE");
  expect(data.get("note")).toBe("Check page 4");
  expect(await screen.findByText(/You flagged this: no source for this claim/)).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Flag" })).toBeNull();
});

it("says under the Flag button that flagged replies are kept", () => {
  renderChat([q, answer()]);
  openForm();
  expect(screen.getByText("Flagged replies are kept so Thales can learn from mistakes.")).toBeTruthy();
});

it("describes the Flag button by the note that flagged replies are kept", () => {
  renderChat([q, answer()]);
  openForm();
  const flag = screen.getByRole("button", { name: "Flag" });
  const ids = (flag.getAttribute("aria-describedby") ?? "").split(/\s+/).filter(Boolean);
  expect(ids.map((id) => document.getElementById(id)?.textContent)).toContain(
    "Flagged replies are kept so Thales can learn from mistakes.");
});

it("Undo unflags and brings Flag back", async () => {
  renderChat([q, flagged()]);
  expect(screen.getByText(/You flagged this: wrong paper cited/)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Undo" }));
  await waitFor(() => expect(mocks.unflag).toHaveBeenCalled());
  expect((mocks.unflag.mock.calls[0][1] as FormData).get("messageId")).toBe("m1");
  expect(await screen.findByRole("button", { name: "Flag" })).toBeTruthy();
});

it("Escape closes the form and returns focus to Flag", () => {
  renderChat([q, answer()]);
  const form = openForm();
  fireEvent.keyDown(form, { key: "Escape" });
  expect(screen.queryByRole("group", { name: "What's wrong?" })).toBeNull();
  expect(document.activeElement).toBe(screen.getByRole("button", { name: "Flag" }));
});

it("stops the note at 500 characters and shows a counter", () => {
  renderChat([q, answer()]);
  openForm();
  const note = screen.getByLabelText(/note/i) as HTMLTextAreaElement;
  expect(note.maxLength).toBe(500);
  fireEvent.change(note, { target: { value: "abc" } });
  expect(screen.getByText("3 / 500")).toBeTruthy();
});

it("renders a note as text, never HTML", () => {
  renderChat([q, flagged({ flag: { reason: "OTHER", note: "<b>bold</b>" } })]);
  expect(screen.getByText(/<b>bold<\/b>/)).toBeTruthy();
  expect(document.querySelector("b")).toBeNull();
});

it("hides Ask again when the reply cannot be asked again", () => {
  renderChat([q, flagged({ canAskAgain: false })]);
  expect(screen.queryByRole("button", { name: "Ask again, sticking to the papers" })).toBeNull();
});

it("fetches nothing on load, then shows the quote on the first click and sends nothing", async () => {
  request.mockResolvedValueOnce(json({ credits: 7, question: "What does Smith say?" }));
  renderChat([q, flagged()]);
  expect(request).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Ask again, sticking to the papers" }));
  expect(await screen.findByText("Ask again · up to 7 credits")).toBeTruthy();
  expect(request).toHaveBeenCalledTimes(1);
  expect(request.mock.calls[0][0]).toBe("/api/research/messages/quote");
  expect(JSON.parse(String(request.mock.calls[0][1]?.body))).toEqual({ projectId: "p1", sessionId: "s1", messageId: "m1" });
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  expect(screen.queryByText("Ask again · up to 7 credits")).toBeNull();
  expect(request).toHaveBeenCalledTimes(1);
});

it("Confirm sends the ask-again intent with the quoted credits and a labelled question", async () => {
  request.mockResolvedValueOnce(json({ credits: 7, question: "What does Smith say?" }));
  request.mockResolvedValueOnce(new Response([
    { type: "session", sessionId: "s1" }, { type: "meta", provider: "openai", model: "m" },
    { type: "chunk", text: "Better." }, { type: "saved", text: "Better.", messageId: "m9", canAskAgain: true },
  ].map((e) => JSON.stringify(e)).join("\n") + "\n"));
  renderChat([q, flagged()]);
  fireEvent.click(screen.getByRole("button", { name: "Ask again, sticking to the papers" }));
  fireEvent.click(await screen.findByRole("button", { name: "Confirm" }));
  await waitFor(() => expect(request).toHaveBeenCalledTimes(2));
  expect(request.mock.calls[1][0]).toBe("/api/research/messages");
  expect(JSON.parse(String(request.mock.calls[1][1]?.body))).toMatchObject({
    projectId: "p1", sessionId: "s1", intent: "ask-again", messageId: "m1", quotedCredits: 7,
  });
  expect(await screen.findByText("Better.")).toBeTruthy();
  expect(screen.getByText("Asked again")).toBeTruthy();
});

it("shows the new price when the server answers 409 with a quote", async () => {
  request.mockResolvedValueOnce(json({ credits: 7, question: "What does Smith say?" }));
  request.mockResolvedValueOnce(json({ message: "The price changed. Review it and confirm again.", quote: 9 }, 409));
  renderChat([q, flagged()]);
  fireEvent.click(screen.getByRole("button", { name: "Ask again, sticking to the papers" }));
  fireEvent.click(await screen.findByRole("button", { name: "Confirm" }));
  expect(await screen.findByText("Ask again · up to 9 credits")).toBeTruthy();
  expect(screen.getByRole("button", { name: "Confirm" })).toBeTruthy();
  expect(screen.getAllByRole("listitem", { name: "You" })).toHaveLength(1);
});

it("labels a re-asked question", () => {
  renderChat([{ ...q, askedAgain: true }, answer()]);
  expect(screen.getByText("Asked again")).toBeTruthy();
});

it("moves focus into the form on open, to Undo after flagging, and back to Flag after Undo", async () => {
  renderChat([q, answer()]);
  const form = openForm();
  expect(form.contains(document.activeElement)).toBe(true);
  fireEvent.click(screen.getByRole("radio", { name: "Something else" }));
  fireEvent.submit(form);
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("button", { name: "Undo" })));
  fireEvent.click(screen.getByRole("button", { name: "Undo" }));
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("button", { name: "Flag" })));
});

it("ignores a quote that arrives after Undo", async () => {
  let resolve!: (r: Response) => void;
  request.mockReturnValueOnce(new Promise<Response>((r) => { resolve = r; }));
  renderChat([q, flagged()]);
  fireEvent.click(screen.getByRole("button", { name: "Ask again, sticking to the papers" }));
  fireEvent.click(screen.getByRole("button", { name: "Undo" }));
  await screen.findByRole("button", { name: "Flag" });
  resolve(json({ credits: 7, question: "x" }));
  await new Promise((r) => setTimeout(r, 20));
  fireEvent.click(screen.getByRole("button", { name: "Flag" }));
  fireEvent.click(screen.getByRole("radio", { name: "Something else" }));
  fireEvent.submit(screen.getByRole("group", { name: "What's wrong?" }).closest("form")!);
  await screen.findByRole("button", { name: "Undo" });
  expect(screen.queryByText(/up to 7 credits/)).toBeNull();
});

it("shows no quote that arrives after the Answered-from line is gone", async () => {
  let resolve!: (r: Response) => void;
  request.mockReturnValueOnce(new Promise<Response>((r) => { resolve = r; }));
  const first = render(<ResearchChat projectId="p1" projectTitle="P" sourceCount={12} availableCount={12} sessionId="s1" initialTurns={[q, answer({ givenCount: 4 })]} />);
  fireEvent.click(screen.getByRole("button", { name: "Ask again using all" }));
  first.unmount();
  const second = render(<ResearchChat projectId="p1" projectTitle="P" sourceCount={12} availableCount={12} sessionId="s1" initialTurns={[q, answer({ givenCount: 12 })]} />);
  resolve(json({ credits: 7, question: "x" }));
  await new Promise((r) => setTimeout(r, 20));
  expect(screen.queryByText(/up to 7 credits/)).toBeNull();
  expect(screen.queryByRole("button", { name: "Confirm" })).toBeNull();
  second.unmount();
});

it("the Ask again using all trigger is a quiet underlined link-style button, not a bordered one", () => {
  renderWithCount([q, answer({ givenCount: 4 })]);
  const trigger = screen.getByRole("button", { name: "Ask again using all" });
  expect(trigger.className).toContain("underline");
  expect(trigger.className).toContain("min-h-11");
  expect(trigger.className).not.toContain("border");
});

it("keeps one live region from before the price exists, and describes Confirm by it", async () => {
  request.mockResolvedValueOnce(json({ credits: 7, question: "What does Smith say?" }));
  renderChat([q, flagged()]);
  const region = screen.getByRole("status");
  expect(region.textContent).toBe("");
  fireEvent.click(screen.getByRole("button", { name: "Ask again, sticking to the papers" }));
  const confirm = await screen.findByRole("button", { name: "Confirm" });
  expect(screen.getByRole("status")).toBe(region);
  expect(region.textContent).toBe("Ask again · up to 7 credits");
  expect(document.getElementById(confirm.getAttribute("aria-describedby")!)).toBe(region);
});

it("links the counter to the note", () => {
  renderChat([q, answer()]);
  openForm();
  const note = screen.getByLabelText(/note/i);
  expect(document.getElementById(note.getAttribute("aria-describedby")!)?.textContent).toBe("0 / 500");
});

async function quoteLands(credits: number) {
  request.mockResolvedValueOnce(json({ credits, question: "What does Smith say?" }));
  renderChat([q, flagged()]);
  fireEvent.click(screen.getByRole("button", { name: "Ask again, sticking to the papers" }));
  return screen.findByRole("button", { name: "Confirm" });
}

it("formats the quote with the app's number format and singular credit", async () => {
  await quoteLands(1);
  expect(screen.getByText("Ask again · up to 1 credit")).toBeTruthy();
  cleanup();
  request.mockReset();
  await quoteLands(1200);
  expect(screen.getByText("Ask again · up to 1,200 credits")).toBeTruthy();
});

it("announces the price in a polite status region", async () => {
  await quoteLands(7);
  const price = screen.getByText("Ask again · up to 7 credits");
  expect(price.closest("[role=status]")?.getAttribute("aria-live")).toBe("polite");
});

it("moves focus to Confirm when the quote lands and to Ask again after Cancel", async () => {
  const confirmButton = await quoteLands(7);
  await waitFor(() => expect(document.activeElement).toBe(confirmButton));
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("button", { name: "Ask again, sticking to the papers" })));
});

it("Cancel on the quote while a reply is streaming still returns focus to Ask again", async () => {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  request.mockResolvedValueOnce(json({ credits: 7, question: "What does Smith say?" }));
  request.mockImplementationOnce(async () => {
    await gate;
    return new Response(JSON.stringify({ type: "session", sessionId: "s1" }) + "\n");
  });
  renderChat([q, flagged()]);
  fireEvent.click(screen.getByRole("button", { name: "Ask again, sticking to the papers" }));
  await screen.findByRole("button", { name: "Confirm" });
  fireEvent.change(screen.getByLabelText("Ask about your sources"), { target: { value: "Next?" } });
  fireEvent.submit(screen.getByLabelText("Ask about your sources").closest("form")!);
  await waitFor(() => expect(screen.getByRole("button", { name: "Confirm" }).getAttribute("aria-disabled")).toBe("true"));
  // Button only styles :disabled, so the dimming has to come from aria-disabled.
  expect(screen.getByRole("button", { name: "Confirm" }).className).toContain("aria-disabled:opacity-50");
  expect(screen.getByRole("button", { name: "Confirm" }).className).toContain("aria-disabled:cursor-not-allowed");
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  const ask = screen.getByRole("button", { name: "Ask again, sticking to the papers" });
  // The trigger stays focusable (aria-disabled) while streaming, so focus lands straight away.
  expect(ask.getAttribute("aria-disabled")).toBe("true");
  await waitFor(() => expect(document.activeElement).toBe(ask));
  release();
  await waitFor(() => expect(request).toHaveBeenCalledTimes(2));
  expect(document.activeElement).toBe(ask);
});

it("does not pull focus to Confirm after a stream ends if the student moved on", async () => {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  let landQuote!: () => void;
  const quoteGate = new Promise<void>((resolve) => { landQuote = resolve; });
  request.mockImplementationOnce(async () => {
    await quoteGate;
    return json({ credits: 7, question: "What does Smith say?" });
  });
  request.mockImplementationOnce(async () => {
    await gate;
    return new Response(JSON.stringify({ type: "session", sessionId: "s1" }) + "\n");
  });
  renderChat([q, flagged()]);
  fireEvent.click(screen.getByRole("button", { name: "Ask again, sticking to the papers" }));
  const input = screen.getByLabelText("Ask about your sources");
  fireEvent.change(input, { target: { value: "Next?" } });
  fireEvent.submit(input.closest("form")!);
  await waitFor(() => expect(request).toHaveBeenCalledTimes(2));
  landQuote();
  // Confirm takes focus once, just after it appears. Moving on before that is
  // not what this tests, and on a slow machine it made the test fail.
  const confirm = await screen.findByRole("button", { name: "Confirm" });
  await waitFor(() => expect(document.activeElement).toBe(confirm));
  const undo = screen.getByRole("button", { name: "Undo" });
  undo.focus();
  release();
  await waitFor(() => expect(request).toHaveBeenCalledTimes(2));
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(document.activeElement).toBe(undo);
});

it("moves focus to Confirm when a 409 brings a new price", async () => {
  request.mockResolvedValueOnce(json({ credits: 7, question: "What does Smith say?" }));
  request.mockResolvedValueOnce(json({ message: "The price changed.", quote: 9 }, 409));
  renderChat([q, flagged()]);
  fireEvent.click(screen.getByRole("button", { name: "Ask again, sticking to the papers" }));
  fireEvent.click(await screen.findByRole("button", { name: "Confirm" }));
  await screen.findByText("Ask again · up to 9 credits");
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("button", { name: "Confirm" })));
});

// "Answered from N of M papers · Ask again using all"
function renderWithCount(turns: ResearchChatTurn[], availableCount = 12) {
  return render(<ResearchChat projectId="p1" projectTitle="P" sourceCount={availableCount} availableCount={availableCount} sessionId="s1" initialTurns={turns} />);
}
const lineText = "Answered from 4 of 12 papers ·";
const askAllName = "Ask again using all";
const papersCard = { kind: "papers", query: "x", filters: {}, results: [], pages: [], failedProviders: [] } satisfies NonNullable<ResearchChatTurn["card"]>;

it("shows the line when the reply was given 4 of 12 papers", () => {
  renderWithCount([q, answer({ givenCount: 4 })]);
  expect(screen.getByText(lineText)).toBeTruthy();
  expect(screen.getByRole("button", { name: askAllName })).toBeTruthy();
});

it("hides the line at 12 of 12, on cards, without a count, and when it cannot be asked again", () => {
  renderWithCount([q, answer({ givenCount: 12 }), q, answer({ messageId: "m2", givenCount: 4, card: papersCard }),
    q, answer({ messageId: "m3" }), q, answer({ messageId: "m4", givenCount: 4, canAskAgain: false }),
    q, answer({ messageId: "m5", givenCount: 4, provider: undefined })]);
  expect(screen.queryByRole("button", { name: askAllName })).toBeNull();
});

it("hides the line on an interrupted reply, where Continue is the action", () => {
  renderWithCount([q, answer({ givenCount: 4, interrupted: true })]);
  expect(screen.queryByRole("button", { name: askAllName })).toBeNull();
  expect(screen.queryByText(lineText)).toBeNull();
});

it("hides the line when the readable count is not known", () => {
  render(<ResearchChat projectId="p1" projectTitle="P" sourceCount={12} sessionId="s1" initialTurns={[q, answer({ givenCount: 4 })]} />);
  expect(screen.queryByRole("button", { name: askAllName })).toBeNull();
});

it("the first click fetches the all-papers quote and sends nothing else", async () => {
  request.mockResolvedValueOnce(json({ credits: 70, question: "What does Smith say?" }));
  renderWithCount([q, answer({ givenCount: 4 })]);
  expect(request).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: askAllName }));
  expect(await screen.findByText("Ask again using all · up to 70 credits")).toBeTruthy();
  expect(request).toHaveBeenCalledTimes(1);
  expect(request.mock.calls[0][0]).toBe("/api/research/messages/quote");
  expect(JSON.parse(String(request.mock.calls[0][1]?.body))).toEqual({ projectId: "p1", sessionId: "s1", messageId: "m1", mode: "all" });
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("button", { name: "Confirm" })));
});

it("Confirm sends ask-all with the quoted credits and labels the question", async () => {
  request.mockResolvedValueOnce(json({ credits: 70, question: "What does Smith say?" }));
  request.mockResolvedValueOnce(new Response([
    { type: "session", sessionId: "s1" }, { type: "meta", provider: "openai", model: "m" },
    { type: "chunk", text: "From all." },
    { type: "saved", text: "From all.", messageId: "m9", canAskAgain: true, givenCount: 12, availableCount: 12 },
  ].map((e) => JSON.stringify(e)).join("\n") + "\n"));
  renderWithCount([q, answer({ givenCount: 4 })]);
  fireEvent.click(screen.getByRole("button", { name: askAllName }));
  fireEvent.click(await screen.findByRole("button", { name: "Confirm" }));
  await waitFor(() => expect(request).toHaveBeenCalledTimes(2));
  expect(JSON.parse(String(request.mock.calls[1][1]?.body))).toMatchObject({
    projectId: "p1", sessionId: "s1", intent: "ask-all", messageId: "m1", quotedCredits: 70,
  });
  expect(await screen.findByText("From all.")).toBeTruthy();
  expect(screen.getByText("Asked again")).toBeTruthy();
  // The new reply was given all 12 papers, so it carries no line of its own.
  expect(screen.getAllByRole("button", { name: askAllName })).toHaveLength(1);
});

it("prices only the papers that fit, and says so, when not all of them do", async () => {
  request.mockResolvedValueOnce(json({ credits: 70, question: "What helps sleep?", givenCount: 7, availableCount: 12 }));
  renderWithCount([q, answer({ givenCount: 4 })]);
  fireEvent.click(screen.getByRole("button", { name: askAllName }));
  expect(await screen.findByText("Ask again using 7 of 12 papers · up to 70 credits")).toBeTruthy();
});

it("shows the server's message, with no price, when asking again using all is refused", async () => {
  const message = "This reply already used every paper that fits right now (7 of 12). Try again later, when all 12 can be sent.";
  request.mockResolvedValueOnce(json({ message }, 409));
  renderWithCount([q, answer({ givenCount: 4 })]);
  fireEvent.click(screen.getByRole("button", { name: askAllName }));
  expect((await screen.findByRole("alert")).textContent).toBe(message);
  expect(screen.queryByRole("button", { name: "Confirm" })).toBeNull();
  expect(request).toHaveBeenCalledTimes(1);
});

it("Cancel puts the line back and returns focus to Ask again using all", async () => {
  request.mockResolvedValueOnce(json({ credits: 70, question: "What does Smith say?" }));
  renderWithCount([q, answer({ givenCount: 4 })]);
  fireEvent.click(screen.getByRole("button", { name: askAllName }));
  fireEvent.click(await screen.findByRole("button", { name: "Cancel" }));
  expect(screen.getByText(lineText)).toBeTruthy();
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("button", { name: askAllName })));
  expect(request).toHaveBeenCalledTimes(1);
});

it("a 409 shows the new price and focuses Confirm", async () => {
  request.mockResolvedValueOnce(json({ credits: 70, question: "What does Smith say?" }));
  request.mockResolvedValueOnce(json({ message: "The price changed.", quote: 75 }, 409));
  renderWithCount([q, answer({ givenCount: 4 })]);
  fireEvent.click(screen.getByRole("button", { name: askAllName }));
  fireEvent.click(await screen.findByRole("button", { name: "Confirm" }));
  expect(await screen.findByText("Ask again using all · up to 75 credits")).toBeTruthy();
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("button", { name: "Confirm" })));
  expect(screen.getAllByRole("listitem", { name: "You" })).toHaveLength(1);
});

it("a just-streamed reply shows the line from the saved event, using its fresher count", async () => {
  request.mockResolvedValueOnce(new Response([
    { type: "session", sessionId: "s1" }, { type: "meta", provider: "openai", model: "m" },
    { type: "chunk", text: "Fresh." },
    { type: "saved", text: "Fresh.", messageId: "new1", canAskAgain: true, givenCount: 4, availableCount: 13 },
  ].map((e) => JSON.stringify(e)).join("\n") + "\n"));
  renderWithCount([]);
  fireEvent.change(screen.getByLabelText("Ask about your sources"), { target: { value: "Hello?" } });
  fireEvent.submit(screen.getByLabelText("Ask about your sources").closest("form")!);
  expect(await screen.findByText("Answered from 4 of 13 papers ·")).toBeTruthy();
  expect(screen.getByRole("button", { name: askAllName })).toBeTruthy();
});

it("disables Ask again using all while a reply is streaming", async () => {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  request.mockImplementationOnce(async () => {
    await gate;
    return new Response(JSON.stringify({ type: "session", sessionId: "s1" }) + "\n");
  });
  renderWithCount([q, answer({ givenCount: 4 })]);
  fireEvent.change(screen.getByLabelText("Ask about your sources"), { target: { value: "Next?" } });
  fireEvent.submit(screen.getByLabelText("Ask about your sources").closest("form")!);
  await waitFor(() => expect(screen.getByRole("button", { name: askAllName }).getAttribute("aria-disabled")).toBe("true"));
  const callsBefore = request.mock.calls.length;
  fireEvent.click(screen.getByRole("button", { name: askAllName }));
  expect(request.mock.calls.length).toBe(callsBefore);
  release();
  await waitFor(() => expect(request).toHaveBeenCalled());
});
