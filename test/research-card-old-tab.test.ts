import { beforeEach, describe, expect, it, vi } from "vitest";

// An old tab, or a slow reading, must never overwrite a newer card. The real
// actions run on the real writes, over one stored row whose `updateMany`
// compares its `where` as the database does.

const mocks = vi.hoisted(() => ({
  row: null as null | Record<string, unknown>,
  readText: vi.fn(),
  readPdf: vi.fn(),
  settled: vi.fn(),
  revalidatePath: vi.fn(),
}));

vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidatePath }));
vi.mock("@/src/server/auth/session", () => ({
  requireOnboardedAppUser: async () => ({ id: "user-1", timeZone: "Asia/Manila" }),
}));
vi.mock("@/src/lib/db/client", () => {
  const same = (a: unknown, b: unknown) =>
    a instanceof Date && b instanceof Date ? a.getTime() === b.getTime() : a === b;
  const matches = (where: Record<string, unknown>) =>
    mocks.row !== null && Object.entries(where).every(([key, value]) => same(mocks.row?.[key], value));

  return {
    prisma: {
      researchSource: {
        findFirst: async ({ where }: { where: Record<string, unknown> }) => (matches(where) ? { ...mocks.row } : null),
        findMany: async () => (mocks.row && mocks.row.sourceCard === null ? [{ ...mocks.row }] : []),
        count: async ({ where }: { where: Record<string, unknown> }) => (matches(where) ? 1 : 0),
        updateMany: async ({ where, data }: { where: Record<string, unknown>; data: object }) => {
          if (!matches(where)) return { count: 0 };
          mocks.row = { ...mocks.row, ...data };
          return { count: 1 };
        },
      },
    },
  };
});
vi.mock("@/src/features/documents/server/uploads", () => ({ finishPdfUpload: vi.fn() }));
vi.mock("@/src/features/research/server/projects", () => ({
  readOwnedProject: async () => ({ id: "p1", researchQuestion: null, field: null }),
}));
vi.mock("@/src/features/research/server/source-cards", () => ({
  generateSourceCardFromText: mocks.readText,
  generateSourceCardFromPdf: mocks.readPdf,
}));
vi.mock("@/src/features/study-partner/server/chain", () => ({ isAnyChatProviderConfigured: () => true }));
vi.mock("@/src/lib/ai/gemini/client", () => ({ isGeminiConfigured: () => true }));
vi.mock("@/src/features/settings/server/read", () => ({ readPreferences: async () => ({ preferredProvider: "GROQ" }) }));
vi.mock("@/src/features/research/server/source-card-cost", () => ({ sourceCardEstimate: () => ({ credits: 4 }) }));
vi.mock("@/src/features/documents/server/grounding", () => ({
  buildDocumentGroundingContext: async () => ({ file: { mimeType: "application/pdf", dataBase64: "JVBERi0=" } }),
  documentGroundingSelect: {},
}));
vi.mock("@/src/lib/supabase/server", () => ({ createServerSupabaseClient: async () => ({}) }));
vi.mock("@/src/features/usage/server/period", () => ({ getUsageSnapshotForUser: vi.fn() }));
// The real one charges nothing for work that throws, when asked to.
vi.mock("@/src/features/usage/server/meter", () => ({
  isUsageLimitError: () => false,
  runMetered: async (input: { waiveOnFailure?: boolean }, work: () => Promise<unknown>) => {
    try {
      const value = await work();
      mocks.settled(4);
      return { value, usage: {} };
    } catch (error) {
      mocks.settled(input.waiveOnFailure ? 0 : 4);
      throw error;
    }
  },
}));

import {
  generateNextMissingCardAction,
  generateSourceCardAction,
  generateSourceCardFromPdfAction,
  updateSourceCardAction,
} from "@/src/features/research/actions/source-cards";
import { cardVersion } from "@/src/features/research/domain/source-card";

const CHANGED = "This card changed since you opened it. Copy what you need, then reload the page.";
const READ_LATE =
  "This card changed while the AI was reading the paper, so the new reading wasn't saved. You weren't charged. Reload the page to see the latest card.";
const OLD_PAGE =
  "This card changed since you opened this page. Nothing was read and you weren't charged. Reload the page, then try again.";

const finding = (claim: string) => ({ claim, pageRef: "", typedPage: null, id: "a", quote: "", pdfPage: null, section: null });
const reading = (objective: string) => ({
  value: { objective, findings: [] }, provider: "GROQ", model: "m", degradedGrounding: false, partialRead: false,
});
const version = () => cardVersion(mocks.row as never);
const objective = () => (mocks.row?.sourceCard as { objective: string } | null)?.objective;

function form(values: Record<string, string | undefined>) {
  const data = new FormData();
  data.set("sourceId", "s1");
  data.set("quotedCredits", "4");
  for (const [key, value] of Object.entries(values)) {
    if (value !== undefined) data.set(key, value);
  }
  return data;
}

const edit = (text: string, opened: string | undefined) =>
  updateSourceCardAction({}, form({
    cardVersion: opened, card: JSON.stringify({ objective: text, findings: [finding("A")] }),
  }));
const reread = (opened: string | undefined) =>
  generateSourceCardAction({}, form({ regenerate: "true", cardVersion: opened }));

