// @vitest-environment jsdom

import Module, { createRequire } from "node:module";
import { expect, it, vi } from "vitest";

// What "Regenerate everything" relies on in this version of Next: a part that is
// running holds up other server actions in the tab, never a link to another page.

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

it("runs a navigation at once while a server action runs, and another server action after it", async () => {
  const queue = loadQueue().createMutableActionQueue({ page: "document" } as never);
  const ran: string[] = [];
  const answers: Array<() => void> = [];
  queue.action = ((state: object, payload: { type: string; name: string }) => {
    ran.push(payload.name);
    return payload.type === "navigate" ? { ...state, page: payload.name } : new Promise((resolve) => { answers.push(() => resolve(state)); });
  }) as never;
  const dispatch = (type: string, name: string) => queue.dispatch({ type, name } as never, vi.fn());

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
