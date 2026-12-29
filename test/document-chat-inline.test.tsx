// @vitest-environment jsdom

import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactNode } from "react";

const location = vi.hoisted(() => ({ pathname: "/documents/doc-1" }));

vi.mock("next/navigation", () => ({ usePathname: () => location.pathname, useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("@/src/features/auth/ui/sign-in-prompt", () => ({
  useSignInPrompt: () => ({ requireAuth: () => true, promptSignIn: vi.fn() }),
}));
vi.mock("@/src/features/usage/ui/usage-context", () => ({ useUsage: () => ({ applyUsage: vi.fn() }) }));

import { ChatWidget } from "@/src/features/study-partner/ui/widget/chat-widget";
import {
  AskWidgetProvider,
  useAskWidget,
} from "@/src/features/study-partner/ui/widget/ask-widget-context";

function AskButton() {
  const ask = useAskWidget();

  return (
    <button type="button" onClick={() => ask("2xx means success")}>
      Ask
    </button>
  );
}

function wrap(children: ReactNode) {
  return (
    <AskWidgetProvider>
      {children}
      <AskButton />
    </AskWidgetProvider>
  );
}

beforeEach(() => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => ({
      ok: true,
      json: async () => ({ sessionId: null, documentId: "doc-1", documentTitle: "API", messages: [] }),
    })),
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  location.pathname = "/documents/doc-1";
});

describe("the document chat on a document page", () => {
  it("is open inline, says which document it reads, and does not take focus on load", async () => {
    await act(async () => {
      render(wrap(<ChatWidget variant="inline" document={{ id: "doc-1", title: "API" }} />));
    });

    expect(screen.getByRole("heading", { name: "Ask about API" })).toBeTruthy();
    expect(screen.getByText("Uses this document")).toBeTruthy();
    expect(screen.getByRole("textbox", { name: "Message Thales" })).not.toBe(document.activeElement);
    expect(fetch).toHaveBeenCalledWith("/api/study-partner/widget?documentId=doc-1", expect.anything());
  });

  it("receives the page's Ask about this, while the floating helper stands aside", async () => {
    await act(async () => {
      render(
        wrap(
          <>
            <ChatWidget />
            <ChatWidget variant="inline" document={{ id: "doc-1", title: "API" }} />
          </>,
        ),
      );
    });

    expect(screen.queryByRole("button", { name: "Open the study helper" })).toBeNull();

    act(() => screen.getByRole("button", { name: "Ask" }).click());
    const composer = screen.getByRole("textbox", { name: "Message Thales" }) as HTMLTextAreaElement;

    expect(composer.value).toContain('"2xx means success"');
    expect(document.activeElement).toBe(composer);
  });

  it("keeps the floating helper on other pages", () => {
    location.pathname = "/library";
    render(wrap(<ChatWidget />));

    expect(screen.getByRole("button", { name: "Open the study helper" })).toBeTruthy();
  });
});
