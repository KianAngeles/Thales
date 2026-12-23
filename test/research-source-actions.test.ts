import { redirect } from "next/navigation";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  ResearchNoteKind,
  ResearchSourceState,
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
  runMetered: vi.fn(),
  fillDetailsForUpload: vi.fn(),
  closeUploads: vi.fn(),
}));

vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidatePath }));
vi.mock("next/server", () => ({ after: (work: () => unknown) => work() }));
vi.mock("@/src/features/documents/server/pending-uploads", () => ({ closeUploads: mocks.closeUploads }));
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
  confirmMetadata: mocks.confirmMetadata,
  setTriage: mocks.setTriage,
  deleteSource: mocks.deleteSource,
  reorderSources: mocks.reorderSources,
  refreshAccessTier: mocks.refreshAccessTier,
}));
vi.mock("@/src/features/research/server/metadata-extraction", () => ({
  extractSourceMetadata: mocks.extractSourceMetadata,
}));
vi.mock("@/src/features/research/server/upload-details", () => ({
  fillDetailsForUpload: mocks.fillDetailsForUpload,
}));
vi.mock("@/src/features/research/server/notes", () => ({
  createNote: mocks.createNote,
  updateNote: mocks.updateNote,
  deleteNote: mocks.deleteNote,
  resolveNoteSource: mocks.resolveNoteSource,
}));
vi.mock("@/src/features/usage/server/meter", async () => {
  const actual = await vi.importActual<
    typeof import("@/src/features/usage/server/meter")
  >("@/src/features/usage/server/meter");

  return { ...actual, runMetered: mocks.runMetered };
});

