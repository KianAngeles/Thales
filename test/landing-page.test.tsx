// @vitest-environment jsdom

import { readFileSync } from "node:fs";
import type { ComponentProps } from "react";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/link", () => ({
  default: ({ prefetch, ...props }: ComponentProps<"a"> & { prefetch?: boolean }) => (
    <a data-prefetch={String(prefetch)} {...props} />
  ),
}));

import { CHAPTERS, chapterAt, mayStartByItself } from "@/src/features/landing/domain/chapters";
import { LandingPage } from "@/src/features/landing/ui/landing-page";

const parse = (html: string) => new DOMParser().parseFromString(html, "text/html");
const words = (node: Element | null) => (node?.textContent ?? "").replace(/\s+/g, " ").trim();

const design = parse(readFileSync("docs/brand/home-page/prototype.html", "utf8"));
const designScript = design.querySelector("script[data-dc-script]")!.textContent!;

const serverHtml = () => renderToString(<LandingPage />);
const serverPage = () => parse(serverHtml());

/** A drawing as a list of shapes, so only what it draws is compared. */
function shapes(svg: Element) {
  return [...svg.querySelectorAll("*")].map((shape) => {
    const attributes = [...shape.attributes]
      .filter(({ name, value }) => !["class", "style", "id"].includes(name) && `${name}=${value}` !== "stroke=none")
      .map(({ name, value }) => `${name}=${value.replace(/#[-\w]*glow/, "#glow").replace(/\d+\.\d+/g, (n) => String(Number(n)))}`);
    return [shape.tagName, ...attributes.sort()].join(" ");
  });
}

describe("the chapters", () => {
  it("are the design file's, to the letter", () => {
    const rows = [...designScript.matchAll(/\['([^']+)', ([\d.]+), ([\d.]+), '([^']+)'\]/g)];

    expect(rows).toHaveLength(6);
    expect(CHAPTERS.map(({ name, start, end, text }) => [name, start, end, text])).toEqual(
      rows.map(([, name, start, end, text]) => [name, Number(start), Number(end), text]),
    );
  });

  it.each([
    [0, null],
    [4.59, null],
    [4.6, "Library"],
    [8.69, "Library"],
    [8.7, "Flashcards"],
    [34.1, "Draft"],
    [34.2, null],
    [42, null],
  ])("at %s seconds the film is in %s", (seconds, name) => {
    expect(chapterAt(seconds)?.name ?? null).toBe(name);
  });

  it("let the film start by itself only on a wide screen, with motion and without data saving", () => {
    for (const wide of [true, false]) {
      for (const reduceMotion of [true, false]) {
        for (const saveData of [true, false]) {
          expect(mayStartByItself({ wide, reduceMotion, saveData })).toBe(wide && !reduceMotion && !saveData);
        }
      }
    }
  });
});

