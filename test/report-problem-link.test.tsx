// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { reportLink } from "@/src/features/support/domain/report-link";
import { ReportProblemLink } from "@/src/features/support/ui/report-problem-link";

// Outside the app, or signed out: the address. The form is in test/report-form.test.tsx.

const bare = "mailto:thales@kianangeles.dev?subject=Problem%20in%20Thales";
const address = "thales@kianangeles.dev";
const now = new Date("2026-12-31T07:40:00Z");

// Last to hear a click. Stops jsdom from trying to follow the address.
let takenOver: boolean | undefined;
let followed: string | null | undefined;
const hear = (event: Event) => {
  takenOver = event.defaultPrevented;
  followed = (event.target as HTMLElement).closest("a")?.getAttribute("href");
  event.preventDefault();
};

beforeEach(() => {
  takenOver = followed = undefined;
  // Only the date: faking everything also swaps out Intl, and the zone below with it.
  vi.useFakeTimers({ now, toFake: ["Date"] });
  vi.spyOn(Intl.DateTimeFormat.prototype, "resolvedOptions").mockReturnValue({
    timeZone: "America/New_York",
  } as Intl.ResolvedDateTimeFormatOptions);
  window.history.replaceState(null, "", "/");
  window.addEventListener("click", hear);
});

afterEach(() => {
  window.removeEventListener("click", hear);
  vi.useRealTimers();
  cleanup();
});

const anchor = () => screen.getByRole("link");
const expected = (path: string, more: { reference?: string; messageId?: string } = {}) =>
  reportLink({ path, time: new Date(), timeZone: "America/New_York", ...more });

describe("the report link", () => {
  it("is a plain email link before any click, and without JavaScript", () => {
    const html = renderToStaticMarkup(<ReportProblemLink reference="7f3a" messageId="cm1" />);

    // Whole words with no styles, and none of its own: the global error page has only its own stylesheet.
    expect(html).toBe(
      `<div><a href="${bare}">Report a problem</a> <div><span>${address}</span> <button type="button" aria-live="off">Copy address</button> <span role="status" class="sr-only"></span></div></div>`,
    );
  });

  it("fills in where the student is when clicked, not when drawn", () => {
    render(<ReportProblemLink />);
    window.history.pushState(null, "", "/documents/abc?token=secret#private");

    fireEvent.click(anchor());

    expect(followed).toBe(expected("/documents/abc"));
    expect(followed).not.toMatch(/secret|private/);
    expect(takenOver).toBe(false);
  });

  // Webmail can open in this same tab, which is a real leave.
  it("lets unsaved work ask before leaving, right after a click", () => {
    const guard = (event: Event) => event.preventDefault();
    window.addEventListener("beforeunload", guard);
    render(<ReportProblemLink />);

    fireEvent.click(anchor());
    const leaving = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(leaving);
    window.removeEventListener("beforeunload", guard);

    expect(leaving.defaultPrevented).toBe(true);
  });

  it("builds a new address on each click, also after a re-render", () => {
    const { rerender } = render(<ReportProblemLink />);
    window.history.pushState(null, "", "/first");
    fireEvent.click(anchor());

    window.history.pushState(null, "", "/second%20page");
    vi.setSystemTime(new Date("2026-12-31T08:00:00Z"));
    rerender(<ReportProblemLink reference="7f3a" />);
    fireEvent.click(anchor());

    expect(followed).toBe(expected("/second%20page", { reference: "7f3a" }));
  });

  it("passes on the reference and the message id", () => {
    render(<ReportProblemLink label="Report" reference="7f3a" messageId="cm1" />);

    fireEvent.click(screen.getByRole("link", { name: "Report" }));

    expect(followed).toBe(expected("/", { reference: "7f3a", messageId: "cm1" }));
  });

  it("uses UTC when the browser gives no zone", () => {
    vi.mocked(Intl.DateTimeFormat.prototype.resolvedOptions).mockReturnValue(
      {} as Intl.ResolvedDateTimeFormatOptions,
    );
    render(<ReportProblemLink />);

    fireEvent.click(anchor());

    expect(decodeURIComponent(followed!)).toContain("Time: 31 Dec 2026, 7:40 AM (UTC)");
  });

  it("takes its place's looks, and has no style of its own", () => {
    const { container } = render(<ReportProblemLink className="link" address={{ box: "box", line: "line", copy: "copy" }} />);

    expect(anchor().className).toBe("link");
    expect(container.firstElementChild!.className).toBe("box");
    expect(screen.getByText(address).parentElement!.className).toBe("line");
    expect(screen.getByRole("button").className).toBe("copy");
    expect(container.querySelectorAll("[style]")).toHaveLength(0);
  });
});

describe("the Copy address button", () => {
  const button = () => screen.getByRole("button");
  const status = () => screen.getByRole("status");
  const press = () => act(async () => { fireEvent.click(button()); });
  const clipboard = (value: unknown) => vi.stubGlobal("navigator", { clipboard: value });

  beforeEach(() => { vi.useFakeTimers({ now, toFake: ["Date", "setTimeout", "clearTimeout"] }); });
  afterEach(() => { vi.unstubAllGlobals(); });

  it("copies the address and says so, then goes back", async () => {
    const writeText = vi.fn(async () => {});
    clipboard({ writeText });
    render(<ReportProblemLink reference="7f3a" />);
    await press();

    expect(writeText).toHaveBeenCalledExactlyOnceWith(address);
    expect(button().textContent).toBe("Copied");
    expect(status().textContent).toBe("Copied");
    expect(status().className).toBe("sr-only");

    act(() => { vi.advanceTimersByTime(2_000); });
    expect(button().textContent).toBe("Copy address");
    expect(status().textContent).toBe("");
  });

  it.each([
    ["refuses", { writeText: async () => { throw new DOMException("no", "NotAllowedError"); } }],
    ["has no clipboard", undefined],
  ])("says so when the browser %s, and leaves the address to select", async (_, value) => {
    clipboard(value);
    render(<ReportProblemLink />);
    await press();

    expect(button().textContent).toBe("Copy address");
    expect(status().textContent).toBe("Could not copy it. Select the address instead.");
    // For everyone to see, not only to hear.
    expect(status().className).toBe("");
    expect(screen.getByText(address).closest("a, button")).toBeNull();

    clipboard({ writeText: async () => {} });
    await press();
    expect(status().textContent).toBe("Copied");
  });
});