import {
  addManualSourceAction,
  addUploadedSourceAction,
  confirmSourceMetadataAction,
  reorderSourcesAction,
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

/**
 * The upload form as the dialog submits it: one `projectId`, and an `uploadId`
 * and a `fileName` for each PDF already sent to storage. Defaults to a single PDF, so the
 * one-file path stays the one most of these tests exercise.
 */
function uploadForm(...names: string[]) {
  const form = new FormData();
  form.set("projectId", "p1");

  for (const name of names.length > 0 ? names : ["burnout.pdf"]) {
    form.append("uploadId", `pass-${name}`);
    form.append("fileName", name);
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
  mocks.fillDetailsForUpload.mockResolvedValue("none");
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

describe("details behind an upload", () => {
  it("reads free details for the added source and reports how they were found", async () => {
    mocks.fillDetailsForUpload.mockResolvedValue("doi");

    const state = await addUploadedSourceAction({}, uploadForm("burnout.pdf"));

    expect(mocks.fillDetailsForUpload).toHaveBeenCalledWith("user-1", "s1", { embeddedTitle: null });
    expect(state.uploads).toEqual([{ name: "burnout.pdf", sourceId: "s1", details: "doi" }]);
    expect(state.saved).toBe(true);
  });

  it("passes the embedded title the upload found", async () => {
    mocks.addUploadedSource.mockResolvedValue({ ok: true, id: "s1", embeddedTitle: "A real title here" });

    await addUploadedSourceAction({}, uploadForm());

    expect(mocks.fillDetailsForUpload).toHaveBeenCalledWith("user-1", "s1", { embeddedTitle: "A real title here" });
  });

  it("tells the details step when the document was reused", async () => {
    mocks.addUploadedSource.mockResolvedValue({ ok: true, id: "s1", reused: true });

    await addUploadedSourceAction({}, uploadForm());

    expect(mocks.fillDetailsForUpload).toHaveBeenCalledWith("user-1", "s1", { embeddedTitle: null, reused: true });
  });

  it("three PDFs with no DOI make no metered call and report none three times", async () => {
    mocks.addUploadedSource
      .mockResolvedValueOnce({ ok: true, id: "s1" })
      .mockResolvedValueOnce({ ok: true, id: "s2" })
      .mockResolvedValueOnce({ ok: true, id: "s3" });

    const state = await addUploadedSourceAction({}, uploadForm("a.pdf", "b.pdf", "c.pdf"));

    expect(mocks.runMetered).not.toHaveBeenCalled();
    expect(mocks.extractSourceMetadata).not.toHaveBeenCalled();
    expect(state.uploads?.map((upload) => upload.details)).toEqual(["none", "none", "none"]);
    expect(state.saved).toBe(true);
  });

  it("leaves the source unverified", async () => {
    await addUploadedSourceAction({}, uploadForm());

    expect(mocks.confirmMetadata).not.toHaveBeenCalled();
  });

  it("still succeeds, as none, when reading details throws", async () => {
    mocks.fillDetailsForUpload.mockRejectedValue(new Error("db blip"));

    const state = await addUploadedSourceAction({}, uploadForm());

    expect(state.sourceId).toBe("s1");
    expect(state.message).toBeUndefined();
    expect(state.uploads).toEqual([{ name: "burnout.pdf", sourceId: "s1", details: "none" }]);
  });

  it("does not read details when the add itself failed", async () => {
    mocks.addUploadedSource.mockResolvedValue({ ok: false, reason: "cap" });

    const state = await addUploadedSourceAction({}, uploadForm());

    expect(mocks.fillDetailsForUpload).not.toHaveBeenCalled();
    expect(state.uploads).toBeUndefined();
  });

  it("lists only the files that landed when the batch is partial", async () => {
    mocks.addUploadedSource
      .mockResolvedValueOnce({ ok: true, id: "s1" })
      .mockResolvedValueOnce({ ok: false, reason: "invalid", message: "Bad PDF" });

    const state = await addUploadedSourceAction({}, uploadForm("a.pdf", "b.pdf"));

    expect(state.saved).toBeUndefined();
    expect(state.uploads).toEqual([{ name: "a.pdf", sourceId: "s1", details: "none" }]);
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
        (call: unknown[]) => call[2],
      ),
    ).toEqual([{ uploadId: "pass-a.pdf" }, { uploadId: "pass-b.pdf" }, { uploadId: "pass-c.pdf" }]);
    expect(state.saved).toBe(true);
  });

  it("hands the pipeline one file per call", async () => {
    // addUploadedSource is the whole add-by-upload flow for exactly one file.
    // Passing it the batch would put the cap check on the wrong side of the
    // loop and assign every position from the same stale maximum.
    await addUploadedSourceAction({}, uploadForm("a.pdf", "b.pdf"));

    expect(mocks.addUploadedSource).toHaveBeenCalledTimes(2);
    expect(mocks.addUploadedSource).toHaveBeenLastCalledWith("user-1", "p1", { uploadId: "pass-b.pdf" });
  });

  it("asks for a PDF when no upload is named", async () => {
    const form = new FormData();
    form.set("projectId", "p1");
    form.append("uploadId", "");
    form.append("file", new File(["%PDF-1.4"], "a.pdf"));

    expect(await addUploadedSourceAction({}, form)).toEqual({ message: "Choose at least one PDF to upload." });
    expect(mocks.addUploadedSource).not.toHaveBeenCalled();
  });

  it("names each file by its place in the form, past an empty entry", async () => {
    mocks.addUploadedSource.mockResolvedValue({ ok: false, reason: "invalid", message: "Bad PDF" });
    const form = new FormData();
    form.set("projectId", "p1");
    for (const [id, name] of [["", "gone.pdf"], ["pass-b", "b.pdf"]]) {
      form.append("uploadId", id);
      form.append("fileName", name);
    }

    expect((await addUploadedSourceAction({}, form)).message).toBe("b.pdf: Bad PDF");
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

  it("reads free details for each source that landed", async () => {
    mocks.addUploadedSource
      .mockResolvedValueOnce({ ok: true, id: "s1" })
      .mockResolvedValueOnce({ ok: true, id: "s2" });

    await addUploadedSourceAction({}, uploadForm("a.pdf", "b.pdf"));

    expect(mocks.fillDetailsForUpload).toHaveBeenCalledTimes(2);
    expect(mocks.runMetered).not.toHaveBeenCalled();
  });

  it("reads no details for a file that did not land", async () => {
    mocks.addUploadedSource
      .mockResolvedValueOnce({ ok: false, reason: "duplicate", sourceId: "s9" })
      .mockResolvedValueOnce({ ok: true, id: "s2" });

    await addUploadedSourceAction({}, uploadForm("a.pdf", "b.pdf"));

    expect(mocks.fillDetailsForUpload).toHaveBeenCalledTimes(1);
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
        message: "Only PDF files can be uploaded.",
      })
      .mockResolvedValueOnce({ ok: true, id: "s2" });

    const state = await addUploadedSourceAction(
      {},
      uploadForm("notes.txt", "b.pdf"),
    );

    expect(mocks.addUploadedSource).toHaveBeenCalledTimes(2);
    expect(state.message).toContain("notes.txt: Only PDF files can be uploaded.");
    expect(state.sourceId).toBe("s2");
  });

  it("carries on past a file that fails unexpectedly, names it, and closes its upload", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    for (const id of ["s1", "s2", "s3"]) mocks.addUploadedSource.mockResolvedValueOnce({ ok: true, id });
    mocks.addUploadedSource.mockRejectedValueOnce(new Error("Unique constraint failed")).mockResolvedValue({ ok: true, id: "s5" });

    const state = await addUploadedSourceAction({}, uploadForm("a.pdf", "b.pdf", "c.pdf", "d.pdf", "e.pdf"));

    expect(state.saved).toBeFalsy();
    expect(state.message).toBe("4 of 5 added. d.pdf: The upload was interrupted. Check your connection and try again.");
    expect(state.uploads?.map((file) => file.name)).toEqual(["a.pdf", "b.pdf", "c.pdf", "e.pdf"]);
    expect(mocks.closeUploads).toHaveBeenCalledExactlyOnceWith("user-1", ["pass-d.pdf"]);
    expect(warn).toHaveBeenCalledOnce();
    warn.mockRestore();
  });

  it("lets a redirect through, and closes the uploads it had not finished", async () => {
    mocks.addUploadedSource
      .mockResolvedValueOnce({ ok: true, id: "s1" })
      .mockImplementationOnce(async () => redirect("/login"));

    await expect(addUploadedSourceAction({}, uploadForm("a.pdf", "b.pdf", "c.pdf"))).rejects.toThrow("NEXT_REDIRECT");
    expect(mocks.addUploadedSource).toHaveBeenCalledTimes(2);
    expect(mocks.closeUploads).toHaveBeenCalledExactlyOnceWith("user-1", ["pass-b.pdf", "pass-c.pdf"]);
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

describe("reorderSourcesAction", () => {
  const refused = {
    message: "That order could not be saved. Reload and try again.",
  };

  function orderForm(orderedIds: string) {
    const form = new FormData();
    form.set("projectId", "p1");
    form.set("orderedIds", orderedIds);
    return form;
  }

  beforeEach(() => {
    mocks.reorderSources.mockResolvedValue(true);
  });

  it("saves an order that names every source once", async () => {
    const state = await reorderSourcesAction({}, orderForm("s3,s1,s2"));

    expect(state).toEqual({ saved: true });
    expect(mocks.reorderSources).toHaveBeenCalledWith("user-1", "p1", [
      "s3",
      "s1",
      "s2",
    ]);
  });

  it("refuses a repeated id and writes nothing", async () => {
    const state = await reorderSourcesAction({}, orderForm("s1,s1,s2"));

    expect(state).toEqual(refused);
    expect(mocks.reorderSources).not.toHaveBeenCalled();
  });

  it("refuses an order that leaves a source out", async () => {
    mocks.reorderSources.mockResolvedValue(false);
    const state = await reorderSourcesAction({}, orderForm("s2,s1"));

    expect(state).toEqual(refused);
  });

  it("refuses an id that is not one of the project's sources", async () => {
    mocks.reorderSources.mockResolvedValue(false);
    const state = await reorderSourcesAction({}, orderForm("s1,s2,x9"));

    expect(state).toEqual(refused);
  });
});