beforeEach(() => {
  vi.useFakeTimers({ now: new Date("2026-12-25T10:00:00.000Z"), toFake: ["Date"] });
  mocks.readText.mockReset().mockImplementation(async () => reading("New reading"));
  mocks.readPdf.mockReset().mockImplementation(async () => reading("New reading"));
  mocks.settled.mockReset();
  mocks.row = {
    id: "s1", userId: "user-1", projectId: "p1", title: "Paper", documentId: "d1",
    sourceCard: { objective: "First", findings: [finding("A")] },
    cardGeneratedAt: new Date("2026-12-20T00:00:00.000Z"), cardEditedAt: null,
    document: { id: "d1", extractionStatus: "READY", extractedText: "x".repeat(4000) },
  };
  return () => vi.useRealTimers();
});

const later = () => vi.advanceTimersByTime(60_000);

describe("saving a card by hand", () => {
  it("saves nothing when another tab saved first", async () => {
    const opened = version();
    expect(await edit("Tab one", opened)).toEqual({ saved: true });
    later();

    expect(await edit("Tab two", opened)).toEqual({ message: CHANGED });
    expect(objective()).toBe("Tab one");
  });

  it("saves nothing when the paper was read again first", async () => {
    const opened = version();
    expect(await reread(opened)).toEqual({ saved: true });

    expect(await edit("Mine", opened)).toEqual({ message: CHANGED });
    expect(objective()).toBe("New reading");
  });

  it("lets only one of two saves at the same moment win", async () => {
    const opened = version();
    const results = await Promise.all([edit("One", opened), edit("Two", opened)]);

    expect(results.filter((result) => result.saved)).toHaveLength(1);
    expect(results.filter((result) => result.message === CHANGED)).toHaveLength(1);
  });

  it("saves again from the same tab, with the version the page then shows", async () => {
    await edit("One", version());
    later();

    expect(await edit("Two", version())).toEqual({ saved: true });
    expect(objective()).toBe("Two");
  });

  it.each([undefined, "", "nonsense"])("refuses an editor that can't show which card it had (%s)", async (opened) => {
    expect(await edit("Mine", opened)).toEqual({ message: CHANGED });
    expect(objective()).toBe("First");
  });

  it("still says so when the source is gone", async () => {
    const opened = version();
    mocks.row = null;

    expect(await edit("Mine", opened)).toEqual({ message: "That source could not be found." });
  });
});

describe("a reading that finishes late", () => {
  /** The student saves an edit while the AI reads. */
  const editMeanwhile = (opened: string) => async () => {
    expect(await edit("Mine", opened)).toEqual({ saved: true });
    return reading("New reading");
  };

  it("never erases an edit made while it ran, and costs nothing", async () => {
    const opened = version();
    mocks.readText.mockImplementation(editMeanwhile(opened));

    expect(await reread(opened)).toEqual({ message: READ_LATE });
    expect(objective()).toBe("Mine");
    expect(mocks.row?.cardEditedAt).toBeInstanceOf(Date);
    expect(mocks.settled.mock.calls).toEqual([[0]]);
  });

  it("holds for a PDF that Gemini reads", async () => {
    mocks.row = { ...mocks.row, document: { id: "d1", extractionStatus: "INSUFFICIENT", extractedText: "" } };
    const opened = version();
    mocks.readPdf.mockImplementation(editMeanwhile(opened));

    expect(await generateSourceCardFromPdfAction({}, form({ confirmed: "true", cardVersion: opened })))
      .toEqual({ message: READ_LATE });
    expect(objective()).toBe("Mine");
    expect(mocks.settled.mock.calls).toEqual([[0]]);
  });

  it("holds for a paper read as part of a batch", async () => {
    mocks.row = { ...mocks.row, sourceCard: null, cardGeneratedAt: null };
    mocks.readText.mockImplementation(async () => {
      mocks.row = { ...mocks.row, sourceCard: { objective: "Other tab" }, cardGeneratedAt: new Date() };
      return reading("New reading");
    });

    expect(await generateNextMissingCardAction("p1", [], undefined, 4))
      .toMatchObject({ status: "skipped", message: READ_LATE });
    expect(objective()).toBe("Other tab");
    expect(mocks.settled.mock.calls).toEqual([[0]]);
  });

  it("still saves and charges when nothing changed", async () => {
    expect(await reread(version())).toEqual({ saved: true });
    expect(objective()).toBe("New reading");
    expect(mocks.settled.mock.calls).toEqual([[4]]);
  });
});

describe("reading again from an old tab", () => {
  it("reads nothing when the card changed since the page was opened", async () => {
    const opened = version();
    await edit("Mine", opened);

    expect(await reread(opened)).toEqual({ message: OLD_PAGE });
    expect(await reread(undefined)).toEqual({ message: OLD_PAGE });
    expect(mocks.readText).not.toHaveBeenCalled();
    expect(mocks.settled).not.toHaveBeenCalled();
    expect(objective()).toBe("Mine");
  });

  it("reads nothing for a scanned PDF either, before asking to spend a request", async () => {
    mocks.row = { ...mocks.row, document: { id: "d1", extractionStatus: "INSUFFICIENT", extractedText: "" } };
    const opened = version();
    await edit("Mine", opened);

    expect(await generateSourceCardFromPdfAction({}, form({ cardVersion: opened }))).toEqual({ message: OLD_PAGE });
    expect(mocks.readPdf).not.toHaveBeenCalled();
  });
});
