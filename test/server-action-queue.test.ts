// @vitest-environment jsdom

import Module, { createRequire } from "node:module";
import { afterAll, beforeEach, expect, it, vi } from "vitest";
import { replaceAddress, trackAction } from "@/src/ui/app/pending-actions";

// What the document page relies on in this version of Next:
// 1. A server action that is running holds up other server actions in the tab,
//    never a link to another page.
// 2. Telling the router about a new address while one runs drops its answer.
//
// This loads one of Next's own files, which an update may move or change. If it
// can't be loaded then, don't just delete this: check by hand in a browser that
// opening another tab of a document while its flashcards are being made still
// ends with "Flashcards generated and saved", and only then change this file.

const require = createRequire(import.meta.url);

/** Next's own queue, without the part that reads answers from the server: only its bundler can load that. */
function loadQueue() {
  const loader = Module as unknown as { _load: (name: string, ...rest: unknown[]) => unknown };
  const load = loader._load;
  loader._load = (name, ...rest) => (name === "react-server-dom-webpack/client" ? {} : load(name, ...rest));
  try {
    return require("next/dist/client/components/app-router-instance") as typeof import("next/dist/client/components/app-router-instance");
  } finally {
    loader._load = load;
  }
}

// Next makes one queue for each window, and refuses to make a second.
const queue = loadQueue().createMutableActionQueue({} as never);
const real = window.history.replaceState;
let ran: string[];
let answers: Array<() => void>;
const dispatch = (type: string, name: string) => queue.dispatch({ type, name } as never, vi.fn());
const settled = () => new Promise((resolve) => { setTimeout(resolve, 5); });

beforeEach(() => {
  ran = [];
  answers = [];
  queue.state = { page: "document", saved: "nothing" } as never;
  // The real one needs a whole router state. This keeps what matters here:
  // navigate and restore answer at once, a server action when the test says so.
  queue.action = ((state: object, payload: { type: string; name: string }) => {
    ran.push(payload.name);
    if (payload.type === "navigate") return { ...state, page: payload.name };
    if (payload.type === "restore") return { ...state, address: payload.name };
    return new Promise((resolve) => { answers.push(() => resolve({ ...state, saved: payload.name })); });
  }) as never;
  real.call(window.history, { __NA: true }, "", "/documents/doc");
  // As Next's app-router.js does: a call with its own mark is hidden from the router.
  window.history.replaceState = (data, unused, url) => {
    if (!data?.__NA) dispatch("restore", new URL(String(url), window.location.href).search);
    real.call(window.history, { __NA: true }, unused, url);
  };
});
afterAll(() => { window.history.replaceState = real; });

const openTab = (view: string) => (url: URL) => url.searchParams.set("view", view);

it("drops the answer of a running action, and starts the next one, when the router is told an address", async () => {
  dispatch("server-action", "cards");
  dispatch("server-action", "notes");
  window.history.replaceState(null, "", "/documents/doc?view=quiz");
  // Both run at the same time now.
  expect(ran).toEqual(["cards", "?view=quiz", "notes"]);
  answers[0]!();
  await settled();
  expect(queue.state).not.toMatchObject({ saved: "cards" });
  answers[1]!();
  await settled();
});

it("keeps that answer, and the order, when a tab is opened the way the page does it", async () => {
  const cards = trackAction(new Promise<void>((resolve) => {
    dispatch("server-action", "cards");
    const answer = answers[0]!;
    answers[0] = () => { answer(); resolve(); };
  }));
  dispatch("server-action", "notes");
  replaceAddress("view", openTab("quiz"));
  expect(window.location.search).toBe("?view=quiz");
  expect(ran).toEqual(["cards"]);

  answers[0]!();
  await cards;
  await vi.waitFor(() => expect(ran).toContain("notes"));
  expect(queue.state).toMatchObject({ saved: "cards" });
  answers[1]!();
  await settled();
  expect(queue.state).toMatchObject({ saved: "notes" });
});

it("tells the router the address once nothing runs", async () => {
  const cards = trackAction(new Promise<void>((resolve) => {
    dispatch("server-action", "cards");
    const answer = answers[0]!;
    answers[0] = () => { answer(); resolve(); };
  }));
  replaceAddress("view", openTab("original"));
  replaceAddress("view", openTab("quiz"));
  answers[0]!();
  await cards;
  await settled();
  expect(ran).toEqual(["cards", "?view=quiz"]);
  expect(queue.state).toMatchObject({ saved: "cards", address: "?view=quiz" });
});

it("runs a navigation at once while a server action runs, and another server action after it", async () => {

  dispatch("server-action", "part 1");
  dispatch("server-action", "save");
  expect(ran).toEqual(["part 1"]);
  answers[0]!();
  await vi.waitFor(() => expect(ran).toEqual(["part 1", "save"]));

  dispatch("navigate", "library");
  expect(ran).toEqual(["part 1", "save", "library"]);
  expect(queue.state).toMatchObject({ page: "library" });
  // The answer that comes after leaving doesn't put the old page back.
  answers[1]!();
  await new Promise((resolve) => { setTimeout(resolve); });
  expect(queue.state).toMatchObject({ page: "library" });
});
