// @vitest-environment jsdom

import Module, { createRequire } from "node:module";
import { startTransition, Suspense, use, useLayoutEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

// Each part of "Regenerate everything" must be on screen before the next is
// sent. Next holds the page back while a server action runs, so this uses Next's
// own queue and router state, and React's own scheduler: no `act`, which would
// draw what a browser doesn't. If Next's files can't be loaded after an update,
// check by hand that the new summary shows while the flashcards are being made.

const mocks = vi.hoisted(() => ({ check: vi.fn(), part: vi.fn(), refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: mocks.refresh }) }));
vi.mock("@/src/features/documents/actions/regenerate", () => ({ checkRegenerateAction: mocks.check, regeneratePartAction: mocks.part }));

import { useRegenerateAll, type RegenerateAll } from "@/src/features/documents/ui/detail/use-regenerate-all";
import { replaceAddress } from "@/src/ui/app/pending-actions";

const require = createRequire(import.meta.url);

/** Next's files, without the part that reads answers from the server: only its bundler can load that. */
function loadNext() {
  const loader = Module as unknown as { _load: (name: string, ...rest: unknown[]) => unknown };
  const load = loader._load;
  loader._load = (name, ...rest) => (name === "react-server-dom-webpack/client" ? {} : load(name, ...rest));
  try {
    return {
      ...(require("next/dist/client/components/app-router-instance") as typeof import("next/dist/client/components/app-router-instance")),
      ...(require("next/dist/client/components/use-action-queue") as typeof import("next/dist/client/components/use-action-queue")),
    };
  } finally {
    loader._load = load;
  }
}

type State = { address: string; content: Promise<string> };
type Payload = { type: string; name?: string; resolve?: (value: unknown) => void };

const next = loadNext();
const queue = next.createMutableActionQueue({} as never);
const PARTS = ["summary", "flashcards", "quiz"] as const;
const STEPS = ["1 of 3: summary", "2 of 3: flashcards", "3 of 3: quiz"];

/** What the server has saved. A new page shows this. */
let saved: string;
/** What was on screen when each part was sent, and the step beside it. */
let sent: string[];
let steps: string[];
let answers: Array<(value?: object) => void>;
/** Gives the page the server sends for a refresh. */
let pages: Array<() => void>;
let holdPages: boolean;
let run: RegenerateAll;
let root: Root;
const box = document.body.appendChild(document.createElement("div"));
const shown = () => box.querySelector("main")!.textContent;
const step = () => box.querySelector("output")!.textContent;
const pause = (ms = 60) => new Promise((resolve) => { setTimeout(resolve, ms); });

/** The page, whose content comes after its frame, as in Next's layout-router. */
function Page({ content }: { content: Promise<string> }) {
  const current = useRegenerateAll("doc", { summary: 500, flashcards: 300, quiz: 490 });
  useLayoutEffect(() => { run = current; });
  return <><output>{current.progress ?? current.report?.text}</output><main>{use(content)}</main></>;
}
function App() {
  const state = next.useActionQueue(queue) as unknown as State;
  return <Suspense fallback={<main>Loading</main>}><Page content={state.content} /></Suspense>;
}

function newPage() {
  const text = saved;
  return new Promise<string>((resolve) => {
    if (holdPages) pages.push(() => resolve(text));
    else setTimeout(() => resolve(text), 20);
  });
}

