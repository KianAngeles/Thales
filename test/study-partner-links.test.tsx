// @vitest-environment jsdom

import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { StudyPartnerMarkdown } from "@/src/features/study-partner/ui/study-partner-markdown";

vi.mock("next/link", () => ({
  default: ({ href, children }: { href: string; children: React.ReactNode }) => <a href={href} data-app-link>{children}</a>,
}));

afterEach(cleanup);

const link = (url: string) => {
  render(<StudyPartnerMarkdown content={`[here](<${url}>)`} />);
  return screen.getByText("here").closest("a");
};

it.each(["https://example.com/paper", "http://example.com/paper"])("opens %s in a new tab", (url) => {
  expect(link(url)?.getAttribute("href")).toBe(url);
  expect(screen.getByText("here").closest("a")?.hasAttribute("data-app-link")).toBe(false);
});

it("keeps links to the app's own pages", () => {
  expect(link("/documents/abc")?.hasAttribute("data-app-link")).toBe(true);
});

it.each([
  "javascript:alert(1)", "data:text/html,x", "vbscript:x", "mailto:a@example.com", "irc://example.com", "xmpp:a@example.com",
  "tel:123", "file:///etc/passwd", "//evil.example", "\\\\evil.example", "evil.example", "/api/export", "/API/export", "/x/../api/export", "/%61pi/export",
])("shows %s as plain text", (url) => {
  expect(link(url)).toBeNull();
});

it("keeps a backslash from turning an app path into another site", () => {
  // Browsers read "/\\" as "//". It reaches the link encoded, so it cannot be.
  expect(link("/\\evil.example")?.getAttribute("href")).toBe("/%5Cevil.example");
});

it("shows a picture's text, never the picture, which would load without a click", () => {
  const { container } = render(<StudyPartnerMarkdown content="![a chart](/api/export)" />);
  expect(container.querySelector("img")).toBeNull();
  expect(container.textContent).toContain("a chart");
});
