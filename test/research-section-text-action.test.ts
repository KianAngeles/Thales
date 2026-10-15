import { beforeEach, describe, expect, it, vi } from "vitest";

// actions/section-text.ts — saving the student's own text (R5-8).
//
// - Their words, as written: what arrives is what is written. No trim, no
//   newline normalization, no citation repair — an unresolved `[@id]`, a stray
//   `[S2]` or a named source is theirs to fix.
// - Owner-scoped: the user comes from the session, never from the request.
// - Not over another save: the stored text must still be the editor's basis.
// - Refused before writing when it cannot be stored; the text stays in the
//   editor either way.

const mocks = vi.hoisted(() => ({
  revalidatePath: vi.fn(),
  requireOnboardedAppUser: vi.fn(),
  writeStudentText: vi.fn(),
}));

vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidatePath }));
vi.mock("@/src/server/auth/session", () => ({
  requireOnboardedAppUser: mocks.requireOnboardedAppUser,
}));
vi.mock("@/src/features/research/server/section-draft", () => ({
  writeStudentText: mocks.writeStudentText,
}));

import { saveSectionTextAction } from "@/src/features/research/actions/section-text";
import { MAX_SECTION_TEXT_LENGTH } from "@/src/features/research/domain/limits";

// Everything a tidy-minded save might "fix": an unresolved citation, a stray
// pack marker, a named source, doubled and trailing spaces, CRLF, blank lines.
const AS_TYPED =
  "  Screen time harms attention [@gone] [S2].  As Smith (2019) argued,\r\n\r\n\r\nit  varies. ";

function save(overrides: Record<string, unknown> = {}) {
  return saveSectionTextAction({
    projectId: "p1",
    sectionId: "sec1",
    text: AS_TYPED,
    basis: "Earlier text.",
    ...overrides,
  });
}

beforeEach(() => {
  mocks.requireOnboardedAppUser.mockResolvedValue({ id: "u1" });
  mocks.writeStudentText.mockResolvedValue({ status: "saved" });
});

describe("saving the student's text", () => {
  it("writes exactly what was typed, for the signed-in owner", async () => {
    await expect(save()).resolves.toEqual({ status: "saved" });

    expect(mocks.writeStudentText).toHaveBeenCalledWith(
      "u1",
      "p1",
      "sec1",
      AS_TYPED,
      "Earlier text.",
    );
    expect(mocks.revalidatePath).toHaveBeenCalledWith("/research/p1");
  });

  it("takes the user from the session, never from the request", async () => {
    await save({ userId: "someone-else" });

    expect(mocks.writeStudentText.mock.calls[0][0]).toBe("u1");
  });

  it("saves an empty section: clearing your own text is yours to do", async () => {
    await expect(save({ text: "" })).resolves.toEqual({ status: "saved" });

    expect(mocks.writeStudentText.mock.calls[0][3]).toBe("");
  });
});

describe("a save that cannot be stored", () => {
  it("is refused before writing when it is over the limit", async () => {
    const result = await save({ text: "a".repeat(MAX_SECTION_TEXT_LENGTH + 1) });

    expect(result).toMatchObject({ status: "error" });
    expect(result.status === "error" && result.message).toMatch(/still here/);
    expect(mocks.writeStudentText).not.toHaveBeenCalled();
  });

  it("is accepted at exactly the limit", async () => {
    await expect(save({ text: "a".repeat(MAX_SECTION_TEXT_LENGTH) })).resolves.toEqual({
      status: "saved",
    });
  });

  it.each([
    [{ text: 42 }],
    [{ basis: undefined }],
    [{ sectionId: "  " }],
    [{ projectId: undefined }],
  ])("is refused before writing when it does not arrive intact: %j", async (overrides) => {
    await expect(save(overrides)).resolves.toMatchObject({ status: "error" });

    expect(mocks.writeStudentText).not.toHaveBeenCalled();
  });

  it("says so when the section is not the caller's, or gone", async () => {
    mocks.writeStudentText.mockResolvedValueOnce({ status: "missing" });

    await expect(save()).resolves.toMatchObject({
      status: "error",
      message: expect.stringMatching(/could not be found/),
    });
    expect(mocks.revalidatePath).not.toHaveBeenCalled();
  });
});

describe("a save made stale by another tab", () => {
  it("is not written over the newer text, and hands that text back", async () => {
    mocks.writeStudentText.mockResolvedValueOnce({
      status: "changed",
      current: "What the other tab saved.",
    });

    await expect(save()).resolves.toMatchObject({
      status: "changed",
      current: "What the other tab saved.",
      message: expect.stringMatching(/still in the editor/),
    });
    expect(mocks.revalidatePath).not.toHaveBeenCalled();
  });

  it("is a save when the other tab saved the very same text", async () => {
    mocks.writeStudentText.mockResolvedValueOnce({ status: "changed", current: AS_TYPED });

    await expect(save()).resolves.toEqual({ status: "saved" });
  });
});
