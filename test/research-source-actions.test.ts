import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  ResearchNoteKind,
  ResearchSourceState,
  UsageFeature,
} from "@prisma/client";

// The action boundary for sources and notes.
//
// Two rules get their teeth here rather than in the schema: a QUOTE must carry
// a source that is really the caller's (data-model.md §6 puts this in the
// action layer deliberately), and metadata extraction must never be able to
// fail an add.

const mocks = vi.hoisted(() => ({
  requireUser: vi.fn(),
  revalidatePath: vi.fn(),
  readOwnedProject: vi.fn(),
  readOwnedSource: vi.fn(),
  createManualSource: vi.fn(),
  addUploadedSource: vi.fn(),
  applyExtractedMetadata: vi.fn(),
  confirmMetadata: vi.fn(),
  setTriage: vi.fn(),
  deleteSource: vi.fn(),
  reorderSources: vi.fn(),
  refreshAccessTier: vi.fn(),
  extractSourceMetadata: vi.fn(),
  createNote: vi.fn(),
  updateNote: vi.fn(),
  deleteNote: vi.fn(),
  resolveNoteSource: vi.fn(),
  readPreferences: vi.fn(),
  runMetered: vi.fn(),
  estimateGeneration: vi.fn(),
}));

vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidatePath }));
vi.mock("@/src/lib/db/client", () => ({ prisma: {} }));
vi.mock("@/src/server/auth/session", () => ({
  requireOnboardedAppUser: mocks.requireUser,
}));
vi.mock("@/src/features/research/server/projects", () => ({
  readOwnedProject: mocks.readOwnedProject,
}));
vi.mock("@/src/features/research/server/sources", () => ({
  readOwnedSource: mocks.readOwnedSource,
  createManualSource: mocks.createManualSource,
  addUploadedSource: mocks.addUploadedSource,
  applyExtractedMetadata: mocks.applyExtractedMetadata,
  confirmMetadata: mocks.confirmMetadata,
  setTriage: mocks.setTriage,
  deleteSource: mocks.deleteSource,
  reorderSources: mocks.reorderSources,
  refreshAccessTier: mocks.refreshAccessTier,
}));
vi.mock("@/src/features/research/server/metadata-extraction", () => ({
  extractSourceMetadata: mocks.extractSourceMetadata,
}));
vi.mock("@/src/features/research/server/notes", () => ({
  createNote: mocks.createNote,
  updateNote: mocks.updateNote,
  deleteNote: mocks.deleteNote,
  resolveNoteSource: mocks.resolveNoteSource,
}));
vi.mock("@/src/features/settings/server/read", () => ({
  readPreferences: mocks.readPreferences,
}));
vi.mock("@/src/features/usage/domain/estimates", () => ({
  estimateGeneration: mocks.estimateGeneration,
}));
vi.mock("@/src/features/usage/server/meter", async () => {
  const actual = await vi.importActual<
    typeof import("@/src/features/usage/server/meter")
  >("@/src/features/usage/server/meter");

  return { ...actual, runMetered: mocks.runMetered };
});

import { UsageLimitError } from "@/src/features/usage/server/meter";
import {
  addManualSourceAction,
  addUploadedSourceAction,
  confirmSourceMetadataAction,
  setSourceTriageAction,
} from "@/src/features/research/actions/sources";
import { createNoteAction } from "@/src/features/research/actions/notes";

function sourceForm(overrides: Record<string, string> = {}) {
  const form = new FormData();
  form.set("projectId", "p1");
  form.set("title", "Teacher workload and burnout");
  for (const [key, value] of Object.entries(overrides)) {
    form.set(key, value);
  }
  return form;
}

function pdf(name: string) {
  return new File([new Uint8Array([37, 80, 68, 70])], name, {
    type: "application/pdf",
  });
}

/**
 * The upload form as the dialog submits it: one `projectId` and one or more
 * `file` entries under the same name. Defaults to a single PDF, so the
 * one-file path stays the one most of these tests exercise.
 */
function uploadForm(...names: string[]) {
  const form = new FormData();
  form.set("projectId", "p1");

  for (const name of names.length > 0 ? names : ["burnout.pdf"]) {
    form.append("file", pdf(name));
  }

  return form;
}

