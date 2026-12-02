// @vitest-environment jsdom

import { existsSync } from "node:fs";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { AnchorHTMLAttributes } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

// Settings opens as an overlay only on a client navigation.
//
// `app/(app)/@modal/(.)settings` intercepts /settings when the router moves
// there from inside the app. A plain `<a href="/settings">` is a full document
// load, which the interception never sees, so the student lands on the
// standalone page instead. That is exactly what happened when the account menu
// moved onto the shared `MenuLinkItem`, which rendered a plain anchor.
//
// `next/link` is replaced with a marked anchor here so the test can tell which
// kind of link rendered without standing up the app router.

vi.mock("next/link", () => ({
  default: ({
    href,
    children,
    ...props
  }: AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) => (
    <a data-client-navigation="true" href={href} {...props}>
      {children}
    </a>
  ),
}));
vi.mock("next/navigation", () => ({
  usePathname: () => "/documents",
  useRouter: () => ({ refresh: vi.fn(), replace: vi.fn(), push: vi.fn() }),
}));
vi.mock("@/src/features/auth/actions/auth", () => ({ signOutAction: vi.fn() }));
vi.mock("@/src/features/usage/ui/usage-summary", () => ({
  UsageSummary: () => <p>Usage summary</p>,
}));

vi.mock("@/src/features/documents/ui/detail/document-view-context", () => ({
  useDocumentView: () => ({ setView: vi.fn() }),
}));
vi.mock("@/src/features/documents/ui/detail/delete-document-dialog", () => ({
  DeleteDocumentDialog: () => null,
}));
vi.mock("@/src/features/documents/ui/detail/regenerate-all-dialog", () => ({
  RegenerateAllDialog: () => null,
}));

import { Menu, MenuLinkItem } from "@/src/ui/menu";
import { UserProfileCard } from "@/src/ui/layout/user-profile-card";
import { DocumentDetailHeader } from "@/src/features/documents/ui/detail/document-detail-header";

afterEach(cleanup);

describe("the account menu's Settings item", () => {
  it("navigates client-side, so the settings overlay can intercept it", () => {
    render(<UserProfileCard email="student@example.com" displayName="Student" />);

    fireEvent.click(screen.getByRole("button", { name: "Account menu for Student" }));
    const settings = screen.getByRole("menuitem", { name: "Settings" });

    expect(settings.getAttribute("href")).toBe("/settings");
    expect(settings.getAttribute("data-client-navigation")).toBe("true");
  });

  it("points at a route the overlay actually intercepts", () => {
    // Both halves have to exist: the intercepting route for in-app clicks, and
    // the standalone page for a pasted link or a refresh.
    expect(existsSync("app/(app)/@modal/(.)settings/page.tsx")).toBe(true);
    expect(existsSync("app/(app)/@modal/default.tsx")).toBe(true);
    expect(existsSync("app/(app)/settings/page.tsx")).toBe(true);
  });
});

describe("MenuLinkItem", () => {
  function open(item: React.ReactNode) {
    render(
      <Menu trigger={<span>More</span>} triggerLabel="More actions">
        {item}
      </Menu>,
    );
    fireEvent.click(screen.getByRole("button", { name: "More actions" }));
  }

  it("uses the client router for an in-app page", () => {
    open(<MenuLinkItem href="/documents">Documents</MenuLinkItem>);

    expect(
      screen.getByRole("menuitem", { name: "Documents" }).getAttribute("data-client-navigation"),
    ).toBe("true");
  });

  it("lets the browser request a native link itself, without forcing a download", () => {
    open(
      <MenuLinkItem href="/api/documents/d1/export" native>
        Export study materials
      </MenuLinkItem>,
    );

    const item = screen.getByRole("menuitem", { name: "Export study materials" });

    expect(item.hasAttribute("data-client-navigation")).toBe(false);
    // Without the attribute a redirect to /login still navigates; with it, the
    // browser would save the login page as the "export".
    expect(item.hasAttribute("download")).toBe(false);
  });

  it("adds the download attribute only when asked, as a plain anchor", () => {
    open(
      <MenuLinkItem href="/files/static.pdf" download>
        Static file
      </MenuLinkItem>,
    );

    const item = screen.getByRole("menuitem", { name: "Static file" });

    expect(item.hasAttribute("data-client-navigation")).toBe(false);
    expect(item.hasAttribute("download")).toBe(true);
  });
});

describe("the document export item", () => {
  it("is a native link without the download attribute, so an expired session reaches /login", () => {
    // The export route redirects an unauthenticated request to /login. The
    // download attribute would save that redirect's HTML as the export file.
    render(
      <DocumentDetailHeader
        documentId="d1"
        title="Cell biology notes"
        meta={[]}
        collection={null}
        primary={{ kind: "tab", label: "Generate summary", tab: "summary" }}
        secondary={null}
        studyPartnerHref="/study-partner?document=d1"
        fileUrl={null}
        exportHref="/api/documents/d1/export"
        regenerateTargets={[]}
        summaryEdited={false}
        summaryCount={0}
        flashcardCount={0}
        quizQuestionCount={0}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "More document actions" }));
    const item = screen.getByRole("menuitem", { name: "Export study materials" });

    expect(item.getAttribute("href")).toBe("/api/documents/d1/export");
    expect(item.hasAttribute("data-client-navigation")).toBe(false);
    expect(item.hasAttribute("download")).toBe(false);
  });
});
