// @vitest-environment jsdom

import { existsSync } from "node:fs";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { AnchorHTMLAttributes } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

// In-app menu links navigate client-side.
//
// A plain `<a>` is a full document load, which throws away the app shell and
// the client cache just to change pages. The account menu's Settings item is
// the one every student uses, and it goes to the full /settings page.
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
vi.mock("@/src/features/documents/actions/regenerate", () => ({
  checkRegenerateAction: vi.fn(),
  regeneratePartAction: vi.fn(),
}));
vi.mock("@/src/features/documents/ui/detail/regenerate-all-dialog", () => ({
  RegenerateAllDialog: () => null,
  RegenerateAllStatus: () => null,
}));

import { Menu, MenuItem, MenuLinkItem } from "@/src/ui/menu";
import { UserProfileCard } from "@/src/ui/layout/user-profile-card";
import { DocumentDetailHeader } from "@/src/features/documents/ui/detail/document-detail-header";

afterEach(cleanup);

describe("the account menu's Settings item", () => {
  it("goes to the /settings page, client-side", () => {
    render(<UserProfileCard email="student@example.com" displayName="Student" />);

    fireEvent.click(screen.getByRole("button", { name: "Account menu for Student" }));
    const settings = screen.getByRole("menuitem", { name: "Settings" });

    expect(settings.getAttribute("href")).toBe("/settings");
    expect(settings.getAttribute("data-client-navigation")).toBe("true");
  });

  it("lands on a full page, with no pop-up route left to intercept it", () => {
    expect(existsSync("app/(app)/settings/page.tsx")).toBe(true);
    expect(existsSync("app/(app)/@modal")).toBe(false);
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

describe("focus when an item closes the menu", () => {
  /** Opens the menu, presses its item, and says whether the click was cancelled. */
  function press(item: React.ReactNode) {
    render(<Menu trigger={<span>More</span>} triggerLabel="More actions">{item}</Menu>);
    const trigger = screen.getByRole("button", { name: "More actions" });
    fireEvent.click(trigger);
    const pressed = screen.getByRole("menuitem");
    expect(document.activeElement).toBe(pressed);
    let cancelled: boolean | undefined;
    // Last to hear the click. Stops jsdom from trying to follow the address.
    window.addEventListener("click", (event) => { cancelled = event.defaultPrevented; event.preventDefault(); }, { once: true });
    fireEvent.click(pressed);

    expect(screen.queryByRole("menuitem")).toBeNull();
    return { trigger, cancelled };
  }

  it("goes back to the trigger for an email link, which is still followed", () => {
    const { trigger, cancelled } = press(<a role="menuitem" href="mailto:someone@example.test">Write</a>);

    expect(document.activeElement).toBe(trigger);
    expect(cancelled).toBe(false);
  });

  it.each([
    ["a page", <MenuLinkItem key="page" href="/documents">Documents</MenuLinkItem>],
    ["a file", <MenuLinkItem key="file" href="/api/export" native>Export</MenuLinkItem>],
    ["an action", <MenuItem key="action" onSelect={() => {}}>Rename</MenuItem>],
  ])("is left alone for %s", (_, item) => {
    expect(document.activeElement).not.toBe(press(item).trigger);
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
        regeneratePrices={{}}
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