function noteForm(overrides: Record<string, string> = {}) {
  const form = new FormData();
  form.set("projectId", "p1");
  form.set("kind", ResearchNoteKind.IDEA);
  form.set("content", "Nobody has looked at Region IV-A.");
  for (const [key, value] of Object.entries(overrides)) {
    form.set(key, value);
  }
  return form;
}

beforeEach(() => {
  for (const mock of Object.values(mocks)) {
    mock.mockReset();
  }
  mocks.requireUser.mockResolvedValue({ id: "user-1", timeZone: "Asia/Manila" });
  mocks.readOwnedProject.mockResolvedValue({ id: "p1" });
  mocks.readOwnedSource.mockResolvedValue({
    id: "s1",
    projectId: "p1",
    document: { extractedText: "x".repeat(4000), extractionStatus: "READY" },
  });
  mocks.createManualSource.mockResolvedValue({ ok: true, id: "s1" });
  mocks.addUploadedSource.mockResolvedValue({ ok: true, id: "s1" });
  mocks.applyExtractedMetadata.mockResolvedValue(true);
  mocks.confirmMetadata.mockResolvedValue(true);
  mocks.refreshAccessTier.mockResolvedValue(true);
  mocks.setTriage.mockResolvedValue(true);
  mocks.createNote.mockResolvedValue({ id: "n1" });
  // Faithful to the real contract rather than a flat value: resolveNoteSource
  // returns null when no source was named at all, and a mock that handed back
  // a source regardless would let a free-standing idea silently acquire one.
  mocks.resolveNoteSource.mockImplementation(
    async (_userId: string, projectId: string, sourceId?: string | null) =>
      sourceId ? { id: sourceId, projectId } : null,
  );
  mocks.readPreferences.mockResolvedValue({ preferredProvider: "GROQ" });
  mocks.estimateGeneration.mockReturnValue({ credits: 1 });
  mocks.runMetered.mockImplementation(
    async (_options: unknown, work: () => unknown) => ({
      value: await work(),
      usage: {},
    }),
  );
  mocks.extractSourceMetadata.mockResolvedValue({
    title: "Teacher workload and burnout",
    authors: [{ family: "Reyes", given: "A." }],
    year: 2019,
    publication: "Philippine Journal of Education",
    doi: "",
    metadataVerified: false,
  });
});

describe("adding a source", () => {
  it("refuses a project that is not the caller's", async () => {
    mocks.readOwnedProject.mockResolvedValue(null);

    const state = await addManualSourceAction({}, sourceForm());

    expect(state.message).toBeTruthy();
    expect(mocks.createManualSource).not.toHaveBeenCalled();
  });

  it("reports the cap in words rather than a bare failure", async () => {
    mocks.createManualSource.mockResolvedValue({ ok: false, reason: "cap" });

    const state = await addManualSourceAction({}, sourceForm());

    expect(state.message).toMatch(/50|fifty/i);
  });

  it("rejects a source with no title", async () => {
    const state = await addManualSourceAction({}, sourceForm({ title: "  " }));

    expect(state.fieldErrors?.title).toBeTruthy();
    expect(mocks.createManualSource).not.toHaveBeenCalled();
  });
});

describe("metadata extraction behind an upload", () => {
  it("fills the citation in when it can", async () => {
    await addUploadedSourceAction({}, uploadForm());

    expect(mocks.applyExtractedMetadata).toHaveBeenCalledWith(
      "user-1",
      "s1",
      expect.objectContaining({ title: "Teacher workload and burnout" }),
    );
  });

  it("leaves the source unverified", async () => {
    // A wrong auto-filled citation is worse than a blank one, so nothing
    // machine-written is ever marked confirmed. applyExtractedMetadata has no
    // parameter that could say otherwise.
    await addUploadedSourceAction({}, uploadForm());

    expect(mocks.confirmMetadata).not.toHaveBeenCalled();
  });

  it("still succeeds when extraction finds nothing", async () => {
    mocks.extractSourceMetadata.mockResolvedValue(null);

    const state = await addUploadedSourceAction({}, uploadForm());

    expect(state.sourceId).toBe("s1");
    expect(mocks.applyExtractedMetadata).not.toHaveBeenCalled();
  });

  it("still succeeds when extraction throws", async () => {
    // The upload is what the student asked for. A nicety layered on top must
    // not be able to fail it.
    mocks.extractSourceMetadata.mockRejectedValue(new Error("provider down"));

    const state = await addUploadedSourceAction({}, uploadForm());

    expect(state.sourceId).toBe("s1");
    expect(state.message).toBeUndefined();
  });

  it("still succeeds when writing the metadata back fails", async () => {
    mocks.applyExtractedMetadata.mockRejectedValue(new Error("write failed"));

    const state = await addUploadedSourceAction({}, uploadForm());

    expect(state.sourceId).toBe("s1");
  });

  it("does not attempt extraction when the add itself failed", async () => {
    mocks.addUploadedSource.mockResolvedValue({ ok: false, reason: "cap" });

    await addUploadedSourceAction({}, uploadForm());

    expect(mocks.extractSourceMetadata).not.toHaveBeenCalled();
  });
});

