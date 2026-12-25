// @vitest-environment jsdom

import { cleanup, render, screen } from "@testing-library/react";
import { Children, isValidElement, type ReactElement, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { formatStorageUsed } from "@/src/features/documents/domain/storage-space";

// The storage line in Settings: its wording, the row, and the loader that
// reads the number. The loader's other reads are doubles.

const mocks = vi.hoisted(() => ({ usedStorageBytes: vi.fn() }));

vi.mock("@/src/features/documents/server/pending-uploads", () => ({
  usedStorageBytes: mocks.usedStorageBytes,
}));
vi.mock("@/src/server/auth/session", () => ({
  requireOnboardedAppUser: async () => ({ id: "kim", email: "kim@example.test", timeZone: "UTC" }),
  getCurrentUserState: async () => null,
}));
vi.mock("@/src/features/flashcards/server/flashcards", () => ({
  getFlashcardCountForCurrentUser: async () => 0,
}));
vi.mock("@/src/features/settings/server/read", () => ({ readPreferences: async () => ({}) }));
vi.mock("@/src/features/usage/server/period", () => ({
  getUsageSnapshotForUser: async () => ({}),
  readWeeklyUsage: async () => ({}),
}));
vi.mock("@/src/server/auth/google-config", () => ({ getGoogleAuthState: () => ({ enabled: false }) }));
vi.mock("@/src/lib/supabase/admin", () => ({ isSupabaseAdminConfigured: () => true }));
vi.mock("@/src/lib/ai/providers/openrouter-models", () => ({ openRouterModels: () => null }));
vi.mock("@/src/lib/ai/turn-attempts", () => ({ nextProviderLabel: () => "Gemini" }));
vi.mock("@/src/features/settings/actions/preferences", () => ({ updatePreferenceAction: vi.fn() }));
vi.mock("@/src/features/settings/actions/data-privacy", () => ({
  clearChatHistoryAction: vi.fn(),
  deleteStudyDataAction: vi.fn(),
  deleteAccountAction: vi.fn(),
}));
vi.mock("@/src/ui/toast-context", () => ({ useToast: () => ({ show: vi.fn() }) }));

import { DataPrivacySection } from "@/src/features/settings/ui/sections/data-privacy";
import { SettingsContent } from "@/src/features/settings/ui/settings-content";

const MB = 1024 * 1024;

beforeEach(() => {
  mocks.usedStorageBytes.mockReset().mockResolvedValue({ saved: 0, pending: 0 });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("the storage wording", () => {
  it.each([
    [0, "0 of 100 MB used"],
    [1, "1 of 100 MB used"],
    [42 * MB, "42 of 100 MB used"],
    [42 * MB + 1, "43 of 100 MB used"],
    [100 * MB, "100 of 100 MB used"],
    [130 * MB, "130 of 100 MB used"],
  ])("says %i bytes as %s", (bytes, text) => {
    expect(formatStorageUsed(bytes)).toBe(text);
  });
});

describe("the storage row", () => {
  it("shows the space used, with what counts and how to free it", () => {
    render(<DataPrivacySection accountDeletionEnabled needsNewInvite={false} storageUsedBytes={42 * MB} />);

    expect(screen.getByText("Storage")).toBeTruthy();
    expect(screen.getByText("42 of 100 MB used")).toBeTruthy();
    expect(screen.getByText("Saved PDFs and uploads in progress. Delete a PDF to free up space.")).toBeTruthy();
  });

  it("shows 0 for a new account", () => {
    render(<DataPrivacySection accountDeletionEnabled needsNewInvite={false} storageUsedBytes={0} />);

    expect(screen.getByText("0 of 100 MB used")).toBeTruthy();
  });

  it("is left out when the space could not be read", () => {
    render(<DataPrivacySection accountDeletionEnabled needsNewInvite={false} storageUsedBytes={null} />);

    expect(screen.queryByText("Storage")).toBeNull();
    expect(screen.getByText("Export everything")).toBeTruthy();
  });
});

describe("the settings loader", () => {
  type Section = ReactElement<{ storageUsedBytes: number | null }>;

  async function dataSection() {
    const page = (await SettingsContent({})) as ReactElement<{ children: ReactNode }>;
    return Children.toArray(page.props.children).find(
      (child) => isValidElement(child) && child.type === DataPrivacySection,
    ) as Section;
  }

  it("passes on this student's saved PDFs plus uploads in progress", async () => {
    mocks.usedStorageBytes.mockResolvedValue({ saved: 40 * MB, pending: 2 * MB });

    expect((await dataSection()).props.storageUsedBytes).toBe(42 * MB);
    expect(mocks.usedStorageBytes).toHaveBeenCalledExactlyOnceWith("kim");
  });

  it("still loads the page when the space can't be read", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    mocks.usedStorageBytes.mockRejectedValue(new Error("database is away"));

    expect((await dataSection()).props.storageUsedBytes).toBeNull();
    expect(JSON.stringify(warn.mock.calls)).toContain("database is away");
  });
});
