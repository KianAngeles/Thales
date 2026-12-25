// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The full Settings page: the section nav and its anchors, deep links from
// old `?section=` URLs, the theme tiles, switches, and the destructive rows
// still asking before they act. Server actions are doubles; nothing is saved.

const mocks = vi.hoisted(() => ({
  updatePreference: vi.fn(),
  clearChats: vi.fn(),
  deleteData: vi.fn(),
  deleteAccount: vi.fn(),
  show: vi.fn(),
}));

vi.mock("@/src/features/settings/actions/preferences", () => ({
  updatePreferenceAction: mocks.updatePreference,
}));
vi.mock("@/src/features/settings/actions/data-privacy", () => ({
  clearChatHistoryAction: mocks.clearChats,
  deleteStudyDataAction: mocks.deleteData,
  deleteAccountAction: mocks.deleteAccount,
}));
vi.mock("@/src/ui/toast-context", () => ({ useToast: () => ({ show: mocks.show }) }));

import { QUIZ_MODE_OPTIONS, START_PAGE_OPTIONS } from "@/src/features/settings/domain/defaults";
import { DataPrivacySection } from "@/src/features/settings/ui/sections/data-privacy";
import { DataPrivacyRows } from "@/src/features/settings/ui/data-privacy-rows";
import { PreferenceToggle } from "@/src/features/settings/ui/settings-controls";
import { StudyPartnerSection } from "@/src/features/settings/ui/sections/study-partner";
import { SettingsRow, SettingsSection } from "@/src/features/settings/ui/settings-primitives";
import { SETTINGS_SECTION_IDS } from "@/src/features/settings/ui/settings-sections";
import { SettingsShell } from "@/src/features/settings/ui/settings-shell";
import { ThemeTiles } from "@/src/features/settings/ui/theme-tiles";

const scrollIntoView = vi.fn();
// Saves are held open so an optimistic value stays put while a test reads it,
// then settled after the test. React keeps every optimistic value until all
// pending async transitions finish, so one left hanging would leak into the
// next test.
let openSaves: Array<(result: { message?: string }) => void> = [];

beforeEach(() => {
  Element.prototype.scrollIntoView = scrollIntoView;
  window.history.replaceState(null, "", "/settings");
  mocks.updatePreference.mockImplementation(
    () => new Promise((resolve) => { openSaves.push(resolve); }),
  );
});

afterEach(async () => {
  await act(async () => {
    openSaves.forEach((resolve) => resolve({}));
  });
  openSaves = [];
  cleanup();
  vi.clearAllMocks();
});

function renderPage(initialSection?: string) {
  return render(
    <SettingsShell initialSection={initialSection}>
      {SETTINGS_SECTION_IDS.map((id) => (
        <SettingsSection key={id} id={id} title={`${id} title`} description={`${id} description`}>
          <SettingsRow label={`${id} row`} control={<span>value</span>} />
        </SettingsSection>
      ))}
    </SettingsShell>,
  );
}

const nav = () => screen.getByRole("navigation", { name: "Settings sections" });
const current = () => within(nav()).getAllByRole("link").filter((link) => link.getAttribute("aria-current") === "location");

describe("the settings page", () => {
  it("has one h1, and one h2 per section", () => {
    renderPage();
    expect(screen.getAllByRole("heading", { level: 1 }).map((h) => h.textContent)).toEqual(["Settings"]);
    expect(screen.getAllByRole("heading", { level: 2 })).toHaveLength(11);
  });

  it("links every section by anchor, in page order, in three groups", () => {
    renderPage();
    const links = within(nav()).getAllByRole("link");

    expect(links.map((link) => link.textContent)).toEqual([
      "General", "Appearance", "Notifications",
      "Study & review", "Streaks & goals", "Study Partner", "Research",
      "Account", "Usage", "Plan & limits", "Data & privacy",
    ]);
    expect(links.map((link) => link.getAttribute("href"))).toEqual(SETTINGS_SECTION_IDS.map((id) => `#${id}`));
    for (const id of SETTINGS_SECTION_IDS) {
      expect(document.getElementById(id)?.tagName).toBe("SECTION");
    }
    expect(within(nav()).getAllByRole("group").map((group) => group.getAttribute("aria-labelledby"))).toEqual([
      "settings-nav-workspace", "settings-nav-studying", "settings-nav-account",
    ]);
    expect(within(nav()).getByRole("group", { name: "Studying" })).toBeTruthy();
  });

  it("marks General current on a plain visit, and a picked section once clicked", () => {
    renderPage();
    expect(current().map((link) => link.textContent)).toEqual(["General"]);

    fireEvent.click(within(nav()).getByRole("link", { name: "Plan & limits" }));
    expect(current().map((link) => link.textContent)).toEqual(["Plan & limits"]);
  });

  it("opens the section an old ?section= link names, and rewrites the address to its anchor", () => {
    renderPage("usage");

    expect(scrollIntoView).toHaveBeenCalledOnce();
    expect(scrollIntoView.mock.contexts[0]).toBe(document.getElementById("usage"));
    expect(window.location.pathname + window.location.hash).toBe("/settings#usage");
    expect(current().map((link) => link.textContent)).toEqual(["Usage"]);
  });

  it("ignores a ?section= value that is not a section", () => {
    renderPage("not-a-section");

    expect(scrollIntoView).not.toHaveBeenCalled();
    expect(window.location.hash).toBe("");
    expect(current().map((link) => link.textContent)).toEqual(["General"]);
  });

  it("follows a #anchor on load and when it changes", () => {
    window.history.replaceState(null, "", "/settings#research");
    renderPage();
    expect(current().map((link) => link.textContent)).toEqual(["Research"]);

    act(() => {
      window.history.replaceState(null, "", "/settings#data");
      window.dispatchEvent(new HashChangeEvent("hashchange"));
    });
    expect(current().map((link) => link.textContent)).toEqual(["Data & privacy"]);
  });
});

