import { describe, expect, it } from "vitest";
import { describeStudyDataDeletion } from "@/src/features/settings/domain/data-privacy";

// The toast used to count documents alone. Once research projects joined the
// sweep, an account holding three projects and no documents would have been
// told "There was no study data to delete" — while its thesis was being
// deleted. The counts and the sentence have to move together, so the sentence
// is built here where it can be tested rather than inline in the row.

describe("what the study-data toast says", () => {
  it("reports nothing when nothing was there", () => {
    expect(
      describeStudyDataDeletion({ deletedCount: 0, deletedProjectCount: 0 }),
    ).toBe("There was no study data to delete.");
  });

  it("reports documents on their own", () => {
    expect(
      describeStudyDataDeletion({ deletedCount: 4, deletedProjectCount: 0 }),
    ).toBe("4 documents and everything generated from them are gone.");
  });

  it("reports projects on their own", () => {
    // The case the old message got wrong.
    expect(
      describeStudyDataDeletion({ deletedCount: 0, deletedProjectCount: 3 }),
    ).toBe("3 research projects are gone.");
  });

  it("reports both when both were there", () => {
    expect(
      describeStudyDataDeletion({ deletedCount: 2, deletedProjectCount: 1 }),
    ).toBe(
      "2 documents and 1 research project are gone, along with everything generated from them.",
    );
  });

  it("counts one of each as a singular", () => {
    expect(
      describeStudyDataDeletion({ deletedCount: 1, deletedProjectCount: 0 }),
    ).toBe("1 document and everything generated from it are gone.");
    expect(
      describeStudyDataDeletion({ deletedCount: 0, deletedProjectCount: 1 }),
    ).toBe("1 research project is gone.");
  });

  it("treats a missing count as zero rather than NaN", () => {
    // The action is the only caller and always sends both, but the fields are
    // optional on DestructiveResult and a stale client could omit one.
    expect(describeStudyDataDeletion({})).toBe(
      "There was no study data to delete.",
    );
  });
});