describe("the page, before any JavaScript", () => {
  it("has one h1, and no heading level is skipped", () => {
    const levels = [...serverPage().querySelectorAll("h1,h2,h3,h4,h5,h6")].map((h) => Number(h.tagName[1]));

    expect(levels.filter((level) => level === 1)).toHaveLength(1);
    expect(levels[0]).toBe(1);
    levels.forEach((level, index) => expect(level - (levels[index - 1] ?? 0)).toBeLessThanOrEqual(1));
  });

  it("starts with a skip link to the main part, and names its navs", () => {
    const page = serverPage();
    const skip = page.querySelector("a")!;

    expect(words(skip)).toBe("Skip to content");
    expect(page.querySelector(skip.getAttribute("href")!)?.tagName).toBe("MAIN");
    expect(page.querySelectorAll("main")).toHaveLength(1);
    expect([...page.querySelectorAll("nav")].map((nav) => nav.getAttribute("aria-label"))).toEqual(["Main", "Footer"]);
  });

  it("links where each name says, and downloads none of the app in advance", () => {
    const page = serverPage();
    const links = [...page.querySelectorAll("a")].slice(1).map((a) => [words(a), a.getAttribute("href")]);

    expect(links).toEqual([
      ["Thales", "/"],
      ["Features", "#features"],
      ["Questions", "#questions"],
      ["Sign in", "/login"],
      ["Open Thales", "/home"],
      ["Open Thales", "/home"],
      ["Open Thales", "/home"],
      ["Features", "#features"],
      ["The film", "#film"],
      ["Questions", "#questions"],
      ["Open Thales", "/home"],
      ["Sign in", "/login"],
      ["Privacy", "/privacy"],
      ["Terms", "/terms"],
      ["Report a problem", "mailto:thales@kianangeles.dev?subject=Problem%20in%20Thales"],
    ]);
    for (const id of ["features", "film", "questions"]) expect(page.querySelectorAll(`#${id}`)).toHaveLength(1);
    expect(page.querySelector("#film video")).not.toBeNull();
    for (const link of page.querySelectorAll('a[href^="/"]')) {
      expect(link.getAttribute("data-prefetch"), words(link)).toBe("false");
    }
  });

  it("says what the design says, in the same order", () => {
    const texts = (root: ParentNode) => [...root.querySelectorAll("h1,h2,h3,p,summary")].map(words);
    const page = serverPage();

    expect(texts(page)).toEqual(texts(design.querySelector("#top")!));
    expect(texts(page)).toHaveLength(29);
    for (const note of ["Free, by invite. 18 and over.", "Choose a part to jump to it.", "Made by a student, for students."]) {
      expect(words(page.body)).toContain(note);
    }
  });

  it("names the promises without a visible heading", () => {
    const promises = [...serverPage().querySelectorAll("section")].find((s) => words(s).includes("Ask your papers"))!;

    expect(promises.getAttribute("aria-label")).toBe("What Thales promises");
  });

  // Written out, because each is a claim checked against what Thales does. A
  // change to the design file alone, or to both, has to pass here too.
  it.each([
    ["the page", () => serverPage()],
    ["the design file", () => design],
  ])("claims only what Thales does, in %s", (_, read) => {
    const page = read();
    const promise = [...page.querySelectorAll("p")].find((p) => words(p).includes("And your writing stays yours"))!;
    const text = words(page.querySelector("main"));

    expect(words(promise)).toBe(
      "Ask your papers a question, and Thales finds the page for each citation itself. If it can’t find the page, it leaves it out. When a backup AI answers in Study Partner, it tells you. And your writing stays yours.",
    );
    expect([...promise.querySelectorAll("span")].map(words)).toEqual([
      "Ask your papers a question, and Thales finds the page for each citation itself.",
      "And your writing stays yours.",
    ]);
    expect(text).toContain("Ask about a document, or select a short passage and ask about just that. You can ask general questions too.");
    expect(text).toContain("Search published papers, save the ones you need, and ask one question across several of them.");
    expect(text).toContain(
      "You write the draft, with AI suggestions beside it if you want them, and each citation points back to its paper.",
    );
  });

  it.each([
    ["study-partner", "Ask about a document, or about a short passage you select."],
    ["research", "Search published papers, save them, and ask one question across several of them."],
  ])("claims the same in the %s chapter", (chapter, text) => {
    expect(CHAPTERS.find(({ id }) => id === chapter)?.text).toBe(text);
  });

  it("opens only the first question", () => {
    const questions = [...serverPage().querySelectorAll("#questions details")];

    expect(questions.map((question) => question.hasAttribute("open"))).toEqual([true, false, false, false]);
  });

  it("draws the six features and the scene as designed", () => {
    const page = serverPage();
    const drawings = [...page.querySelectorAll("#features svg")].map(shapes);

    expect(drawings).toHaveLength(6);
    expect(drawings).toEqual([...design.querySelectorAll("#features svg")].map(shapes));
    expect(shapes(page.querySelector("footer svg")!)).toEqual(shapes(design.querySelector("svg.scene")!));
  });

  it("keeps the scene small, the same every time, and out of the way", () => {
    const scene = serverPage().querySelector("footer svg")!;
    const gradient = scene.querySelector("radialGradient")!.id;

    expect(scene.outerHTML.length).toBeLessThan(40_000);
    expect(serverHtml()).toBe(serverHtml());
    expect(scene.getAttribute("aria-hidden")).toBe("true");
    expect(scene.querySelectorAll("a, button, [tabindex], title")).toHaveLength(0);
    expect(gradient).not.toBe("glow");
    expect(serverPage().querySelectorAll(`[id="${gradient}"]`)).toHaveLength(1);
    expect(scene.querySelector("ellipse")!.getAttribute("fill")).toBe(`url(#${gradient})`);
  });

  it("carries no style or script of its own, which the CSP would refuse", () => {
    expect(serverPage().querySelectorAll("style, script")).toHaveLength(0);
  });
});

