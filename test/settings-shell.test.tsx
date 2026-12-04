// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { QUIZ_MODE_OPTIONS, START_PAGE_OPTIONS } from "@/src/features/settings/domain/defaults";
import { SettingsShell, type SettingsSectionId } from "@/src/features/settings/ui/settings-shell";

const ids: SettingsSectionId[] = [
  "general", "appearance", "notifications", "study-review", "streaks",
  "study-partner", "research", "account", "usage", "plan", "data",
];
const panels = Object.fromEntries(ids.map((id) => [id, <p key={id}>{id} panel</p>])) as Record<SettingsSectionId, React.ReactNode>;

afterEach(cleanup);

describe("the settings frame", () => {
  it("lists all eleven sections in rail order, in three groups", () => {
    render(<SettingsShell panels={panels} />);
    const tabs = within(screen.getByRole("tablist", { name: "Settings sections" })).getAllByRole("tab");

    expect(tabs.map((tab) => tab.textContent)).toEqual([
      "General", "Appearance", "Notifications",
      "Study & review", "Streaks & goals", "Study Partner", "Research",
      "Account", "Usage", "Plan & limits", "Data & privacy",
    ]);
    for (const group of ["Workspace", "Studying", "Account"]) {
      expect(screen.getAllByText(group).length).toBeGreaterThan(0);
    }
  });

  it("opens the section a ?section= link names, and General otherwise", () => {
    render(<SettingsShell panels={panels} initialSection="usage" />);
    expect(screen.getByRole("tab", { name: "Usage" }).getAttribute("aria-selected")).toBe("true");
    expect(screen.getByRole("tabpanel").textContent).toBe("usage panel");
    cleanup();

    render(<SettingsShell panels={panels} initialSection="not-a-section" />);
    expect(screen.getByRole("tabpanel").textContent).toBe("general panel");
  });

  it("moves between sections with the arrow keys", () => {
    render(<SettingsShell panels={panels} />);
    fireEvent.keyDown(screen.getByRole("tab", { name: "General" }), { key: "ArrowDown" });
    expect(screen.getByRole("tabpanel").textContent).toBe("appearance panel");
  });

  it("names the page with a heading, and leaves the overlay to its dialog title", () => {
    render(<SettingsShell panels={panels} />);
    expect(screen.getByRole("heading", { level: 1, name: "Settings" })).toBeTruthy();
    cleanup();

    render(<SettingsShell panels={panels} variant="dialog" />);
    expect(screen.queryByRole("heading", { name: "Settings" })).toBeNull();
  });
});

describe("relabelled options keep their stored values", () => {
  it("quiz layout", () => {
    expect(QUIZ_MODE_OPTIONS).toEqual([
      { value: "standard", label: "All questions" },
      { value: "flashcard", label: "One at a time" },
    ]);
  });

  it("start page", () => {
    expect(START_PAGE_OPTIONS.map(({ value, label }) => [value, label])).toEqual([
      ["dashboard", "Home"],
      ["documents", "Library"],
      ["study-partner", "Chat"],
    ]);
  });
});
