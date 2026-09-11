// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  usePathname: () => "/documents",
  useRouter: () => ({
    refresh: vi.fn(),
    replace: vi.fn(),
  }),
}));
vi.mock("@/src/features/auth/actions/auth", () => ({
  signOutAction: vi.fn(),
}));
vi.mock("@/src/features/usage/ui/usage-summary", () => ({
  UsageSummary: () => <p>Usage summary</p>,
}));
vi.mock("@/src/features/auth/ui/sign-in-prompt", () => ({
  useSignInPrompt: () => ({
    requireAuth: (continuation: () => void) => continuation(),
  }),
}));
vi.mock("@/src/features/documents/actions/collections", () => ({
  createCollectionAction: vi.fn(),
  deleteCollectionAction: vi.fn(),
  renameCollectionAction: vi.fn(),
}));
vi.mock("@/src/features/documents/actions/documents", () => ({
  deleteDocumentsAction: vi.fn(),
  moveDocumentsToCollectionAction: vi.fn(),
}));
vi.mock(
  "@/src/features/documents/ui/generate-collection-quiz-form",
  () => ({ GenerateCollectionQuizForm: () => null }),
);
vi.mock(
  "@/src/features/study-partner/actions/study-partner",
  () => ({
    deleteStudyPartnerSessionAction: vi.fn(),
    renameStudyPartnerSessionAction: vi.fn(),
    toggleStudyPartnerSessionPinAction: vi.fn(),
  }),
);

import { Menu, MenuItem } from "@/src/ui/menu";
import { UserProfileCard } from "@/src/ui/layout/user-profile-card";
import { DocumentsLibrary } from "@/src/features/documents/ui/documents-library";
import { AppSidebar } from "@/src/ui/layout/app-sidebar";

afterEach(cleanup);

describe("shared menu keyboard behavior", () => {
  it("unmounts closed items and navigates only enabled items", () => {
    render(
      <Menu trigger={<span>Actions</span>} triggerLabel="Actions menu">
        <MenuItem onSelect={vi.fn()}>First</MenuItem>
        <MenuItem disabled onSelect={vi.fn()}>
          Disabled
        </MenuItem>
        <MenuItem onSelect={vi.fn()}>Last</MenuItem>
      </Menu>,
    );
    const trigger = screen.getByRole("button", { name: "Actions menu" });

    expect(screen.queryByRole("menuitem")).toBeNull();
    trigger.focus();
    fireEvent.click(trigger);

    const first = screen.getByRole("menuitem", { name: "First" });
    const last = screen.getByRole("menuitem", { name: "Last" });
    expect(document.activeElement).toBe(first);

    fireEvent.keyDown(document, { key: "ArrowDown" });
    expect(document.activeElement).toBe(last);
    fireEvent.keyDown(document, { key: "Home" });
    expect(document.activeElement).toBe(first);
    fireEvent.keyDown(document, { key: "End" });
    expect(document.activeElement).toBe(last);

    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("menuitem")).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it("opens at the last item with ArrowUp and lets Tab leave", () => {
    render(
      <Menu trigger={<span>Actions</span>} triggerLabel="Actions menu">
        <MenuItem onSelect={vi.fn()}>First</MenuItem>
        <MenuItem onSelect={vi.fn()}>Last</MenuItem>
      </Menu>,
    );
    const trigger = screen.getByRole("button", { name: "Actions menu" });

    trigger.focus();
    fireEvent.keyDown(trigger, { key: "ArrowUp" });
    expect(document.activeElement).toBe(
      screen.getByRole("menuitem", { name: "Last" }),
    );

    expect(fireEvent.keyDown(document, { key: "Tab" })).toBe(true);
    expect(screen.queryByRole("menuitem")).toBeNull();
  });
});

describe("menu consumers", () => {
  it("keeps account actions absent while closed and restores on Escape", () => {
    render(
      <UserProfileCard
        email="student@example.com"
        displayName="Student"
      />,
    );
    const trigger = screen.getByRole("button", {
      name: "Account menu for Student",
    });

    expect(screen.queryByRole("menuitem", { name: "Settings" })).toBeNull();
    trigger.focus();
    fireEvent.click(trigger);
    expect(document.activeElement).toBe(
      screen.getByRole("menuitem", { name: "Settings" }),
    );

    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("menuitem", { name: "Settings" })).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it("keeps document filters absent while their menu is closed", () => {
    render(<DocumentsLibrary documents={[]} collections={[]} />);
    const trigger = screen.getByRole("button", { name: "Filter documents" });

    expect(screen.queryByRole("menuitem", { name: /All documents/ })).toBeNull();
    fireEvent.click(trigger);
    expect(document.activeElement).toBe(
      screen.getByRole("menuitem", { name: /All documents/ }),
    );
    fireEvent.click(screen.getByRole("menuitem", { name: /All documents/ }));
    expect(screen.queryByRole("menuitem", { name: /All documents/ })).toBeNull();
  });

  it("unmounts the portalled chat menu and handles outside clicks", () => {
    render(
      <>
        <button type="button">Outside</button>
        <AppSidebar
          chats={[
            {
              id: "chat-1",
              title: "Cell biology",
              pinned: false,
            } as never,
          ]}
          userEmail={null}
          userDisplayName={null}
        />
      </>,
    );
    const trigger = screen.getByRole("button", {
      name: "More actions for Cell biology",
    });

    expect(screen.queryByRole("menuitem", { name: "Pin" })).toBeNull();
    fireEvent.click(trigger);
    expect(document.activeElement).toBe(
      screen.getByRole("menuitem", { name: "Pin" }),
    );

    fireEvent.mouseDown(screen.getByRole("button", { name: "Outside" }));
    expect(screen.queryByRole("menuitem", { name: "Pin" })).toBeNull();
  });
});