describe("the theme tiles", () => {
  const radio = (name: string) => screen.getByRole("radio", { name });

  it("are a radio group with the stored theme checked and the only Tab stop", () => {
    render(<ThemeTiles theme="system" />);

    expect(screen.getByRole("radiogroup", { name: "Theme" })).toBeTruthy();
    expect(["System", "Light", "Dark"].map((name) => radio(name).getAttribute("aria-checked"))).toEqual(["true", "false", "false"]);
    expect(["System", "Light", "Dark"].map((name) => radio(name).tabIndex)).toEqual([0, -1, -1]);
  });

  it("save the theme a tile picks, with the same field and value as before", () => {
    render(<ThemeTiles theme="system" />);

    fireEvent.click(radio("Light"));

    expect(mocks.updatePreference).toHaveBeenCalledExactlyOnceWith("theme", "light");
    expect(radio("Light").getAttribute("aria-checked")).toBe("true");
    expect(radio("System").getAttribute("aria-checked")).toBe("false");
  });

  it("move with the arrow keys, choosing as they go", () => {
    render(<ThemeTiles theme="light" />);
    radio("Light").focus();

    fireEvent.keyDown(radio("Light"), { key: "ArrowRight" });

    expect(mocks.updatePreference).toHaveBeenCalledExactlyOnceWith("theme", "dark");
    expect(document.activeElement).toBe(radio("Dark"));
  });

  it("report a failed save and fall back to the stored theme", async () => {
    mocks.updatePreference.mockResolvedValueOnce({ message: "Could not save that setting. Try again in a moment." });
    render(<ThemeTiles theme="dark" />);

    await act(async () => {
      fireEvent.click(radio("Light"));
    });

    expect(mocks.show).toHaveBeenCalledWith({ tone: "error", message: "Could not save that setting. Try again in a moment." });
    await waitFor(() => expect(radio("Dark").getAttribute("aria-checked")).toBe("true"));
  });
});

describe("switches", () => {
  it("are role=switch with aria-checked, and flip on click", () => {
    render(<PreferenceToggle field="reduceMotion" label="Reduce motion" checked={false} />);
    const toggle = screen.getByRole("switch", { name: "Reduce motion" });

    expect(toggle.getAttribute("aria-checked")).toBe("false");
    fireEvent.click(toggle);
    expect(mocks.updatePreference).toHaveBeenCalledExactlyOnceWith("reduceMotion", "true");
    expect(toggle.getAttribute("aria-checked")).toBe("true");
  });
});

describe("destructive rows", () => {
  it("ask for typed confirmation before deleting anything", () => {
    render(<DataPrivacyRows accountDeletionEnabled needsNewInvite={false} />);

    const opener = screen.getByRole("button", { name: "Delete account" });
    // Amber: the warning style, used only for actions like this one.
    expect(opener.className).toContain("text-warning");
    fireEvent.click(opener);

    const dialog = screen.getByRole("dialog", { name: "Delete your account?" });
    const confirm = within(dialog).getByRole("button", { name: "Delete account" });
    expect((confirm as HTMLButtonElement).disabled).toBe(true);

    fireEvent.click(confirm);
    expect(mocks.deleteAccount).not.toHaveBeenCalled();

    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(mocks.deleteAccount).not.toHaveBeenCalled();
  });

  it("do the same for clearing chats", () => {
    render(<DataPrivacyRows accountDeletionEnabled needsNewInvite={false} />);

    fireEvent.click(screen.getByRole("button", { name: "Clear chats" }));
    expect(screen.getByRole("dialog", { name: "Clear chat history?" })).toBeTruthy();
    expect(mocks.clearChats).not.toHaveBeenCalled();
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

describe("the Data & privacy section text", () => {
  it("says flagged replies are kept and when they are deleted", () => {
    render(<DataPrivacySection accountDeletionEnabled needsNewInvite={false} storageUsedBytes={0} />);
    expect(
      screen.getByText(
        "Other students can't see your documents. The AI services receive what they need to answer, and Google may read it. If you flag a chat reply, that reply, your question and your note are kept so Thales can learn from mistakes; they're deleted with the chat or your account. Deleting can't be undone.",
      ),
    ).toBeTruthy();
  });
});

describe("the preferred model", () => {
  const section = (openRouterOn: boolean) => render(
    <StudyPartnerSection preferredProvider="GEMINI" openRouterOn={openRouterOn} floatingAskWidget askAboutSelection grounding="balanced" />,
  );

  it("does not offer OpenRouter while it is off", () => {
    section(false);
    expect(screen.queryByText("OpenRouter")).toBeNull();
    expect(screen.getByText("Gemini")).toBeTruthy();
    expect(screen.getByText("Groq")).toBeTruthy();
  });

  it("offers it once it is on", () => {
    section(true);
    expect(screen.getByText("OpenRouter")).toBeTruthy();
  });
});