describe("metadata extraction is metered like everything else", () => {
  it("runs inside runMetered", async () => {
    // Obligation 6 has no exception for background work. The "who asked"
    // property decides which provider may be spent, not whether the spend is
    // counted — and an unmetered call is a hole in the allowance that is
    // otherwise completely silent.
    await addUploadedSourceAction({}, uploadForm());

    expect(mocks.runMetered).toHaveBeenCalledTimes(1);
  });

  it("charges its own feature rather than the one for cards", async () => {
    // Folding it into RESEARCH_SOURCE_CARD would bill an upload as a card.
    // Metadata runs on every upload and a card is an explicit, rarer action,
    // so the /settings breakdown would report cards costing several times
    // what they do — the exact failure D7 split the features to avoid.
    await addUploadedSourceAction({}, uploadForm());

    expect(mocks.runMetered.mock.calls[0][0]).toEqual(
      expect.objectContaining({
        userId: "user-1",
        feature: UsageFeature.RESEARCH_SOURCE_METADATA,
      }),
    );
  });

  it("gates the meter around the call rather than beside it", async () => {
    mocks.runMetered.mockImplementation(async () => {
      throw new Error("allowance check ran, extraction must not have");
    });

    await addUploadedSourceAction({}, uploadForm());

    expect(mocks.extractSourceMetadata).not.toHaveBeenCalled();
  });

  it("lets the upload succeed when the allowance is gone", async () => {
    // The student asked for the upload, not for this. Running out of credits
    // mid-afternoon should cost them a filled-in citation, never the PDF.
    mocks.runMetered.mockRejectedValue(new UsageLimitError({} as never));

    const state = await addUploadedSourceAction({}, uploadForm());

    expect(state.sourceId).toBe("s1");
    expect(state.message).toBeUndefined();
  });

  it("places no hold when there is nothing to read", async () => {
    // A source with no document never reaches a provider, so it must not
    // reserve credits to discover that.
    mocks.readOwnedSource.mockResolvedValue({
      id: "s1",
      projectId: "p1",
      document: null,
    });

    await addUploadedSourceAction({}, uploadForm());

    expect(mocks.runMetered).not.toHaveBeenCalled();
  });
});

describe("confirming metadata", () => {
  it("is the only thing that marks a citation verified", async () => {
    await confirmSourceMetadataAction(
      {},
      sourceForm({ sourceId: "s1", year: "2019" }),
    );

    expect(mocks.confirmMetadata).toHaveBeenCalledWith(
      "user-1",
      "s1",
      expect.objectContaining({ title: "Teacher workload and burnout" }),
    );
  });

  it("refuses a source that is not the caller's", async () => {
    mocks.readOwnedSource.mockResolvedValue(null);

    const state = await confirmSourceMetadataAction(
      {},
      sourceForm({ sourceId: "s1" }),
    );

    expect(state.message).toBeTruthy();
    expect(mocks.confirmMetadata).not.toHaveBeenCalled();
  });

  it("validates the citation rather than trusting the form", async () => {
    const state = await confirmSourceMetadataAction(
      {},
      sourceForm({ sourceId: "s1", title: "   " }),
    );

    expect(state.fieldErrors?.title).toBeTruthy();
    expect(mocks.confirmMetadata).not.toHaveBeenCalled();
  });
});

