// @vitest-environment jsdom

import { readFileSync } from "node:fs";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { RouterContext } from "next/dist/shared/lib/router-context.shared-runtime";
import type { NextRouter } from "next/router";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

const report = vi.hoisted(() => ({ id: null as string | null }));
vi.mock("@/src/ui/errors/use-error-report", () => ({ useErrorReport: () => report.id }));

import GlobalError from "@/app/global-error";
import { buildContentSecurityPolicy } from "@/src/server/security/csp";

const html = renderToStaticMarkup(<GlobalError error={new Error("x")} retry={() => {}} />);
const body = html.slice(html.indexOf("<body"));

describe("the global error page", () => {
  // The production CSP blocks a <style> element without the request's nonce,
  // and this page can't know the nonce. A stylesheet from 'self' is allowed.
  it("keeps its styles in a CSS file, with none in the page", () => {
    expect(html).not.toMatch(/<style|\sstyle="/);
    expect(readFileSync("app/global-error.tsx", "utf8")).toMatch(/^import "\.\/global-error\.css";$/m);
  });

  it("styles every class it uses", () => {
    const css = readFileSync("app/global-error.css", "utf8");
    const used = new Set([...html.matchAll(/class="([^"]*)"/g)].flatMap(([, names]) => names.split(" ")));

    expect(used.size).toBeGreaterThan(5);
    // The class's own rule, not just one like `.ge-btn:hover` or `.ge-main`.
    for (const name of used) expect(css).toMatch(new RegExp(`^(\\.ge )?\\.${name} \\{`, "m"));
  });

  it("reads as separate words without its styles", () => {
    expect(body).toContain("Try again</button> <a");
    expect(body).toContain("</svg> Thales");
  });

  it("shows the address, with room on a phone and for a finger", () => {
    const css = readFileSync("app/global-error.css", "utf8");

    expect(body).toContain("<span>thales@kianangeles.dev</span> <button");
    expect(css).toMatch(/^\.ge-address \{[^}]*flex-basis: 100%;[^}]*flex-wrap: wrap;/m);
    // The status is for screen readers here too, with no globals.css.
    expect(css).toMatch(/^\.ge \.sr-only \{[^}]*position: absolute;/m);
    // The app has places that show it again on a wide screen.
    expect(css).not.toMatch(/^\.sr-only/m);
  });

  it("goes to the app's Home, not the public page", () => {
    expect(body).toMatch(/<a [^>]*href="\/home"[^>]*>Go to Home<\/a>/);
  });

  // Next clears this page only when the path changes, so from /home itself a
  // client navigation to /home would do nothing.
  it("goes to Home with a full load, which the browser does itself", () => {
    // With a router, so a Link would take the click over, as in the app.
    const router = { push: vi.fn(), prefetch: async () => {} } as unknown as NextRouter;
    const { unmount } = render(
      <RouterContext.Provider value={router}>
        <GlobalError error={new Error("x")} retry={() => {}} />
      </RouterContext.Provider>,
      { container: document },
    );
    let takenOver: boolean | undefined;
    // Last to hear the click. Stops jsdom from trying to load the page.
    const hear = (event: Event) => { takenOver = event.defaultPrevented; event.preventDefault(); };
    window.addEventListener("click", hear);

    fireEvent.click(screen.getByRole("link", { name: "Go to Home" }));
    window.removeEventListener("click", hear);
    unmount();

    expect(router.push).not.toHaveBeenCalled();
    expect(takenOver).toBe(false);
  });

  it("opens a report email with the reference, and nothing else about anyone", async () => {
    report.id = "7f3a";
    window.history.replaceState(null, "", "/here?token=secret#private");
    // The page above was drawn into the whole document too.
    cleanup();
    render(<GlobalError error={new Error("secret words")} retry={() => {}} />, { container: document });
    let followed = "";
    let takenOver: boolean | undefined;
    const hear = (event: Event) => {
      takenOver = event.defaultPrevented;
      followed = (event.target as HTMLAnchorElement).href;
      event.preventDefault();
    };
    window.addEventListener("click", hear);

    fireEvent.click(screen.getByRole("link", { name: "Report a problem" }));
    window.removeEventListener("click", hear);
    // With no app around it, there is no form to open.
    expect(screen.queryByRole("button", { name: "Report a problem" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Copy address" }));
    await screen.findByText("Could not copy it. Select the address instead.");
    cleanup();
    report.id = null;
    window.history.replaceState(null, "", "/");

    expect(takenOver).toBe(false);
    expect(followed).toMatch(/^mailto:thales@kianangeles\.dev\?subject=Problem%20in%20Thales&body=/);
    expect(decodeURIComponent(followed).split("---\r\n")[1]!.split("\r\n")).toEqual([
      "Page: /here", expect.stringMatching(/^Time: /), "Reference: 7f3a",
    ]);
  });

  it("guard: the CSP still refuses inline style elements", () => {
    const policy = buildContentSecurityPolicy({ nonce: "n", supabaseOrigin: "https://db.test", development: false });

    expect(policy).toContain("style-src 'self' 'nonce-n';");
  });
});
