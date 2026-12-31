// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { Component, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The report form itself: what it sends, what it says, and where the focus
// goes. The places that open it are in test/report-link-places.test.tsx, and
// what the server does with a report is in test/problem-reports.test.ts.

const mocks = vi.hoisted(() => ({ send: vi.fn() }));

vi.mock("@/src/features/support/actions/report", () => ({ sendReportAction: mocks.send }));
vi.mock("next/navigation", async (original) => ({
  unstable_rethrow: (await original<typeof import("next/navigation")>()).unstable_rethrow,
  usePathname: () => "/library",
}));
vi.mock("@/src/features/usage/ui/usage-context", () => ({ useUsage: () => ({ usage: null }) }));
vi.mock("@/src/features/usage/ui/usage-summary", () => ({ UsageSummary: () => null }));
vi.mock("@/src/features/auth/actions/auth", () => ({ signOutAction: vi.fn() }));

import { REPORT_NOT_SENT, REPORT_NOTE, REPORT_SENT, TOO_MANY_REPORTS } from "@/src/features/support/domain/report";
import { ReportFormProvider } from "@/src/features/support/ui/report-form-provider";
import { ReportProblemLink } from "@/src/features/support/ui/report-problem-link";
import { UserProfileCard } from "@/src/ui/layout/user-profile-card";

const WORDS = "The quiz froze on question three.";
const LOST = "The connection was lost, so we can't tell if your report was sent. Your words are still here, so you can send them again.";

const app = (children: ReactNode, signedIn = true) => (
  <ReportFormProvider signedIn={signedIn}><main>{children}</main></ReportFormProvider>
);
const opener = (name = "Report a problem") => screen.getByRole("button", { name });
const form = () => screen.getByRole("dialog", { name: "Report a problem" });
const box = () => within(form()).getByRole("textbox", { name: "What happened?" }) as HTMLTextAreaElement;
const button = (name: string) => within(form()).getByRole("button", { name }) as HTMLButtonElement;
const says = () => within(form()).getByRole("status").textContent;
const write = (text: string) => fireEvent.change(box(), { target: { value: text } });
const press = (name: string) => act(async () => { fireEvent.click(button(name)); });
const escape = () => fireEvent.keyDown(document.activeElement!, { key: "Escape" });
/** Opens the form and sends the words. */
async function send(text = WORDS) {
  fireEvent.click(opener());
  write(text);
  await press("Send");
}
/** An answer that waits. */
function held() {
  let answer!: (result: object) => void;
  mocks.send.mockImplementation(() => new Promise((resolve) => { answer = resolve; }));
  return (result: object) => act(async () => { answer(result); });
}

beforeEach(() => {
  mocks.send.mockResolvedValue({ ok: true });
  window.history.replaceState(null, "", "/here?token=secret#private");
});
afterEach(() => {
  cleanup();
  window.history.replaceState(null, "", "/");
});

