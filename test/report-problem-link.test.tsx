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