describe("triage", () => {
  it("requires a reason to exclude", async () => {
    const state = await setSourceTriageAction(
      {},
      sourceForm({ sourceId: "s1", state: ResearchSourceState.EXCLUDED }),
    );

    expect(state.message ?? state.fieldErrors?.exclusionReason).toBeTruthy();
    expect(mocks.setTriage).not.toHaveBeenCalled();
  });

  it("accepts an exclusion that gives one", async () => {
    await setSourceTriageAction(
      {},
      sourceForm({
        sourceId: "s1",
        state: ResearchSourceState.EXCLUDED,
        exclusionReason: "Population is primary school, not secondary.",
      }),
    );

    expect(mocks.setTriage).toHaveBeenCalledTimes(1);
  });
});

describe("a QUOTE note needs a source that is really the caller's", () => {
  it("refuses a quote with no source at all", async () => {
    const state = await createNoteAction(
      {},
      noteForm({ kind: ResearchNoteKind.QUOTE, content: "Workload predicted it." }),
    );

    expect(state.message ?? state.fieldErrors?.sourceId).toBeTruthy();
    expect(mocks.createNote).not.toHaveBeenCalled();
  });

  it("refuses a quote naming a source that is not theirs", async () => {
    // The schema only sees a non-empty string. Whether that id is a source
    // the caller owns, in the project they are writing into, is a question
    // only the action can ask — which is why §6 puts this rule here.
    mocks.resolveNoteSource.mockResolvedValue(null);

    const state = await createNoteAction(
      {},
      noteForm({
        kind: ResearchNoteKind.QUOTE,
        content: "Workload predicted it.",
        sourceId: "someone-elses",
      }),
    );

    expect(state.message ?? state.fieldErrors?.sourceId).toBeTruthy();
    expect(mocks.createNote).not.toHaveBeenCalled();
  });

  it("accepts a quote against a source they own", async () => {
    await createNoteAction(
      {},
      noteForm({
        kind: ResearchNoteKind.QUOTE,
        content: "Workload predicted it.",
        sourceId: "s1",
        pageRef: "p. 12",
      }),
    );

    expect(mocks.createNote).toHaveBeenCalledWith(
      "user-1",
      "p1",
      expect.objectContaining({ sourceId: "s1", pageRef: "p. 12" }),
    );
  });

  it("checks a source named on a non-quote note too", async () => {
    // A PARAPHRASE against a foreign source is the same hole with a
    // different label on it.
    mocks.resolveNoteSource.mockResolvedValue(null);

    const state = await createNoteAction(
      {},
      noteForm({ kind: ResearchNoteKind.PARAPHRASE, sourceId: "someone-elses" }),
    );

    expect(state.message ?? state.fieldErrors?.sourceId).toBeTruthy();
    expect(mocks.createNote).not.toHaveBeenCalled();
  });

  it("saves a free-standing idea with no source", async () => {
    await createNoteAction({}, noteForm());

    expect(mocks.createNote).toHaveBeenCalledWith(
      "user-1",
      "p1",
      expect.objectContaining({ sourceId: null }),
    );
  });

  it("refuses a project that is not the caller's", async () => {
    mocks.readOwnedProject.mockResolvedValue(null);

    const state = await createNoteAction({}, noteForm());

    expect(state.message).toBeTruthy();
    expect(mocks.createNote).not.toHaveBeenCalled();
  });

  it("refreshes the workspace after saving", async () => {
    await createNoteAction({}, noteForm());

    expect(mocks.revalidatePath).toHaveBeenCalledWith("/research/p1");
  });
});

