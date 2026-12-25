// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

// A reply's unchecked pages are left out on screen, while it streams and when
// it is copied. The student's own words are never changed.

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), replace: vi.fn(), push: vi.fn() }),
  usePathname: () => "/library",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/src/features/auth/ui/sign-in-prompt", () => ({
  useSignInPrompt: () => ({ requireAuth: () => true, promptSignIn: vi.fn() }),
}));
vi.mock("@/src/features/usage/ui/usage-context", () => ({ useUsage: () => ({ applyUsage: vi.fn() }) }));

import { ResearchChat } from "@/src/features/research/ui/research-chat";
import { StudyPartnerMessageThread } from "@/src/features/study-partner/ui/study-partner-message-thread";
import { ChatWidget } from "@/src/features/study-partner/ui/widget/chat-widget";
import { continueResearchReply } from "@/src/features/research/domain/chat-reply";

const copied = vi.fn(async (text: string) => void text);
const request = vi.fn<typeof fetch>();

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal("fetch", request);
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: copied } });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const thread = (question: string, answer: string) => [
  { id: "u1", role: "USER" as const, content: question, createdAt: new Date(0) },
  { id: "a1", role: "ASSISTANT" as const, content: answer, createdAt: new Date(0), provider: "GROQ" },
];

it.each(["immersive", "default"] as const)("shows and copies a reply without unchecked pages (%s)", async (variant) => {
  const { container } = render(
    <StudyPartnerMessageThread variant={variant}
      messages={thread("What is on page 3 (p. 3)?", "Sleep fell (p. 3) and stress rose (PDF p. 6).")} />,
  );

  expect(screen.getByText("Sleep fell (p. 3) and stress rose.")).toBeTruthy();
  expect(container.textContent).toContain("What is on page 3 (p. 3)?");
  expect(container.textContent).not.toContain("PDF p. 6");
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Copy reply" })));
  expect(copied).toHaveBeenCalledWith("Sleep fell (p. 3) and stress rose.");
});

it("hides a half-written page while streaming, and shows it as written once finished", async () => {
  const messages = thread("Summarise it", "Sleep fell (p. 1");
  const { container, rerender } = render(<StudyPartnerMessageThread variant="immersive" streaming messages={messages} />);

  expect(container.textContent).toContain("Sleep fell");
  expect(container.textContent).not.toContain("(p");
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Copy reply" })));
  expect(copied).toHaveBeenLastCalledWith("Sleep fell");

  rerender(<StudyPartnerMessageThread variant="immersive" messages={messages} />);
  expect(screen.getByText("Sleep fell (p. 1")).toBeTruthy();
});

it("shows no endless typing dots for a finished reply that was only a page", () => {
  const messages = thread("Where is it?", "(p. 12)");
  const { rerender } = render(<StudyPartnerMessageThread variant="immersive" streaming messages={messages} />);
  expect(screen.getByRole("status", { name: "Thales is replying" })).toBeTruthy();

  rerender(<StudyPartnerMessageThread variant="immersive" messages={messages} />);
  expect(screen.queryByRole("status", { name: "Thales is replying" })).toBeNull();
  expect(screen.getByRole("button", { name: "Copy reply" })).toBeTruthy();
});

it("leaves a quiz offer's sentence as the app wrote it", () => {
  const messages = thread("Quiz me", "Make a quiz from Notes (page 2)?").map((message) =>
    message.role === "ASSISTANT"
      ? { ...message, quizOffer: { messageId: "a1", closed: "This offer has ended." } }
      : message);
  const { container } = render(<StudyPartnerMessageThread variant="immersive" messages={messages} />);
  expect(container.textContent).toContain("Notes (page 2)?");
});

it("does the same in the small window, as the reply arrives", async () => {
  let controller!: ReadableStreamDefaultController<Uint8Array>;
  const send = async (event: object) => act(async () => {
    controller.enqueue(new TextEncoder().encode(JSON.stringify(event) + "\n"));
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  request.mockImplementation(async (url) => String(url).includes("/widget")
    ? Response.json({
        sessionId: "s", documentId: null, documentTitle: null, messagePricing: null,
        messages: thread("Old question about p. 2", "Old answer (p. 2) (p. 8)."),
      })
    : new Response(new ReadableStream({ start(value) { controller = value; } })));
  render(<ChatWidget />);
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Open the study helper" })));
  expect(screen.getByText("Old answer (p. 2).")).toBeTruthy();

  fireEvent.change(screen.getByRole("textbox", { name: "Message Thales" }), { target: { value: "And page 4?" } });
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Send message" })));
  await send({ type: "chunk", text: "New answer (p. 4) then (p. 9" });
  expect(screen.getByText("New answer (p. 4) then")).toBeTruthy();
  await send({ type: "chunk", text: ") end." });
  expect(screen.getByText("New answer (p. 4) then end.")).toBeTruthy();
  await act(async () => controller.close());
  expect(screen.getByText("And page 4?")).toBeTruthy();
});

const sources = new Map([["s1", { id: "s1", label: "Okano 2019", title: "Sleep", family: "Okano", year: 2019 }]]);

it("strips project chat replies, keeping chips and the pages the question named", () => {
  render(<ResearchChat projectId="p" projectTitle="Papers" sourceCount={1} sources={sources} initialTurns={[
    { role: "user", text: "What is on p. 7?" },
    { role: "assistant", text: "Sleep fell [S1] (p. 7) and (p. 8).", sourceIds: ["s1"] },
    { role: "user", text: continueResearchReply },
    { role: "assistant", text: "Also this (p. 7) and that (p. 9).", sourceIds: ["s1"] },
  ]} />);

  const [first, second] = screen.getAllByRole("listitem", { name: "Thales" });
  expect(first.textContent).toContain("Okano 2019");
  expect(first.textContent).toContain("(p. 7) and.");
  expect(second.textContent).toBe("Also this (p. 7) and that.");
  expect(screen.getByText("What is on p. 7?")).toBeTruthy();
});

it("hides a half-written page in a project reply that is still arriving", async () => {
  let controller!: ReadableStreamDefaultController<Uint8Array>;
  request.mockResolvedValue(new Response(new ReadableStream({ start(value) { controller = value; } })));
  render(<ResearchChat projectId="p" projectTitle="Papers" sourceCount={1} />);
  fireEvent.change(screen.getByRole("textbox", { name: "Ask about your sources" }), { target: { value: "Summarise" } });
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Send (Ask)" })));
  const send = async (event: object) => act(async () => {
    controller.enqueue(new TextEncoder().encode(JSON.stringify(event) + "\n"));
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  await send({ type: "chunk", text: "Sleep fell (p. 1" });
  expect(screen.getByRole("listitem", { name: "Thales" }).textContent).toBe("Sleep fell");
  await send({ type: "chunk", text: "2) at night." });
  expect(screen.getByRole("listitem", { name: "Thales" }).textContent).toBe("Sleep fell at night.");
  await act(async () => controller.close());
});