beforeEach(async () => {
  saved = "old";
  sent = [];
  steps = [];
  answers = [];
  pages = [];
  holdPages = false;
  const content = Promise.resolve("old");
  queue.state = { address: "", content, debugInfo: null } as never;
  // The real one needs a whole router state. As there: refresh and restore answer
  // at once, with content that comes later or the content there is. An action
  // answers its caller first, then brings the new page.
  queue.action = ((state: State, payload: Payload) => {
    if (payload.type === "refresh") return { ...state, content: newPage() };
    if (payload.type === "restore") return { ...state, address: payload.name };
    return new Promise((resolve) => {
      answers.push((value = { status: "done" }) => {
        saved = `new ${payload.name}`;
        payload.resolve!(value);
        resolve({ ...state, content: newPage() });
      });
    });
  }) as never;
  mocks.refresh.mockReset().mockImplementation(() => next.publicAppRouterInstance.refresh());
  mocks.check.mockReset().mockResolvedValue({ status: "ready" });
  // As Next's sequential-call-server.js sends one.
  mocks.part.mockReset().mockImplementation(({ part }) => new Promise((resolve) => {
    sent.push(shown()!);
    steps.push(step()!);
    startTransition(() => next.dispatchAppRouterAction({ type: "server-action", name: part, resolve } as never));
  }));
  const write = Object.getPrototypeOf(window.history).replaceState.bind(window.history);
  write({ __NA: true }, "", "/documents/doc");
  window.history.replaceState = (data, unused, url) => {
    if (!data?.__NA) next.dispatchAppRouterAction({ type: "restore", name: new URL(String(url), window.location.href).search } as never);
    write({ __NA: true }, unused, url);
  };
  root = createRoot(box);
  root.render(<App />);
  await vi.waitFor(() => expect(shown()).toBe("old"));
});
afterEach(async () => {
  root.unmount();
  for (const answer of answers) answer();
  for (const page of pages) page();
  vi.restoreAllMocks();
  vi.useRealTimers();
  await pause(5);
});

const isSent = (count: number) => vi.waitFor(() => expect(answers).toHaveLength(count));

it("draws the page with each new part before the next is sent", async () => {
  void run.start();
  for (const [index] of PARTS.entries()) {
    await isSent(index + 1);
    await vi.waitFor(() => expect(step()).toBe(STEPS[index]));
    answers[index]!();
  }
  await vi.waitFor(() => expect(shown()).toBe("new quiz"));

  expect(sent).toEqual(["old", "new summary", "new flashcards"]);
  await vi.waitFor(() => expect(step()).toBe("Your new summary, flashcards and quiz are ready."));
});

it("keeps saying the step that ended, and sends nothing, until the page is drawn", async () => {
  holdPages = true;
  void run.start();
  await isSent(1);
  answers[0]!();
  await pause();
  expect(answers).toHaveLength(1);
  expect(step()).toBe(STEPS[0]);
  expect(shown()).toBe("old");
  for (const page of pages.splice(0)) page();
  await isSent(2);
  expect(sent).toEqual(["old", "new summary"]);
});

it("draws it too when a tab was opened during the part, and one while the page is on its way", async () => {
  holdPages = true;
  void run.start();
  await isSent(1);
  replaceAddress("view", (url) => url.searchParams.set("view", "quiz"));
  answers[0]!();
  await pause();
  replaceAddress("view", (url) => url.searchParams.set("view", "original"));
  await pause();
  // Never the loading screen, which would take the PDF and typed text away.
  expect(answers).toHaveLength(1);
  expect(shown()).toBe("old");
  for (const page of pages.splice(0)) page();
  await isSent(2);
  expect(sent).toEqual(["old", "new summary"]);
  expect(window.location.search).toBe("?view=original");
  expect(queue.state).toMatchObject({ address: "?view=original" });
});

it("goes on after 10 seconds when the page doesn't come", async () => {
  holdPages = true;
  const timer = vi.spyOn(globalThis, "setTimeout");
  void run.start();
  await isSent(1);
  answers[0]!();
  await vi.waitFor(() => expect(timer.mock.calls.filter(([, ms]) => ms === 10_000)).toHaveLength(1));
  expect(answers).toHaveLength(1);
  (timer.mock.calls.find(([, ms]) => ms === 10_000)![0] as () => void)();
  await isSent(2);
});

it.each(["the page going away", "a link"])("sends no other part after %s while it waits", async (how) => {
  holdPages = true;
  void run.start();
  await isSent(1);
  answers[0]!();
  await pause();
  if (how === "a link") {
    const link = document.body.appendChild(document.createElement("a"));
    link.href = "/library";
    link.addEventListener("click", (event) => event.preventDefault());
    link.click();
    link.remove();
  } else {
    root.unmount();
  }
  for (const page of pages.splice(0)) page();
  await pause();
  expect(answers).toHaveLength(1);
  if (how === "a link") expect(step()).toBe("Your new summary is ready. The flashcards and quiz weren't started.");
});

it("doesn't wait when no other part will be sent", async () => {
  holdPages = true;
  void run.start();
  await isSent(1);
  answers[0]!({ status: "limit", message: "Come back later." });
  await vi.waitFor(() => expect(step()).toBe("Come back later. The summary, flashcards and quiz were skipped."));
  expect(answers).toHaveLength(1);
});
