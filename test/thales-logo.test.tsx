import { readFileSync } from "node:fs";
import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { unstable_doesMiddlewareMatch as proxyRuns } from "next/experimental/testing/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/src/lib/config/public-env", () => ({ publicEnv: {}, supabaseUrl: "https://db.test", supabaseAnonKey: "k" }));

import GlobalError from "@/app/global-error";
import nextConfig from "@/next.config";
import { config } from "@/proxy";
import { SiteMark } from "@/src/ui/layout/site-mark";

const brand = "docs/brand/thales-logo";
const drawing = readFileSync(`${brand}/svg/symbol-small-on-dark.svg`, "utf8");
const shapes = (svg: string) => [...svg.matchAll(/ (d|x|y|rx|viewBox|transform|stroke-width|stroke-linecap|stroke-linejoin)="([^"]*)"/g)].map(([, name, value]) => `${name}=${value}`);
const symbolIn = (element: ReactElement) => /<svg[\s\S]*?<\/svg>/.exec(renderToStaticMarkup(element))?.[0] ?? "";

describe.each([
  ["the site mark", <SiteMark key="mark" />],
  ["the global error page", <GlobalError key="error" error={new Error("x")} retry={() => {}} />],
])("%s", (_, element) => {
  it("draws the logo from the brand folder, 22px and hidden from screen readers", () => {
    const symbol = symbolIn(element);

    expect(shapes(symbol)).toEqual(shapes(drawing));
    expect(symbol).toMatch(/^<svg[^>]* width="22" height="22"/);
    expect(symbol).toMatch(/^<svg[^>]* aria-hidden="true"/);
  });

  it("follows the text colour, with only the ribbon in its own token", () => {
    const symbol = symbolIn(element);

    expect(symbol.match(/currentColor/g)).toHaveLength(4);
    expect(symbol.match(/var\(--brand-ribbon\)/g)).toHaveLength(1);
    expect(symbol).toContain('<path d="M88 88H112V198L100 187L88 198Z" fill="var(--brand-ribbon)"');
    expect(symbol).not.toMatch(/#[0-9a-f]{6}/i);
  });
});

it("guard: the site mark keeps its link and its name", () => {
  const html = renderToStaticMarkup(<SiteMark href="/about" />);

  expect(html).toMatch(/^<a [^>]*href="\/about"/);
  expect(html.replace(/<[^>]*>/g, "")).toBe("Thales");
});

describe("the ribbon colour", () => {
  const css = readFileSync("app/globals.css", "utf8");
  const errorPage = readFileSync("app/global-error.css", "utf8");
  /** The declarations after `selector`, up to the closing brace. */
  const block = (source: string, selector: string) => {
    const start = source.indexOf(`${selector} {`);
    return start < 0 ? "" : source.slice(start, source.indexOf("}", start));
  };

  it.each([
    ["light", block(css, "\n:root"), "#b9823a"],
    ["dark, chosen", block(css, '\n:root[data-theme="dark"]'), "#d6a96a"],
    ["dark, from the system", block(css, "  :root:not([data-theme])"), "#d6a96a"],
    ["the error page in light", block(errorPage, "\n.ge"), "#b9823a"],
    ["the error page in dark", block(errorPage, "\n  .ge"), "#d6a96a"],
  ])("is set in %s", (_, declarations, colour) => {
    expect(declarations.toLowerCase()).toContain(`--brand-ribbon: ${colour};`);
  });
});

describe("the icon and sharing files", () => {
  it.each([
    ["app/favicon.ico", "favicon.ico"],
    ["app/icon.svg", "svg/favicon.svg"],
    ["app/apple-icon.png", "png/apple-touch-icon.png"],
    ["app/opengraph-image.png", "png/social-card.png"],
    ["app/twitter-image.png", "png/social-card.png"],
  ])("%s is the brand folder's %s", (file, source) => {
    expect(readFileSync(file).equals(readFileSync(`${brand}/${source}`))).toBe(true);
  });

  // Next refuses to build any page when an image inside the .ico has no alpha
  // channel, so a new one has to be saved as RGBA.
  it("app/favicon.ico holds 16, 32 and 48px images that Next can read", () => {
    const ico = readFileSync("app/favicon.ico");
    const images = Array.from({ length: ico.readUInt16LE(4) }, (_, index) => {
      const png = ico.readUInt32LE(6 + index * 16 + 12);
      return { size: ico.readUInt32BE(png + 16), colourType: ico[png + 25] };
    });

    expect(images).toEqual([16, 32, 48].map((size) => ({ size, colourType: 6 })));
  });

  it.each(["opengraph-image", "twitter-image"])("%s has its alt text, with no stray newline", (name) => {
    expect(readFileSync(`app/${name}.alt.txt`, "utf8")).toBe("Thales. From first page to final draft.");
  });

  it.each(["/favicon.ico", "/icon.svg", "/apple-icon.png", "/opengraph-image.png", "/twitter-image.png"])("guard: %s loads without the sign-in check", (url) => {
    expect(proxyRuns({ config, nextConfig, url })).toBe(false);
    expect(proxyRuns({ config, nextConfig, url: "/home" })).toBe(true);
  });
});
