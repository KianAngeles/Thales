// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { reportLink } from "@/src/features/support/domain/report-link";
import { ReportProblemLink } from "@/src/features/support/ui/report-problem-link";

const bare = "mailto:thales@kianangeles.dev?subject=Problem%20in%20Thales";
const note = "Opens your email app. You can also write to thales@kianangeles.dev.";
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
  // Not everything: that also swaps out Intl, and the zone below with it.
  vi.useFakeTimers({ now, toFake: ["Date", "setTimeout", "clearTimeout"] });
  vi.spyOn(Intl.DateTimeFormat.prototype, "resolvedOptions").mockReturnValue({
    timeZone: "America/New_York",
  } as Intl.ResolvedDateTimeFormatOptions);
  window.history.replaceState(null, "", "/");
  window.addEventListener("click", hear);
});

afterEach(() => {
  window.removeEventListener("click", hear);
  // A click hides the next beforeunload for a moment, also from the next test.
  vi.runAllTimers();
  vi.useRealTimers();
  cleanup();
});

const anchor = () => screen.getByRole("link");
const expected = (path: string, more: { reference?: string; messageId?: string } = {}) =>
  reportLink({ path, time: new Date(), timeZone: "America/New_York", ...more });

describe("the report link", () => {
  it("is a plain email link before any click, and without JavaScript", () => {
    const html = renderToStaticMarkup(<ReportProblemLink reference="7f3a" messageId="cm1" />);

    expect(html).toBe(`<a href="${bare}">Report a problem</a>`);
  });

  it("fills in where the student is when clicked, not when drawn", () => {
    render(<ReportProblemLink />);
    window.history.pushState(null, "", "/documents/abc?token=secret#private");

    fireEvent.click(anchor());

    expect(followed).toBe(expected("/documents/abc"));
    expect(followed).not.toMatch(/secret|private/);
    expect(takenOver).toBe(false);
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

  it("takes a role and a class, and no other look", () => {
    render(<ReportProblemLink role="menuitem" className="row" />);

    const item = screen.getByRole("menuitem", { name: "Report a problem" });
    expect(item.tagName).toBe("A");
    expect(item.className).toBe("row");
  });

  it("shows the address underneath only when asked", () => {
    const { container, rerender } = render(<ReportProblemLink />);
    expect(container.textContent).toBe("Report a problem");

    rerender(<ReportProblemLink showAddress />);

    expect(container.querySelector("small")?.textContent).toBe(note);
    // No class: the global error page has only its own stylesheet.
    expect(container.querySelectorAll("[class], [style]")).toHaveLength(0);
  });
});

// Opening an email app fires beforeunload in some browsers, though the page
// stays. Unsaved work asks before leaving on that event.
describe("unsaved work", () => {
  const asked = vi.fn((event: Event) => event.preventDefault());
  /** The browser's own event. True when a guard would show "Leave site?". */
  const leave = () => !window.dispatchEvent(new Event("beforeunload", { cancelable: true }));

  beforeEach(() => {
    asked.mockClear();
    window.addEventListener("beforeunload", asked);
  });
  afterEach(() => window.removeEventListener("beforeunload", asked));

  it("asks nothing for the link's own event, and asks again for the next one", () => {
    render(<ReportProblemLink />);
    expect(leave()).toBe(true);
    asked.mockClear();

    fireEvent.click(anchor());
    expect(leave()).toBe(false);
    expect(asked).not.toHaveBeenCalled();

    expect(leave()).toBe(true);
    expect(asked).toHaveBeenCalledOnce();
  });

  it("asks again after a moment, in a browser that fires no event for an email link", () => {
    render(<ReportProblemLink />);
    fireEvent.click(anchor());
    vi.advanceTimersByTime(1000);

    expect(leave()).toBe(true);
  });

  it("asks nothing for either of two quick clicks, and then asks again", () => {
    render(<ReportProblemLink />);
    fireEvent.click(anchor());
    fireEvent.click(anchor());

    expect([leave(), leave(), leave()]).toEqual([false, false, true]);
  });

  it("leaves nothing behind when two quick clicks fire one event, or none", () => {
    render(<ReportProblemLink />);
    for (const events of [1, 0]) {
      fireEvent.click(anchor());
      fireEvent.click(anchor());
      for (let event = 0; event < events; event += 1) expect(leave()).toBe(false);
      vi.advanceTimersByTime(1000);

      expect(leave()).toBe(true);
    }
    expect(vi.getTimerCount()).toBe(0);
  });

  it("still works when the link goes away on the click, as in a menu", () => {
    const { unmount } = render(<ReportProblemLink />);
    fireEvent.click(anchor());
    unmount();

    expect(leave()).toBe(false);
    expect(leave()).toBe(true);
  });
});