describe("the page's styles", () => {
  const css = readFileSync("src/features/landing/ui/landing.module.css", "utf8");
  const app = readFileSync("app/globals.css", "utf8");

  it("stay dark by not using the app's switching colours", () => {
    const own = new Set([...css.matchAll(/^\s*(--[\w-]+):/gm)].map(([, name]) => name));
    const used = new Set([...css.matchAll(/var\((--[\w-]+)/g)].map(([, name]) => name));
    const switching = new Set([...app.matchAll(/^\s*(--[\w-]+): *(?:#|rgba)/gm)].map(([, name]) => name));

    expect(css).toMatch(/color-scheme: dark;/);
    expect(css).toMatch(/--brand-ribbon: #d6a96a;/);
    expect([...used].filter((name) => switching.has(name) && !own.has(name))).toEqual([]);
    expect([...used].filter((name) => !own.has(name)).sort()).toEqual(["--font-mono"]);
  });

  it("stop every movement for Reduce Motion, the system's and the app's", () => {
    const still = /\{\s*animation: none !important;\s*transition: none !important;\s*\}/.source;

    expect(css).toMatch(new RegExp(`@media \\(prefers-reduced-motion: reduce\\) \\{\\s*\\.page \\*\\s*${still}`));
    expect(css).toMatch(new RegExp(`:root\\[data-reduce-motion="true"\\] \\.page \\*\\s*${still}`));
  });

  it("give the chapters' texts one shared space, with no guessed height", () => {
    const rule = (name: string) => css.match(new RegExp(`^\\.${name} \\{([^}]*)\\}`, "m"))?.[1] ?? "";

    expect(rule("chapterTexts")).toMatch(/display: grid;/);
    expect(rule("chapterText")).toMatch(/grid-area: 1 \/ 1;/);
    for (const name of ["chapters", "chapterTexts", "chapterText"]) expect(rule(name)).not.toMatch(/(?<!line-)height: /);
    // The bar comes and goes under the mouse; a press on it belongs to the row.
    expect(rule("progress")).toMatch(/pointer-events: none;/);
  });

  it("hide only Features and Questions on a small screen, never Sign in", () => {
    const small = css.match(/@media \(max-width: 820px\) \{([\s\S]*?)\n\}/)![1];
    const hidden = [...small.matchAll(/\.(\w+) \{\s*display: none;/g)].map(([, name]) => name);
    const nav = serverPage().querySelector('nav[aria-label="Main"]')!;

    expect(hidden).toHaveLength(1);
    expect([...nav.querySelectorAll("a")].filter((a) => !a.className.includes(hidden[0])).map(words)).toEqual(["Sign in", "Open Thales"]);
    expect([...design.querySelectorAll("header nav a:not(.wide)")].map(words)).toEqual(["Sign in", "Open Thales"]);
    // At least 44 px both ways, whatever the text's width.
    const link = css.match(/^\.navLink \{([^}]*)\}/m)![1];
    expect(link).toMatch(/min-width: 44px;/);
    expect(link).toMatch(/min-height: 44px;/);
  });

  // Whether it fits on one line can only be seen in a browser.
  it("give the report line the whole width and room to wrap, as the design file does", () => {
    const row = serverPage().querySelector('footer a[href^="mailto:"]')!.parentElement!;
    const drawn = [...design.querySelectorAll<HTMLElement>("footer a")].find((a) => words(a) === "Report a problem")!.parentElement!;
    const rule = (name: string) => css.match(new RegExp(`^\\.${name} \\{([^}]*)\\}`, "m"))?.[1] ?? "";

    expect(row.className).toContain("reportRow");
    // Without this the line's own width holds the groups wider than a phone.
    expect(rule("groups")).toMatch(/min-width: 0;/);
    expect(drawn.parentElement!.style.minWidth).toMatch(/^0(px)?$/);
    expect(rule("reportRow")).toMatch(/grid-column: 1 \/ -1;/);
    expect(drawn.style.gridColumn.replace(/\s/g, "")).toBe("1/-1");
    expect(css).toMatch(/^\.report,\n\.reportLine \{[^}]*flex-wrap: wrap;/m);
    expect(drawn.style.flexWrap).toBe("wrap");
    expect(rule("copy")).toMatch(/min-height: 44px;/);
  });

  it("animate only transform, opacity and the thread's dash", () => {
    const frames = [...css.matchAll(/@keyframes \w+ \{((?:[^{}]*\{[^{}]*\})*)\s*\}/g)].map(([, body]) => body);
    const animated = frames.flatMap((body) => [...body.matchAll(/([\w-]+):/g)].map(([, property]) => property));

    expect(frames).toHaveLength(3);
    expect(animated.filter((p) => !["transform", "opacity", "stroke-dashoffset"].includes(p))).toEqual([]);
  });
});

describe("the film", () => {
  type Refusal = Error | null;
  let film: HTMLVideoElement;
  let refusal: Refusal;
  let see: (ratio: number) => void;
  let watcher: { thresholds: unknown; watching: Set<Element>; disconnected: boolean };
  let conditions: string[];
  let settings: EventTarget;
  let unmount: () => void;
  let unhandled: unknown[];
  const note = (error: unknown) => { unhandled.push(error); };

  const state = { paused: true, readyState: 0, currentTime: 0, muted: false, error: null as MediaError | null };
  const play = vi.fn();
  const pause = vi.fn();
  const load = vi.fn();
  const scrollIntoView = vi.fn();
  /** What the element does itself: changes, then says so. */
  const says = (event: string) => act(async () => { film.dispatchEvent(new Event(event)); });

  beforeEach(() => {
    Object.assign(state, { paused: true, readyState: 0, currentTime: 0, muted: false, error: null });
    refusal = null;
    conditions = [];
    settings = new EventTarget();
    HTMLElement.prototype.scrollIntoView = scrollIntoView;
    unhandled = [];
    process.on("unhandledRejection", note);
    play.mockImplementation(async () => {
      if (refusal) throw refusal;
      state.paused = false;
      film.dispatchEvent(new Event("play"));
    });
    pause.mockImplementation(() => {
      if (state.paused) return;
      state.paused = true;
      film.dispatchEvent(new Event("pause"));
    });
    load.mockImplementation(() => Object.assign(state, { paused: true, readyState: 0, currentTime: 0, error: null }));
    vi.stubGlobal("matchMedia", (query: string) => ({
      get matches() { return conditions.includes(query); },
      addEventListener: (type: string, listener: () => void) => settings.addEventListener(`${type} ${query}`, listener),
      removeEventListener: (type: string, listener: () => void) => settings.removeEventListener(`${type} ${query}`, listener),
    }));
    vi.stubGlobal("IntersectionObserver", class {
      own = { thresholds: undefined as unknown, watching: new Set<Element>(), disconnected: false };
      constructor(callback: IntersectionObserverCallback, options?: IntersectionObserverInit) {
        this.own.thresholds = options?.threshold;
        watcher = this.own;
        // Like the real one, silent about anything it wasn't asked to watch.
        see = (intersectionRatio) => {
          if (!this.own.watching.has(film)) return;
          callback(
            [{ intersectionRatio, isIntersecting: intersectionRatio > 0 } as IntersectionObserverEntry],
            this as unknown as IntersectionObserver,
          );
        };
      }
      observe(element: Element) { this.own.watching.add(element); }
      disconnect() { this.own.watching.clear(); this.own.disconnected = true; }
    });
    // jsdom has no `error`.
    Object.defineProperty(HTMLMediaElement.prototype, "error", { configurable: true, get: () => state.error });
    for (const key of ["paused", "readyState", "currentTime"] as const) {
      vi.spyOn(HTMLMediaElement.prototype, key, "get").mockImplementation(() => state[key]);
    }
    vi.spyOn(HTMLMediaElement.prototype, "currentTime", "set").mockImplementation((at) => { state.currentTime = at; });
    vi.spyOn(HTMLMediaElement.prototype, "muted", "get").mockImplementation(() => state.muted);
    vi.spyOn(HTMLMediaElement.prototype, "muted", "set").mockImplementation((muted) => {
      const changed = state.muted !== muted;
      state.muted = muted;
      if (changed) film?.dispatchEvent(new Event("volumechange"));
    });
    vi.spyOn(HTMLMediaElement.prototype, "play").mockImplementation(play);
    vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(pause);
    vi.spyOn(HTMLMediaElement.prototype, "load").mockImplementation(load);
  });
  afterEach(async () => {
    await new Promise((resolve) => setTimeout(resolve));
    process.off("unhandledRejection", note);
    cleanup();
    vi.unstubAllGlobals();
    delete document.documentElement.dataset.reduceMotion;
    Reflect.deleteProperty(navigator, "connection");
    Reflect.deleteProperty(HTMLMediaElement.prototype, "error");
    Reflect.deleteProperty(HTMLElement.prototype, "scrollIntoView");
    document.body.replaceChildren();
    expect(unhandled).toEqual([]);
  });

  /** The server's page, then React taking it over, as in a real visit. */
  function open() {
    const container = document.createElement("div");
    container.innerHTML = serverHtml();
    document.body.append(container);
    film = container.querySelector("video")!;
    unmount = render(<LandingPage />, { container, hydrate: true }).unmount;
  }
  /** On a phone, so nothing starts by itself, with this much of the film on screen. */
  async function openOnPhone(ratio: number) {
    conditions.push("(max-width: 980px)");
    open();
    await scrollTo(ratio);
  }
  const connection = () => {
    const value = Object.assign(new EventTarget(), { saveData: false });
    Object.defineProperty(navigator, "connection", { configurable: true, value });
    return value;
  };
  const scrollTo = (ratio: number) => act(async () => see(ratio));
  const button = (name: string) => screen.getByRole("button", { name });
  const press = (name: string | RegExp) => act(async () => { fireEvent.click(screen.getByRole("button", { name })); });
  const chapters = () => within(screen.getByRole("list", { name: "Chapters of the film" })).getAllByRole("button");
  const current = () => chapters().filter((c) => c.hasAttribute("aria-current"));
  const reach = async (seconds: number) => { state.currentTime = seconds; await says("timeupdate"); };

  it("waits as a still image and downloads nothing", () => {
    open();

    expect(film.getAttribute("src")).toBe("/film/thales-film-v1.mp4");
    expect(film.getAttribute("poster")).toBe("/film/thales-film-v1.jpg");
    expect(film.getAttribute("preload")).toBe("none");
    expect(film.hasAttribute("playsinline")).toBe(true);
    expect(film.hasAttribute("loop")).toBe(true);
    expect(film.hasAttribute("autoplay")).toBe(false);
    expect(film.getAttribute("aria-label")).toBe(design.querySelector("video")!.getAttribute("aria-label"));
    expect(film.getAttribute("aria-label")).toMatch(/42 seconds, music only/);
    expect(button("Play")).toBeTruthy();
    expect(button("Sound on")).toBeTruthy();
    expect(current()).toEqual([]);
  });

  // The server's HTML can't carry `muted`: React leaves it out.
  it("is silent before anything can start it, and React has no complaint", () => {
    const complaints = vi.spyOn(console, "error").mockImplementation(() => {});
    open();
    expect(complaints).not.toHaveBeenCalled();

    expect(state.muted).toBe(true);
    expect(play).not.toHaveBeenCalled();
  });

  it("watches the film for coming on screen, by half and at all, until the page closes", () => {
    open();
    expect([...watcher.watching]).toEqual([film]);
    expect(watcher.thresholds).toEqual([0, 0.5]);

    unmount();
    expect(watcher.disconnected).toBe(true);
  });

  it("starts once half of it is on screen, and rests while it's away", async () => {
    open();
    await scrollTo(0.49);
    expect(play).not.toHaveBeenCalled();

    await scrollTo(0.5);
    expect(play).toHaveBeenCalledOnce();
    expect(state.muted).toBe(true);
    expect(button("Pause")).toBeTruthy();

    await scrollTo(0.2);
    expect(state.paused).toBe(false);
    await scrollTo(0);
    expect(state.paused).toBe(true);
    expect(button("Play")).toBeTruthy();

    await scrollTo(1);
    expect(state.paused).toBe(false);
  });

  it("stays paused after the visitor paused it", async () => {
    open();
    await scrollTo(1);
    await press("Pause");
    expect(state.paused).toBe(true);

    await scrollTo(0);
    await scrollTo(1);

    expect(play).toHaveBeenCalledOnce();
    expect(button("Play")).toBeTruthy();
  });

  it.each([
    ["on a phone", () => conditions.push("(max-width: 980px)")],
    ["with the system's Reduce Motion", () => conditions.push("(prefers-reduced-motion: reduce)")],
    ["with the app's Reduce Motion", () => { document.documentElement.dataset.reduceMotion = "true"; }],
    ["when the system saves data", () => conditions.push("(prefers-reduced-data: reduce)")],
    ["when the browser saves data", () => { connection().saveData = true; }],
  ])("waits for Play %s, then pauses and returns like anywhere else", async (_, set) => {
    set();
    open();
    await scrollTo(1);
    expect(play).not.toHaveBeenCalled();

    await press("Play");
    expect(state.paused).toBe(false);
    await scrollTo(0);
    expect(state.paused).toBe(true);
    await scrollTo(1);
    expect(state.paused).toBe(false);
  });

  const reduceMotion = "(prefers-reduced-motion: reduce)";
  const saveData = "(prefers-reduced-data: reduce)";
  const turnOn = (query: string) => { conditions.push(query); settings.dispatchEvent(new Event(`change ${query}`)); };
  const quieter: [string, () => () => void][] = [
    ["the system's Reduce Motion", () => () => turnOn(reduceMotion)],
    ["the app's Reduce Motion", () => () => { document.documentElement.dataset.reduceMotion = "true"; }],
    ["the system's data saving", () => () => turnOn(saveData)],
    ["the browser's data saving", () => {
      const own = connection();
      return () => { own.saveData = true; own.dispatchEvent(new Event("change")); };
    }],
  ];

  it.each(quieter)("a film the page started pauses when %s is turned on", async (_, prepare) => {
    const turnItOn = prepare();
    open();
    await scrollTo(1);
    expect(state.paused).toBe(false);

    await act(async () => turnItOn());
    expect(state.paused).toBe(true);
    await scrollTo(0);
    await scrollTo(1);
    expect(state.paused).toBe(true);
    expect(button("Play")).toBeTruthy();
  });

  it.each(quieter)("a film the page started doesn't go on by itself when %s came on while it was away", async (_, prepare) => {
    const turnItOn = prepare();
    open();
    await scrollTo(1);
    await scrollTo(0);
    await act(async () => turnItOn());
    await scrollTo(1);

    expect(state.paused).toBe(true);
  });

  it.each(["Play", "Sound on", /^Quizzes/])("a film the visitor asked for with %s is left alone", async (name) => {
    open();
    await scrollTo(1);
    if (name === "Play") await press("Pause");
    await press(name);
    await act(async () => turnOn(reduceMotion));
    expect(state.paused).toBe(false);

    await scrollTo(0);
    await scrollTo(1);
    expect(state.paused).toBe(false);
  });

  it("stops listening when the page closes", async () => {
    open();
    await scrollTo(1);
    unmount();
    turnOn(reduceMotion);

    expect(pause).not.toHaveBeenCalled();
  });

  it("follows the film's real state, not the last press", async () => {
    open();
    state.paused = false;
    await says("play");
    expect(button("Pause")).toBeTruthy();
    state.paused = true;
    await says("pause");
    expect(button("Play")).toBeTruthy();
  });

  it("turns the sound on and plays, and off without starting anything", async () => {
    await openOnPhone(1);
    await press("Sound on");
    expect(state).toMatchObject({ muted: false, paused: false });

    await press("Pause");
    await press("Sound off");
    expect(state).toMatchObject({ muted: true, paused: true });
    expect(button("Sound on")).toBeTruthy();
  });

  it("keeps saying Play when the browser refuses to start it", async () => {
    refusal = new DOMException("no", "NotAllowedError");
    open();
    await scrollTo(1);
    await press("Play");
    await press(/^Library/);

    expect(play).toHaveBeenCalledTimes(3);
    expect(button("Play")).toBeTruthy();
  });

  it("keeps the still image and says Play when it can't load, and tries again when asked", async () => {
    open();
    await press("Play");
    // A failed film still counts as not paused.
    state.error = { code: 4 } as MediaError;
    await says("error");
    expect(button("Play")).toBeTruthy();

    await press("Play");
    expect(load).toHaveBeenCalledOnce();
    expect(play).toHaveBeenCalledTimes(2);
  });

  it("jumps to a chapter and plays from there", async () => {
    await openOnPhone(1);
    state.readyState = 4;
    await press(/^Quizzes/);

    expect(state.currentTime).toBeCloseTo(14.6, 0);
    expect(chapterAt(state.currentTime)?.name).toBe("Quizzes");
    expect(state.paused).toBe(false);
  });

  it("jumps to a chapter chosen before the film has loaded, once it can", async () => {
    await openOnPhone(1);
    await press(/^Research/);
    expect(state.paused).toBe(false);
    expect(words(current()[0])).toContain("Research");

    // Nothing the film says meanwhile moves the list.
    await says("timeupdate");
    expect(words(current()[0])).toContain("Research");
    expect(state.currentTime).toBe(0);

    state.readyState = 1;
    await says("loadedmetadata");
    expect(chapterAt(state.currentTime)?.name).toBe("Research");
    await reach(29.3);
    expect(words(current()[0])).toContain("Draft");
  });

  it.each([
    ["smoothly", () => {}, "smooth"],
    ["at once with the system's Reduce Motion", () => conditions.push(reduceMotion), "auto"],
    ["at once with the app's", () => { document.documentElement.dataset.reduceMotion = "true"; }, "auto"],
  ])("comes into view %s when a chapter is chosen with less than half of it showing", async (_, set, behavior) => {
    set();
    await openOnPhone(0.49);
    const quizzes = screen.getByRole("button", { name: /^Quizzes/ });
    quizzes.focus();
    await press(/^Quizzes/);

    expect(scrollIntoView).toHaveBeenCalledExactlyOnceWith({ behavior, block: "start" });
    expect(scrollIntoView.mock.contexts[0]).toBe(document.getElementById("film"));
    expect(state.paused).toBe(false);
    expect(document.activeElement).toBe(quizzes);
  });

  it("leaves the page where it is when half of it is showing", async () => {
    await openOnPhone(0.5);
    await press(/^Quizzes/);

    expect(scrollIntoView).not.toHaveBeenCalled();
  });

  it("never plays out of sight: a chapter chosen from there starts on arrival, or waits", async () => {
    await openOnPhone(1);
    await press("Sound on");
    await press("Pause");
    await scrollTo(0);
    await press(/^Quizzes/);
    expect(scrollIntoView).toHaveBeenCalledOnce();
    // Scrolled away again before it arrived: the film never came on screen.
    expect(state.paused).toBe(true);

    await scrollTo(0.5);
    expect(state.paused).toBe(false);
    await scrollTo(0);
    expect(state.paused).toBe(true);
  });

  it.each(["Play", "Sound on"])("never plays out of sight with %s: it comes into view first", async (name) => {
    await openOnPhone(0);
    await press(name);
    expect(scrollIntoView).toHaveBeenCalledExactlyOnceWith({ behavior: "smooth", block: "start" });
    expect(state.paused).toBe(true);

    await scrollTo(1);
    expect(state).toMatchObject({ paused: false, muted: name === "Play" });
  });

  it("stays put for Pause and Sound off", async () => {
    await openOnPhone(1);
    await press("Sound on");
    await scrollTo(0.2);
    await press("Sound off");
    await press("Pause");
    await scrollTo(0);
    expect(state).toMatchObject({ paused: true, muted: true });

    expect(scrollIntoView).not.toHaveBeenCalled();
  });

  it("goes to the chapter chosen last, not to one that was waiting", async () => {
    await openOnPhone(1);
    await press(/^Research/);
    // Its length is known, but it hasn't said so yet.
    state.readyState = 1;
    await press(/^Quizzes/);
    await says("loadedmetadata");

    expect(chapterAt(state.currentTime)?.name).toBe("Quizzes");
  });

  it("goes on from where it failed, or from the chapter that was waiting", async () => {
    await openOnPhone(1);
    await press("Play");
    const failAndRetry = async (retry: string | RegExp) => {
      state.error = { code: 2 } as MediaError;
      await says("error");
      await press(retry);
    };
    Object.assign(state, { readyState: 4, currentTime: 12 });
    await failAndRetry("Play");
    state.readyState = 1;
    await says("loadedmetadata");
    expect(state.currentTime).toBe(12);

    await failAndRetry(/^Research/);
    await failAndRetry("Play");
    state.readyState = 1;
    await says("loadedmetadata");
    expect(chapterAt(state.currentTime)?.name).toBe("Research");
  });

  it("shows the current chapter's text in its own space, and never touches the rows", async () => {
    const names = ["Library0:04", "Flashcards0:08", "Quizzes0:14", "Study Partner0:20", "Research0:25", "Draft0:29"];
    await openOnPhone(1);
    const rows = chapters();
    const texts = CHAPTERS.map(({ text }) => screen.getByText(text, { ignore: "p" }));
    const shown = () => texts.filter((text) => getComputedStyle(text).visibility !== "hidden").map(words);
    const list = screen.getByRole("list", { name: "Chapters of the film" });

    // All six are always there, in one place, so the longest sets its height.
    expect(new Set(texts.map((text) => text.parentElement)).size).toBe(1);
    expect(texts[0].parentElement!.children).toHaveLength(6);
    expect(list.contains(texts[0])).toBe(false);
    expect(document.querySelectorAll("main [aria-live], main [role=status]")).toHaveLength(0);

    for (const seconds of [0, 4.7, 8.8, 14.7, 20.6, 25.7, 29.3, 35]) {
      await reach(seconds);
      const chapter = chapterAt(seconds);

      expect(chapters()).toEqual(rows);
      expect(rows.map(words)).toEqual(names);
      expect(shown()).toEqual(chapter ? [chapter.text] : []);
      // What each row is described by: only the current one, by the text on show.
      expect(rows.map((row) => row.getAttribute("aria-describedby")).map((id) => id && words(document.getElementById(id)))).toEqual(
        CHAPTERS.map(({ id, text }) => (id === chapter?.id ? text : null)),
      );
      expect(rows.map((row) => row.getAttribute("aria-current"))).toEqual(
        CHAPTERS.map(({ id }) => (id === chapter?.id ? "true" : null)),
      );
    }
  });

  it("shows the current chapter's progress on its row", async () => {
    await openOnPhone(1);
    await reach(8.7);
    await reach(11.65);
    const bars = document.querySelectorAll<HTMLElement>("[data-progress]");

    expect(bars).toHaveLength(1);
    expect(current()[0].contains(bars[0])).toBe(true);
    expect(bars[0].getAttribute("aria-hidden")).toBe("true");
    expect(Number(bars[0].style.transform.match(/^scaleX\((.*)\)$/)![1])).toBeCloseTo(0.5);

    await reach(35);
    expect(document.querySelectorAll("[data-progress]")).toHaveLength(0);
  });
});
