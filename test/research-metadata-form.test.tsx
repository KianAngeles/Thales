// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";

// The citation confirmation form — the gap that made the UI lie.
//
// The "Unconfirmed citation" badge asserted a state and implied an action that
// did not exist anywhere in the app. These tests hold the two halves of the
// fix: there is a way in, and confirming changes what the student sees.

const actions = vi.hoisted(() => ({
  confirmSourceMetadataAction: vi.fn(),
}));

vi.mock("@/src/features/research/actions/sources", () => actions);

import { SourceMetadataForm } from "@/src/features/research/ui/source-metadata-form";

const metadata = {
  title: "Teacher workload and burnout",
  authors: [{ family: "Reyes", given: "A." }],
  year: 2019,
  publication: "Philippine Journal of Education",
  doi: "",
  url: "",
  publisher: "",
  volume: "",
  issue: "",
  pages: "",
  abstract: "",
  metadataVerified: false,
};

function renderForm(overrides: Partial<typeof metadata> = {}) {
  render(
    <SourceMetadataForm
      sourceId="s1"
      metadata={{ ...metadata, ...overrides }}
    />,
  );
}

async function submit(name: RegExp) {
  const button = screen.getByRole("button", { name }) as HTMLButtonElement;
  const form = button.form;

  if (!form) throw new Error("that button is not inside a form");

  await act(async () => {
    fireEvent.submit(form);
  });
}

beforeEach(() => {
  actions.confirmSourceMetadataAction.mockReset();
  actions.confirmSourceMetadataAction.mockResolvedValue({});
});

afterEach(cleanup);

describe("an unconfirmed citation", () => {
  it("says nobody has checked it, and offers a way to", () => {
    renderForm();

    expect(screen.getByText(/unconfirmed citation/i)).toBeTruthy();
    expect(screen.getByRole("button", { name: /check the citation/i })).toBeTruthy();
  });

  it("opens an editable form rather than an approve button", () => {
    // The point is correcting what the machine got wrong, not rubber-stamping
    // it. Every auto-filled field has to be reachable.
    renderForm();

    act(() => {
      screen.getByRole("button", { name: /check the citation/i }).click();
    });

    expect(screen.getByLabelText(/^title$/i)).toBeTruthy();
    expect(screen.getByLabelText(/^year$/i)).toBeTruthy();
    expect(screen.getByLabelText(/^doi$/i)).toBeTruthy();
    expect(screen.getByLabelText(/^abstract$/i)).toBeTruthy();
  });

  it("prefills what was auto-filled, so it can be corrected in place", () => {
    renderForm();

    act(() => {
      screen.getByRole("button", { name: /check the citation/i }).click();
    });

    expect(
      (screen.getByLabelText(/^title$/i) as HTMLInputElement).value,
    ).toBe(metadata.title);
    expect((screen.getByLabelText(/^year$/i) as HTMLInputElement).value).toBe(
      "2019",
    );
  });

  it("explains what pasting an abstract changes", () => {
    // ABSTRACT_ONLY is otherwise unreachable, and a student has no way to
    // know that a box on a citation form moves an access tier.
    renderForm();

    act(() => {
      screen.getByRole("button", { name: /check the citation/i }).click();
    });

    expect(screen.getByText(/metadata only.*abstract only/i)).toBeTruthy();
  });
});

describe("a confirmed citation", () => {
  it("drops the unconfirmed marker", () => {
    renderForm({ metadataVerified: true });

    expect(screen.queryByText(/unconfirmed citation/i)).toBeNull();
    expect(screen.getByText(/^confirmed$/i)).toBeTruthy();
  });

  it("can still be edited, because a citation can turn out wrong twice", () => {
    renderForm({ metadataVerified: true });

    expect(screen.getByRole("button", { name: /edit citation/i })).toBeTruthy();
  });
});

describe("confirming", () => {
  it("closes the form once the write lands", async () => {
    actions.confirmSourceMetadataAction.mockResolvedValue({ saved: true });

    renderForm();
    act(() => {
      screen.getByRole("button", { name: /check the citation/i }).click();
    });

    await submit(/confirm citation/i);

    expect(screen.queryByLabelText(/^title$/i)).toBeNull();
  });

  it("stays open on a rejection so the correction is not lost", async () => {
    actions.confirmSourceMetadataAction.mockResolvedValue({
      fieldErrors: { title: "Give the source a title." },
    });

    renderForm();
    act(() => {
      screen.getByRole("button", { name: /check the citation/i }).click();
    });

    await submit(/confirm citation/i);

    expect(screen.getByLabelText(/^title$/i)).toBeTruthy();
    expect(screen.getByText(/give the source a title/i)).toBeTruthy();
  });
});
