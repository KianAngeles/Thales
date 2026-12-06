// @vitest-environment jsdom

import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import ResearchPage from "@/app/(app)/research/page";

const mocks = vi.hoisted(() => ({
  listProjects: vi.fn(), listSources: vi.fn(), findProjects: vi.fn(), findSections: vi.fn(),
}));

vi.mock("@/src/lib/db/client", () => ({
  prisma: {
    researchProject: { findMany: mocks.findProjects },
    researchSection: { findMany: mocks.findSections },
  },
}));
vi.mock("@/src/server/auth/session", () => ({ requireOnboardedAppUser: async () => ({ id: "owner" }) }));
vi.mock("@/src/features/settings/server/read", () => ({ readPreferences: async () => ({ researchCitationStyle: "APA7" }) }));
vi.mock("@/src/features/research/server/projects", () => ({ listProjects: mocks.listProjects }));
vi.mock("@/src/features/research/server/sources", () => ({ listSources: mocks.listSources }));
vi.mock("@/src/features/research/server/chats", () => ({ listRecentResearchChats: async () => [] }));
vi.mock("@/src/features/research/ui/research-landing-composer", () => ({ ResearchLandingComposer: () => null }));
vi.mock("@/src/features/research/ui/research-library", () => ({ ResearchLibrary: () => null }));
vi.mock("@/src/features/research/ui/scholar-search", () => ({ ScholarSearch: () => null }));
vi.mock("@/src/ui/app/notice-toast", () => ({ NoticeToast: () => null }));

beforeEach(() => {
  mocks.listProjects.mockResolvedValue([{ id: "project-1", title: "Sleep study", phase: "SOURCES", archivedAt: null }]);
  mocks.findProjects.mockResolvedValue([{ id: "project-1", subQuestions: [], artifacts: [] }]);
  mocks.findSections.mockResolvedValue([]);
});
afterEach(cleanup);

it("shows the workspace's missing publication year warning instead of generic phase guidance", async () => {
  mocks.listSources.mockResolvedValue(Array.from({ length: 12 }, (_, index) => ({
    id: "source-" + index, title: "Study " + index, authors: [], year: index < 3 ? null : 2017 + index - 3,
    access: "FULL_TEXT", state: "READ", sourceCard: { rulesVersion: 2, objective: "Measure recall" },
  })));

  render(await ResearchPage({ searchParams: Promise.resolve({}) }));
  const next = screen.getByRole("region", { name: "Next step" });
  expect(within(next).getByRole("link", { name: "3 sources have no publication year" }).getAttribute("href"))
    .toBe("/research/project-1?panel=sources");
  expect(screen.queryByText("Add the literature you are working from")).toBeNull();
  expect(mocks.listSources).toHaveBeenCalledWith("owner", "project-1");
});

it("hides Next step when the workspace has no warning", async () => {
  mocks.listSources.mockResolvedValue([]);
  render(await ResearchPage({ searchParams: Promise.resolve({}) }));
  expect(screen.queryByRole("region", { name: "Next step" })).toBeNull();
});