describe("the form", () => {
  it("opens from a real button, on the box, with the note read out", () => {
    render(app(<ReportProblemLink className="row" />));
    expect(opener().getAttribute("type")).toBe("button");
    expect(opener().className).toBe("row");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.body.textContent).not.toContain("thales@");

    fireEvent.click(opener());

    expect(document.activeElement).toBe(box());
    const described = box().getAttribute("aria-describedby")!.split(" ").map((id) => document.getElementById(id));
    expect(described).toEqual([within(form()).getByText(REPORT_NOTE), within(form()).getByRole("status")]);
    expect(within(form()).getAllByRole("button").map((each) => each.textContent)).toEqual(["Send", "Cancel"]);
  });

  it("sends the words, the page it was opened on, and what its link knows", async () => {
    render(app(<ReportProblemLink reference="7f3a" messageId="cm1" />));
    fireEvent.click(opener());
    window.history.replaceState(null, "", "/elsewhere");
    write(WORDS);
    await press("Send");

    expect(mocks.send).toHaveBeenCalledExactlyOnceWith({ text: WORDS, path: "/here", reference: "7f3a", messageId: "cm1" });
  });

  it.each(["Cancel", "Send"])("keeps nothing from the last link after %s", async (how) => {
    render(app(<><ReportProblemLink reference="7f3a" /><ReportProblemLink label="Report" messageId="cm1" /></>));
    fireEvent.click(opener());
    write("About the first thing, not the second.");
    await press(how);
    if (how === "Send") await press("Close");
    window.history.replaceState(null, "", "/second");

    fireEvent.click(opener("Report"));
    expect(box().value).toBe("");
    expect(says()).toBe("");
    write(WORDS);
    await press("Send");
    expect(mocks.send).toHaveBeenLastCalledWith({ text: WORDS, path: "/second", reference: undefined, messageId: "cm1" });
  });

  it.each([
    ["", "Write at least 10 characters."],
    ["  123456789 ", "Write at least 10 characters."],
    ["a".repeat(2_001), "Write at most 2,000 characters."],
  ])("says what is wrong with the length, and sends nothing", async (text, message) => {
    render(app(<ReportProblemLink />));
    await send(text);

    expect(mocks.send).not.toHaveBeenCalled();
    expect(says()).toBe(message);
    expect(box().getAttribute("aria-invalid")).toBe("true");
    expect(box().value).toBe(text);

    write(WORDS);
    expect(says()).toBe("");
    expect(box().getAttribute("aria-invalid")).toBeNull();
  });

  it.each([REPORT_NOT_SENT, TOO_MANY_REPORTS])("shows what the server says, and keeps the words: %s", async (message) => {
    mocks.send.mockResolvedValue({ ok: false, message });
    render(app(<ReportProblemLink />));
    await send();

    expect(says()).toBe(message);
    expect(box().value).toBe(WORDS);
    // The words aren't what is wrong.
    expect(box().getAttribute("aria-invalid")).toBeNull();

    mocks.send.mockResolvedValue({ ok: true });
    await press("Send");
    expect(mocks.send).toHaveBeenCalledTimes(2);
    expect(says()).toBe(REPORT_SENT);
  });

  it("claims nothing when the connection is lost, and keeps the words", async () => {
    mocks.send.mockRejectedValue(new TypeError("Failed to fetch"));
    render(app(<ReportProblemLink />));
    await send();

    expect(says()).toBe(LOST);
    expect(box().value).toBe(WORDS);
    expect(button("Send").getAttribute("aria-disabled")).toBe("false");
  });

  it("lets Next's own redirect through", async () => {
    const redirect = Object.assign(new Error("NEXT_REDIRECT"), { digest: "NEXT_REDIRECT;push;/login;307;" });
    class Boundary extends Component<{ children: ReactNode }> {
      state = { digest: "" };
      static getDerivedStateFromError(error: { digest?: string }) { return { digest: error.digest ?? "none" }; }
      render() { return this.state.digest ? <p>caught {this.state.digest}</p> : this.props.children; }
    }
    vi.spyOn(console, "error").mockImplementation(() => {});
    mocks.send.mockRejectedValue(redirect);
    render(<Boundary>{app(<ReportProblemLink />)}</Boundary>);
    await send();

    expect(screen.getByText(`caught ${redirect.digest}`)).toBeTruthy();
  });

  it("sends once for a double press, and once for a key and a press together", async () => {
    const answer = held();
    render(app(<ReportProblemLink />));
    fireEvent.click(opener());
    write(WORDS);
    // One act, so nothing is drawn between the presses.
    await act(async () => { button("Send").click(); button("Send").click(); });
    await press("Sending…");

    expect(mocks.send).toHaveBeenCalledOnce();
    await answer({ ok: true });
    expect(mocks.send).toHaveBeenCalledOnce();
  });

  it("can't be closed while it sends, and keeps the focus", async () => {
    const answer = held();
    render(app(<ReportProblemLink />));
    fireEvent.click(opener());
    write(WORDS);
    button("Send").focus();
    await press("Send");
    const sending = button("Sending…");

    expect(document.activeElement).toBe(sending);
    for (const each of [sending, button("Cancel")]) {
      expect(each.disabled).toBe(false);
      expect(each.getAttribute("aria-disabled")).toBe("true");
    }
    expect(box().readOnly).toBe(true);
    escape();
    await press("Cancel");
    fireEvent.click(document.querySelector("[data-dialog-backdrop]")!);
    expect(form()).toBeTruthy();

    await answer({ ok: false, message: REPORT_NOT_SENT });
    expect(document.activeElement).toBe(button("Send"));
    escape();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("says it was sent, in the place that was already read out, with a way to close", async () => {
    render(app(<ReportProblemLink />));
    fireEvent.click(opener());
    write(WORDS);
    const status = within(form()).getByRole("status");
    await press("Send");

    expect(within(form()).getByRole("status")).toBe(status);
    expect(status.textContent).toBe("Sent. Thanks, Kian will look at it.");
    expect(within(form()).queryByRole("textbox")).toBeNull();
    expect(within(form()).getAllByRole("button")).toEqual([button("Close")]);
    expect(document.activeElement).toBe(button("Close"));

    await press("Close");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(opener());
  });
});

describe("closing the form gives the focus back", () => {
  // Clicked without focusing first, as Safari does with a button.
  it.each(["Cancel", "Escape"])("to its button, with %s", async (how) => {
    render(app(<ReportProblemLink />));
    fireEvent.click(opener());
    if (how === "Escape") escape(); else await press(how);

    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(opener());
  });

  it("to the account menu's button, as the menu has closed", async () => {
    render(app(<UserProfileCard email="sam@example.test" displayName="Sam" />));
    const account = screen.getByRole("button", { name: "Account menu for Sam" });
    fireEvent.click(account);
    fireEvent.click(screen.getByRole("menuitem", { name: "Report a problem" }));

    expect(screen.queryByRole("menu")).toBeNull();
    expect(document.activeElement).toBe(box());
    write(WORDS);
    await press("Send");
    await press("Close");
    expect(document.activeElement).toBe(account);
  });

  const thread = (last: ReactNode) => app(
    <>
      <button>Top</button>
      <ul>
        <li><button>Copy one</button></li>
        {last}
      </ul>
    </>,
  );

  it("to the nearest control when the reply has gone", async () => {
    const { rerender } = render(thread(<li key="two"><button>Copy two</button><ReportProblemLink label="Report" messageId="m2" /></li>));
    fireEvent.click(opener("Report"));
    rerender(thread(null));
    escape();

    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Copy one" }));
  });

  it("to the page's first control when the page has gone", async () => {
    const { rerender } = render(app(<div key="old"><ReportProblemLink /></div>));
    fireEvent.click(opener());
    rerender(app(<div key="new"><button>First</button><button>Last</button></div>));
    escape();

    expect(document.activeElement).toBe(screen.getByRole("button", { name: "First" }));
  });
});

it("is not there for a visitor, who gets the address", () => {
  render(app(<ReportProblemLink />, false));

  expect(screen.getByRole("link", { name: "Report a problem" }).getAttribute("href")).toMatch(/^mailto:/);
  expect(screen.getByRole("button", { name: "Copy address" })).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Report a problem" })).toBeNull();
});