describe("the access tier is re-derived when its inputs change", () => {
  // access-tier.ts derives the tier from what is stored. Two writes can change
  // one of its inputs — pasting an abstract moves a source from METADATA_ONLY
  // to ABSTRACT_ONLY — and before this the column was written once at creation
  // and never revisited, so the badge could only ever understate.

  it("re-derives after the student confirms a citation", async () => {
    await confirmSourceMetadataAction(
      {},
      sourceForm({ sourceId: "s1", abstract: "We surveyed 412 teachers..." }),
    );

    expect(mocks.refreshAccessTier).toHaveBeenCalledWith("user-1", "s1");
  });

  it("re-derives after the metadata pass writes something", async () => {
    await addUploadedSourceAction({}, uploadForm());

    expect(mocks.refreshAccessTier).toHaveBeenCalledWith("user-1", "s1");
  });

  it("does not re-derive when the confirm was rejected", async () => {
    // Nothing was written, so nothing changed. Re-deriving here would be a
    // query issued to reach the same answer.
    const state = await confirmSourceMetadataAction(
      {},
      sourceForm({ sourceId: "s1", title: "  " }),
    );

    expect(state.fieldErrors?.title).toBeTruthy();
    expect(mocks.refreshAccessTier).not.toHaveBeenCalled();
  });

  it("carries the abstract through to the write", async () => {
    // The field that makes ABSTRACT_ONLY reachable at all. Nothing else in
    // the app writes this column.
    await confirmSourceMetadataAction(
      {},
      sourceForm({ sourceId: "s1", abstract: "We surveyed 412 teachers..." }),
    );

    expect(mocks.confirmMetadata).toHaveBeenCalledWith(
      "user-1",
      "s1",
      expect.objectContaining({ abstract: "We surveyed 412 teachers..." }),
    );
  });
});

