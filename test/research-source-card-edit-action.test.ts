import { beforeEach, describe, expect, it, vi } from "vitest";

// The editor's save: what reaches the database is the stored card's locations,
// never the client's.

const mocks = vi.hoisted(() => ({
  requireUser: vi.fn(),
  revalidatePath: vi.fn(),
  readOwnedSource: vi.fn(),
  updateSourceCard: vi.fn(),
  completeStructured: vi.fn(),
}));

vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidatePath }));
vi.mock("@/src/lib/db/client", () => ({ prisma: {} }));
vi.mock("@/src/server/auth/session", () => ({
  requireOnboardedAppUser: mocks.requireUser,
}));
vi.mock("@/src/features/research/server/sources", () => ({
  readOwnedSource: mocks.readOwnedSource,
  updateSourceCard: mocks.updateSourceCard,
}));
vi.mock("@/src/features/research/server/projects", () => ({ readOwnedProject: vi.fn() }));
vi.mock("@/src/features/research/server/source-cards", () => ({}));
vi.mock("@/src/features/study-partner/server/chain", () => ({ isAnyChatProviderConfigured: vi.fn() }));
vi.mock("@/src/lib/ai/gemini/client", () => ({ isGeminiConfigured: vi.fn() }));
vi.mock("@/src/features/settings/server/read", () => ({ readPreferences: vi.fn() }));
vi.mock("@/src/features/documents/server/grounding", () => ({
  buildDocumentGroundingContext: vi.fn(),
  documentGroundingSelect: {},
}));
vi.mock("@/src/lib/supabase/server", () => ({ createServerSupabaseClient: vi.fn() }));
vi.mock("@/src/features/usage/server/meter", () => ({
  runMetered: vi.fn(),
  isUsageLimitError: () => false,
}));
vi.mock("@/src/features/usage/server/period", () => ({ getUsageSnapshotForUser: vi.fn() }));
vi.mock("@/src/lib/ai/providers/index", () => ({
  completeStructured: mocks.completeStructured,
}));

import { updateSourceCardAction } from "@/src/features/research/actions/source-cards";
import { cardVersion } from "@/src/features/research/domain/source-card";

const stored = {
  objective: "O",
  rulesVersion: 2,
  pageCount: 10,
  printedPages: { a: "45", b: "46" },
  findings: [
    { claim: "A", pageRef: "", id: "a", quote: "quote a words", pdfPage: 3, section: null },
    { claim: "B", pageRef: "", id: "b", quote: "quote b words", pdfPage: 4, section: null },
  ],
};

async function submit(card: unknown) {
  const data = new FormData();
  data.set("sourceId", "s1");
  data.set("card", JSON.stringify(card));
  data.set("cardVersion", cardVersion(await mocks.readOwnedSource()));
  return updateSourceCardAction({}, data);
}

beforeEach(() => {
  for (const mock of Object.values(mocks)) {
    mock.mockReset();
  }
  mocks.requireUser.mockResolvedValue({ id: "user-1" });
  mocks.readOwnedSource.mockResolvedValue({ id: "s1", projectId: "p1", sourceCard: stored });
  mocks.updateSourceCard.mockResolvedValue("saved");
});

describe("saving a hand-edited card", () => {
  it("ignores a tampered quote, page, section, id, pageCount and printedPages", async () => {
    await submit({
      objective: "O",
      pageCount: 999,
      printedPages: { a: "1" },
      findings: [
        { claim: "A edited", id: "a", quote: "x", pdfPage: 99, section: "Evil" },
        { claim: "New", id: "not-mine", quote: "y", pdfPage: 5 },
      ],
    });

    const [, , saved] = mocks.updateSourceCard.mock.calls[0];

    expect(saved.findings[0]).toMatchObject({
      claim: "A edited",
      id: "a",
      quote: "quote a words",
      pdfPage: 3,
      section: null,
    });
    expect(saved.findings[1]).toMatchObject({ quote: "", pdfPage: null, section: null });
    expect(saved.findings[1].id).not.toBe("not-mine");
    expect(saved.findings[1].id).toBeTruthy();
    expect(saved.pageCount).toBe(10);
    expect(saved.printedPages).toEqual({ a: "45" });
  });

  it("stores the stored card's rules version, not the current one", async () => {
    await submit({ objective: "O", findings: [{ claim: "A", id: "a" }] });

    expect(mocks.updateSourceCard.mock.calls[0][2].rulesVersion).toBe(2);
  });

  it("keeps the page on a card edited by hand before pages were told apart", async () => {
    mocks.readOwnedSource.mockResolvedValue({
      id: "s1",
      projectId: "p1",
      cardEditedAt: new Date("2026-12-01"),
      sourceCard: { objective: "O", findings: [{ claim: "A", pageRef: "p. 7", id: "a" }] },
    });

    await submit({ objective: "O", findings: [{ claim: "A", id: "a", typedPage: null }] });

    expect(mocks.updateSourceCard.mock.calls[0][2].findings[0]).toMatchObject({ pageRef: "p. 7", typedPage: "p. 7" });
  });

  it("keeps the student's page from an editor whose card was regenerated meanwhile", async () => {
    await submit({ objective: "O", findings: [
      { claim: "", id: "gone", typedPage: null, openedPage: "p. 1" },
      { claim: "Mine", id: "old", typedPage: null, openedPage: " p. 9 " },
      { claim: "Not text", id: "old2", typedPage: null, openedPage: 9 },
    ] });

    const [, , saved] = mocks.updateSourceCard.mock.calls[0];

    expect(saved.findings.map((finding: { typedPage: unknown }) => finding.typedPage)).toEqual(["p. 9", null]);
    expect(JSON.stringify(saved)).not.toContain("openedPage");
  });

  it("keeps a page typed in another tab for a finding reworded in this one", async () => {
    mocks.readOwnedSource.mockResolvedValue({
      id: "s1", projectId: "p1", cardEditedAt: new Date("2026-12-25"),
      sourceCard: { objective: "O", findings: [
        { claim: "A", id: "old-0", pageRef: "", typedPage: "p. 9" }, { claim: "B", id: "old-1", pageRef: "p. 1", typedPage: "p. 10" },
        { claim: "C", id: "old-2", pageRef: "p. 1", typedPage: null },
      ] },
    });

    // B was removed here, so its page must not land on C.
    await submit({ objective: "O", findings: [
      { claim: "A reworded", id: "old-0", pageRef: "", typedPage: null },
      { claim: "C reworded", id: "old-2", pageRef: "p. 1", typedPage: null },
    ] });

    const [, , saved] = mocks.updateSourceCard.mock.calls[0];

    expect(saved.findings.map((finding: { id: string; typedPage: unknown }) => [finding.id, finding.typedPage]))
      .toEqual([["old-0", "p. 9"], ["old-2", null]]);
  });

  it("makes no model call", async () => {
    await submit({ objective: "O", findings: [{ claim: "A", id: "a" }] });

    expect(mocks.completeStructured).not.toHaveBeenCalled();
  });
});
