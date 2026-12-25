// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

const generate = vi.hoisted(() => vi.fn(async () => ({})));

vi.mock("@/src/features/research/actions/source-cards", () => ({
  generateSourceCardAction: generate,
  generateSourceCardFromPdfAction: vi.fn(async () => ({})),
  updateSourceCardAction: vi.fn(async () => ({})),
}));

import { EMPTY_SOURCE_CARD, offersPageLinkReread } from "@/src/features/research/domain/source-card";
import { SourceCardPanel } from "@/src/features/research/ui/source-card-editor";

afterEach(() => {
  cleanup();
  generate.mockClear();
});

function renderPanel(props: { offersReread: boolean; cardEdited?: boolean }) {
  render(
    <SourceCardPanel
      sourceId="s1"
      card={EMPTY_SOURCE_CARD}
      cardVersion="v1"
      pageSource={{ metadataVerified: false, pages: null, cardEditedAt: null }}
      blocker={null}
      canReadPdfDirectly={false}
      cardCredits={4}
      offersReread={props.offersReread}
      cardEdited={props.cardEdited ?? false}
    >
      <p>card</p>
    </SourceCardPanel>,
  );
}

describe("offersPageLinkReread", () => {
  const ready = { extractionReady: true, hasText: true };

  it("offers a v2 card with extracted text", () => {
    expect(offersPageLinkReread({ rulesVersion: 2 }, ready)).toBe(true);
    expect(offersPageLinkReread({}, ready)).toBe(true);
  });

  it("does not offer a v3 card", () => {
    expect(offersPageLinkReread({ rulesVersion: 3 }, ready)).toBe(false);
  });

  it("does not offer without extracted text or a card", () => {
    expect(offersPageLinkReread({ rulesVersion: 2 }, { extractionReady: true, hasText: false })).toBe(false);
    expect(offersPageLinkReread({ rulesVersion: 2 }, { extractionReady: false, hasText: true })).toBe(false);
    expect(offersPageLinkReread(null, ready)).toBe(false);
  });
});

describe("Re-read for page links", () => {
  it("shows the button with its quote and runs nothing until clicked", () => {
    renderPanel({ offersReread: true });

    expect(screen.getByRole("button", { name: "Re-read for page links · up to 4 credits" })).toBeTruthy();
    expect(generate).not.toHaveBeenCalled();
  });

  it("is hidden when not offered", () => {
    renderPanel({ offersReread: false });

    expect(screen.queryByText(/Re-read for page links/)).toBeNull();
  });

  it("regenerates through the existing action on click", () => {
    renderPanel({ offersReread: true });
    fireEvent.click(screen.getByRole("button", { name: /Re-read for page links/ }));

    expect(generate).toHaveBeenCalledTimes(1);
    const formData = (generate.mock.calls[0] as unknown as [unknown, FormData])[1];
    expect(formData.get("sourceId")).toBe("s1");
    expect(formData.get("regenerate")).toBe("true");
    expect(formData.get("quotedCredits")).toBe("4");
    expect(formData.get("cardVersion")).toBe("v1");
  });

  it("warns about edits first and runs only on Re-read anyway", () => {
    renderPanel({ offersReread: true, cardEdited: true });
    fireEvent.click(screen.getByRole("button", { name: /Re-read for page links/ }));

    expect(screen.getByText("Re-reading replaces your edits to this card.")).toBeTruthy();
    expect(generate).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Re-read anyway · up to 4 credits" }));
    expect(generate).toHaveBeenCalledTimes(1);
  });

  it("lets the student back out of the warning", () => {
    renderPanel({ offersReread: true, cardEdited: true });
    fireEvent.click(screen.getByRole("button", { name: /Re-read for page links/ }));
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

    expect(screen.queryByText(/replaces your edits/)).toBeNull();
    expect(generate).not.toHaveBeenCalled();
  });
});