describe("uploading several PDFs at once", () => {
  it("adds every file, in the order they were picked", async () => {
    mocks.addUploadedSource
      .mockResolvedValueOnce({ ok: true, id: "s1" })
      .mockResolvedValueOnce({ ok: true, id: "s2" })
      .mockResolvedValueOnce({ ok: true, id: "s3" });

    const state = await addUploadedSourceAction(
      {},
      uploadForm("a.pdf", "b.pdf", "c.pdf"),
    );

    expect(mocks.addUploadedSource).toHaveBeenCalledTimes(3);
    expect(
      mocks.addUploadedSource.mock.calls.map(
        (call: unknown[]) => ((call[2] as FormData).get("file") as File).name,
      ),
    ).toEqual(["a.pdf", "b.pdf", "c.pdf"]);
    expect(state.saved).toBe(true);
  });

  it("hands the pipeline one file per call", async () => {
    // addUploadedSource is the whole add-by-upload flow for exactly one file.
    // Passing it the batch would put the cap check on the wrong side of the
    // loop and assign every position from the same stale maximum.
    await addUploadedSourceAction({}, uploadForm("a.pdf", "b.pdf"));

    for (const call of mocks.addUploadedSource.mock.calls) {
      expect((call[2] as FormData).getAll("file")).toHaveLength(1);
    }
  });

  it("refuses more than ten without touching a file", async () => {
    // Whole, not truncated to the first ten. A silently dropped tail is the
    // failure a student only notices when the reference list is short.
    const names = Array.from({ length: 11 }, (_, index) => `p${index}.pdf`);

    const state = await addUploadedSourceAction({}, uploadForm(...names));

    expect(state.message).toMatch(/11 files/i);
    expect(state.message).toMatch(/up to 10/i);
    expect(mocks.addUploadedSource).not.toHaveBeenCalled();
    expect(mocks.readOwnedProject).not.toHaveBeenCalled();
  });

  it("fills in the citation for each source that landed", async () => {
    mocks.addUploadedSource
      .mockResolvedValueOnce({ ok: true, id: "s1" })
      .mockResolvedValueOnce({ ok: true, id: "s2" });

    await addUploadedSourceAction({}, uploadForm("a.pdf", "b.pdf"));

    expect(mocks.runMetered).toHaveBeenCalledTimes(2);
  });

  it("does not spend the metadata allowance on a file that failed", async () => {
    mocks.addUploadedSource
      .mockResolvedValueOnce({ ok: false, reason: "duplicate", sourceId: "s9" })
      .mockResolvedValueOnce({ ok: true, id: "s2" });

    await addUploadedSourceAction({}, uploadForm("a.pdf", "b.pdf"));

    expect(mocks.runMetered).toHaveBeenCalledTimes(1);
  });

  it("names the duplicate rather than reporting a bare count", async () => {
    mocks.addUploadedSource
      .mockResolvedValueOnce({ ok: true, id: "s1" })
      .mockResolvedValueOnce({
        ok: false,
        reason: "duplicate",
        sourceId: "s9",
      });

    const state = await addUploadedSourceAction(
      {},
      uploadForm("a.pdf", "b.pdf"),
    );

    expect(state.message).toContain("b.pdf");
    expect(state.message).toMatch(/1 of 2 added/i);
  });

  it("holds the dialog open when part of the batch did not land", async () => {
    // `saved` is what closes it, and a batch that swallowed a duplicate on the
    // way out would be the same silent loss the batch cap exists to prevent.
    mocks.addUploadedSource
      .mockResolvedValueOnce({ ok: true, id: "s1" })
      .mockResolvedValueOnce({
        ok: false,
        reason: "duplicate",
        sourceId: "s9",
      });

    const state = await addUploadedSourceAction(
      {},
      uploadForm("a.pdf", "b.pdf"),
    );

    expect(state.saved).toBeFalsy();
    // What did land is still named, so the row can be focused behind the
    // dialog rather than lost with the ones that did not.
    expect(state.sourceId).toBe("s1");
  });

  it("closes only once every file landed", async () => {
    mocks.addUploadedSource
      .mockResolvedValueOnce({ ok: true, id: "s1" })
      .mockResolvedValueOnce({ ok: true, id: "s2" });

    const state = await addUploadedSourceAction(
      {},
      uploadForm("a.pdf", "b.pdf"),
    );

    expect(state.saved).toBe(true);
    expect(state.message).toBeUndefined();
  });

  it("stops at the project cap rather than repeating one message", async () => {
    mocks.addUploadedSource
      .mockResolvedValueOnce({ ok: true, id: "s1" })
      .mockResolvedValue({ ok: false, reason: "cap" });

    const state = await addUploadedSourceAction(
      {},
      uploadForm("a.pdf", "b.pdf", "c.pdf", "d.pdf"),
    );

    // The cap belongs to the project, not to the file, so the third and
    // fourth are never attempted and the message is printed once.
    expect(mocks.addUploadedSource).toHaveBeenCalledTimes(2);
    expect(state.message?.match(/50 sources/g)).toHaveLength(1);
  });

  it("carries on past a file the pipeline rejected", async () => {
    mocks.addUploadedSource
      .mockResolvedValueOnce({
        ok: false,
        reason: "invalid",
        message: "Only PDF uploads are supported in this phase.",
      })
      .mockResolvedValueOnce({ ok: true, id: "s2" });

    const state = await addUploadedSourceAction(
      {},
      uploadForm("notes.txt", "b.pdf"),
    );

    expect(mocks.addUploadedSource).toHaveBeenCalledTimes(2);
    expect(state.message).toContain("notes.txt: Only PDF uploads are supported");
    expect(state.sourceId).toBe("s2");
  });

  it("groups an identical failure rather than repeating it per file", async () => {
    // The upload rate limit spends a slot per file, so tripping it partway
    // through fails every remaining PDF with the same sentence. Five copies
    // of it is a wall the student stops reading before the end.
    mocks.addUploadedSource
      .mockResolvedValueOnce({ ok: true, id: "s1" })
      .mockResolvedValue({
        ok: false,
        reason: "upload",
        message: "Too many uploads at once. Wait a few minutes and try again.",
      });

    const state = await addUploadedSourceAction(
      {},
      uploadForm("a.pdf", "b.pdf", "c.pdf", "d.pdf"),
    );

    expect(state.message?.match(/Too many uploads/g)).toHaveLength(1);
    expect(state.message).toContain("3 files:");
  });

  it("rejects a submission carrying no file at all", async () => {
    const form = new FormData();
    form.set("projectId", "p1");

    const state = await addUploadedSourceAction({}, form);

    expect(state.message).toMatch(/at least one pdf/i);
    expect(mocks.addUploadedSource).not.toHaveBeenCalled();
  });

  it("ignores the empty File a cleared picker submits", async () => {
    // Otherwise the student gets "Choose a PDF file to upload." about a file
    // they never picked.
    const form = new FormData();
    form.set("projectId", "p1");
    form.append("file", new File([], "", { type: "application/pdf" }));

    const state = await addUploadedSourceAction({}, form);

    expect(state.message).toMatch(/at least one pdf/i);
    expect(mocks.addUploadedSource).not.toHaveBeenCalled();
  });
});
