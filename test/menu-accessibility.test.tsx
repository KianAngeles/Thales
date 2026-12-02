// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const sidebarLocation = vi.hoisted(() => ({ pathname: "/documents", search: "" }));
vi.mock("next/navigation", () => ({
  usePathname: () => sidebarLocation.pathname,
  useSearchParams: () => new URLSearchParams(sidebarLocation.search),
  useRouter: () => ({
    refresh: vi.fn(),
    replace: vi.fn(),
  }),
}));
vi.mock("@/src/features/auth/actions/auth", () => ({
  signOutAction: vi.fn(),
}));
vi.mock("@/src/features/usage/ui/usage-summary", () => ({
  UsageSummary: () => <p>Usage summary</p>,
}));
vi.mock("@/src/features/auth/ui/sign-in-prompt", () => ({
  useSignInPrompt: () => ({
    requireAuth: (continuation: () => void) => continuation(),
  }),
}));
vi.mock("@/src/features/documents/actions/collections", () => ({
  createCollectionAction: vi.fn(),
  deleteCollectionAction: vi.fn(),
  renameCollectionAction: vi.fn(),
}));
vi.mock("@/src/features/documents/actions/documents", () => ({
  deleteDocumentsAction: vi.fn(),
  moveDocumentsToCollectionAction: vi.fn(),
}));
vi.mock(
  "@/src/features/documents/ui/generate-collection-quiz-form",
  () => ({ GenerateCollectionQuizForm: () => null }),
);
vi.mock(
  "@/src/features/study-partner/actions/study-partner",
  () => ({
    deleteStudyPartnerSessionAction: vi.fn(),
    renameStudyPartnerSessionAction: vi.fn(),
    toggleStudyPartnerSessionPinAction: vi.fn(),
  }),
);

import { hasPositionUtility, Menu, MenuItem } from "@/src/ui/menu";
import { UserProfileCard } from "@/src/ui/layout/user-profile-card";
import { DocumentsLibrary } from "@/src/features/documents/ui/documents-library";
import { AppSidebar } from "@/src/ui/layout/app-sidebar";
import { requestSidebarSearch } from "@/src/ui/layout/sidebar-controls";

afterEach(() => {
  cleanup();
  sidebarLocation.pathname = "/documents";
  sidebarLocation.search = "";
  vi.unstubAllGlobals();
});

it("labels Research threads with their project and links to their Research view", () => {
  sidebarLocation.pathname = "/research/project-1";
  sidebarLocation.search = "chat=research-1";
  const title = "Compare papers without cutting this conversation title at a fixed count";
  const project = "Literature review across education research";
  const props = {
    chats: [
      { id: "research-1", title, mode: "RESEARCH", pinned: true, researchProject: { id: "project-1", title: project } } as never,
      { id: "general-1", title: "General question", mode: "GENERAL", pinned: false } as never,
    ],
    userEmail: null,
    userDisplayName: null,
  };
  const view = render(<AppSidebar {...props} />);
  const label = title + " · " + project;
  const researchChat = screen.getByRole("link", { name: label });
  const generalChat = screen.getByRole("link", { name: "General question" });
  expect(researchChat.getAttribute("href")).toBe("/research/project-1?chat=research-1#research-chat");
  expect(researchChat.getAttribute("title")).toBe(label);
  expect(researchChat.getAttribute("aria-current")).toBe("page");
  expect(researchChat.parentElement?.classList.contains("min-w-0")).toBe(true);
  expect(within(researchChat).getByText(title).classList.contains("truncate")).toBe(true);
  expect(researchChat.querySelector("[data-project-marker]")?.getAttribute("aria-hidden")).toBe("true");
  expect(researchChat.querySelector("span.text-meta")?.textContent).toBe(project);
  expect(generalChat.getAttribute("href")).toBe("/study-partner?session=general-1");
  expect(generalChat.querySelector("[data-project-marker]")).toBeNull();
  // Touch-sized below lg, the design's 32px rows from lg up.
  for (const chat of [researchChat, generalChat]) {
    expect(chat.classList.contains("min-h-11")).toBe(true);
    expect(chat.classList.contains("lg:min-h-8")).toBe(true);
  }

  sidebarLocation.pathname = "/study-partner";
  sidebarLocation.search = "session=general-1";
  view.rerender(<AppSidebar {...props} />);
  expect(generalChat.getAttribute("aria-current")).toBe("page");
  expect(researchChat.hasAttribute("aria-current")).toBe(false);
});

it("lists Home, Library, Study and Research, marking the current one with the active background only", () => {
  sidebarLocation.pathname = "/research/project-1";
  render(<AppSidebar chats={[]} userEmail={null} userDisplayName={null} />);
  const navigation = screen.getByRole("navigation", { name: "Workspace" });
  const links = within(navigation).getAllByRole("link");
  expect(links.map((link) => link.getAttribute("aria-label")))
    .toEqual(["Home", "Library", "Study", "Research"]);
  expect(links.map((link) => link.getAttribute("href")))
    .toEqual(["/home", "/library", "/study", "/research"]);
  expect(links.filter((link) => link.getAttribute("aria-current") === "page")).toEqual([links[3]]);
  expect(links[3].classList.contains("aria-[current=page]:bg-active")).toBe(true);
  // No side bar: nothing draws a pseudo-element beside the row any more.
  expect(links.some((link) => [...link.classList].some((name) => name.includes("before:")))).toBe(false);

  // New chat is the primary button above the sections, not a section.
  const newChat = screen.getByRole("link", { name: "New chat" });
  expect(newChat.getAttribute("href")).toBe("/study-partner");
  expect(navigation.contains(newChat)).toBe(false);
  expect(newChat.classList.contains("bg-primary")).toBe(true);
});

it.each([
  ["/home", "", "Home"],
  ["/documents/doc-1", "", "Library"],
  ["/library", "collection=c-1", "Library"],
  ["/study", "", "Study"],
  ["/flashcards", "set=deck-1", "Study"],
  ["/flashcards/review", "", "Study"],
  ["/quizzes", "set=quiz-1&attempt=a-1", "Study"],
  ["/quizzes/weak-spots", "", "Study"],
])("marks %s?%s as %s", (pathname, search, expected) => {
  sidebarLocation.pathname = pathname;
  sidebarLocation.search = search;
  render(<AppSidebar chats={[]} userEmail={null} userDisplayName={null} />);
  const current = within(screen.getByRole("navigation", { name: "Workspace" }))
    .getAllByRole("link")
    .filter((link) => link.getAttribute("aria-current") === "page");
  expect(current.map((link) => link.getAttribute("href"))).toEqual([
    { Home: "/home", Library: "/library", Study: "/study" }[expected],
  ]);
});

it("shows the small counts beside Library, Study and Research, and speaks them", () => {
  render(
    <AppSidebar
      chats={[]}
      counts={{ library: 6, due: 10, research: 1 }}
      userEmail={null}
      userDisplayName={null}
    />,
  );
  const navigation = screen.getByRole("navigation", { name: "Workspace" });
  const library = within(navigation).getByRole("link", { name: "Library, 6 documents" });
  const study = within(navigation).getByRole("link", { name: "Study, 10 cards due" });
  within(navigation).getByRole("link", { name: "Research, 1 project" });
  within(navigation).getByRole("link", { name: "Home" });
  expect(within(library).getByText("6").getAttribute("aria-hidden")).toBe("true");
  expect(within(study).getByText("10 due").classList.contains("font-mono")).toBe(true);
});

it("opens the chat search from the Search button and from Cmd/Ctrl+K, and closes it on Escape", () => {
  render(
    <AppSidebar
      chats={[
        { id: "chat-1", title: "Cell biology", pinned: false } as never,
        { id: "chat-2", title: "Newton's laws", pinned: false } as never,
      ]}
      userEmail={null}
      userDisplayName={null}
    />,
  );
  const searchButton = screen.getByRole("button", { name: /^Search/ });
  expect(searchButton.getAttribute("aria-keyshortcuts")).toBe("Meta+K Control+K");

  fireEvent.keyDown(window, { key: "k", ctrlKey: true });
  const input = screen.getByRole("textbox", { name: "Search your chats" });
  expect(document.activeElement).toBe(input);

  fireEvent.change(input, { target: { value: "newton" } });
  expect(screen.queryByRole("link", { name: "Cell biology" })).toBeNull();
  screen.getByRole("link", { name: "Newton's laws" });

  fireEvent.keyDown(input, { key: "Escape" });
  expect(screen.queryByRole("textbox", { name: "Search your chats" })).toBeNull();
  screen.getByRole("link", { name: "Cell biology" });
  expect(document.activeElement).toBe(screen.getByRole("button", { name: /^Search/ }));

  fireEvent.click(screen.getByRole("button", { name: /^Search/ }));
  expect(document.activeElement).toBe(screen.getByRole("textbox", { name: "Search your chats" }));
});

it("takes a query handed over by a search box outside the sidebar", () => {
  render(
    <AppSidebar
      chats={[
        { id: "chat-1", title: "Cell biology", pinned: false } as never,
        { id: "chat-2", title: "Newton's laws", pinned: false } as never,
      ]}
      userEmail={null}
      userDisplayName={null}
    />,
  );
  act(() => requestSidebarSearch("cell"));
  const input = screen.getByRole("textbox", { name: "Search your chats" }) as HTMLInputElement;
  expect(input.value).toBe("cell");
  expect(screen.queryByRole("link", { name: "Newton's laws" })).toBeNull();
});

it("keeps the collapse control focused, with centered rail targets and hover and focus tooltips", () => {
  vi.stubGlobal("matchMedia", vi.fn((query: string) => ({
    matches: query === "(min-width: 64rem)", addEventListener: vi.fn(), removeEventListener: vi.fn(),
  })));
  render(<AppSidebar chats={[]} userEmail="student@example.com" userDisplayName="Student" />);
  const collapse = screen.getByRole("button", { name: "Collapse sidebar" });
  act(() => collapse.focus());
  fireEvent.click(collapse);
  const expand = screen.getByRole("button", { name: "Expand sidebar" });
  const newChat = screen.getByRole("link", { name: "New chat" });
  const search = screen.getByRole("button", { name: "Search chats" });
  const account = screen.getByRole("button", { name: "Account menu for Student" });
  const links = within(screen.getByRole("navigation", { name: "Workspace" })).getAllByRole("link");
  expect(document.activeElement).toBe(expand);
  expect(screen.queryByText("Chats")).toBeNull();
  const ordered = [expand, newChat, search, ...links, account];
  for (const [index, item] of ordered.entries()) {
    expect(item.tabIndex).toBe(0);
    expect(item.classList.contains("size-9")).toBe(true);
    expect(item.classList.contains("focus-visible:outline-primary")).toBe(true);
    if (index > 0) expect(ordered[index - 1].compareDocumentPosition(item) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  }

  // Focus handed to Expand shows its tooltip; let it go before hovering.
  expect(screen.getByRole("tooltip").textContent).toBe("Expand sidebar");
  act(() => expand.blur());
  const research = within(screen.getByRole("navigation", { name: "Workspace" })).getByRole("link", { name: "Research" });
  fireEvent.mouseEnter(research);
  expect(screen.getByRole("tooltip").textContent).toBe("Research");
  fireEvent.mouseLeave(research);
  expect(screen.queryByRole("tooltip")).toBeNull();
  act(() => research.focus());
  expect(screen.getByRole("tooltip").textContent).toBe("Research");
  fireEvent.keyDown(research, { key: "Escape" });
  expect(screen.queryByRole("tooltip")).toBeNull();
  expect(document.activeElement).toBe(research);

  act(() => expand.focus());
  expect(screen.getByRole("tooltip").textContent).toBe("Expand sidebar");
  fireEvent.click(expand);
  expect(screen.getByText("Chats")).toBeTruthy();
  expect(document.activeElement).toBe(screen.getByRole("button", { name: "Collapse sidebar" }));
});

it("expands a collapsed rail when the search is asked for, so there is a list to filter", () => {
  vi.stubGlobal("matchMedia", vi.fn((query: string) => ({
    matches: query === "(min-width: 64rem)", addEventListener: vi.fn(), removeEventListener: vi.fn(),
  })));
  render(<AppSidebar chats={[]} userEmail={null} userDisplayName={null} />);
  fireEvent.click(screen.getByRole("button", { name: "Collapse sidebar" }));
  fireEvent.click(screen.getByRole("button", { name: "Search chats" }));
  expect(screen.getByRole("button", { name: "Collapse sidebar" })).toBeTruthy();
  expect(document.activeElement).toBe(screen.getByRole("textbox", { name: "Search your chats" }));
});

describe("shared menu keyboard behavior", () => {
  it("unmounts closed items and navigates only enabled items", () => {
    render(
      <Menu trigger={<span>Actions</span>} triggerLabel="Actions menu">
        <MenuItem onSelect={vi.fn()}>First</MenuItem>
        <MenuItem disabled onSelect={vi.fn()}>
          Disabled
        </MenuItem>
        <MenuItem onSelect={vi.fn()}>Last</MenuItem>
      </Menu>,
    );
    const trigger = screen.getByRole("button", { name: "Actions menu" });

    expect(screen.queryByRole("menuitem")).toBeNull();
    trigger.focus();
    fireEvent.click(trigger);

    const first = screen.getByRole("menuitem", { name: "First" });
    const last = screen.getByRole("menuitem", { name: "Last" });
    expect(document.activeElement).toBe(first);

    fireEvent.keyDown(document, { key: "ArrowDown" });
    expect(document.activeElement).toBe(last);
    fireEvent.keyDown(document, { key: "Home" });
    expect(document.activeElement).toBe(first);
    fireEvent.keyDown(document, { key: "End" });
    expect(document.activeElement).toBe(last);

    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("menuitem")).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it("opens at the last item with ArrowUp and lets Tab leave", () => {
    render(
      <Menu trigger={<span>Actions</span>} triggerLabel="Actions menu">
        <MenuItem onSelect={vi.fn()}>First</MenuItem>
        <MenuItem onSelect={vi.fn()}>Last</MenuItem>
      </Menu>,
    );
    const trigger = screen.getByRole("button", { name: "Actions menu" });

    trigger.focus();
    fireEvent.keyDown(trigger, { key: "ArrowUp" });
    expect(document.activeElement).toBe(
      screen.getByRole("menuitem", { name: "Last" }),
    );

    // Tab is left to the browser, but it resolves the next control from
    // whatever holds focus once the handler returns. Closing unmounts the
    // focused item, so the menu parks focus on its trigger first and tabbing
    // carries on from there rather than restarting at <body>.
    expect(fireEvent.keyDown(document, { key: "Tab" })).toBe(true);
    expect(screen.queryByRole("menuitem")).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  // The browser runs a submit button's activation behavior after the click has
  // finished dispatching, and resolves the button's form owner at that point —
  // so a panel that closes on the click disconnects the form and the
  // submission is dropped silently.
  //
  // jsdom cannot show the dropped submission: Testing Library wraps fireEvent
  // in act(), so React's unmount is deferred until after the activation
  // behavior has already run, and the submit fires either way. The ordering
  // that causes it in a real browser is observable though, and that is what is
  // pinned here — the close must come from the submit, not from the click
  // ahead of it.
  it("closes a submit item from its submit, not from the click before it", () => {
    const sequence: string[] = [];

    render(
      <Menu
        trigger={<span>Actions</span>}
        triggerLabel="Actions menu"
        onOpenChange={(next) => sequence.push(next ? "open" : "close")}
      >
        <form
          onSubmit={(event) => {
            event.preventDefault();
            sequence.push("submit");
          }}
        >
          <MenuItem type="submit" onSelect={vi.fn()}>
            Sign out
          </MenuItem>
        </form>
      </Menu>,
    );

    fireEvent.click(screen.getByRole("button", { name: "Actions menu" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Sign out" }));

    // A "close" ahead of "submit" is the bug: it is the click handler tearing
    // the form out from under the submission that is about to be started.
    expect(sequence).toEqual(["open", "submit", "close"]);
    expect(screen.queryByRole("menuitem")).toBeNull();
  });

  it("still closes on a plain item's click", () => {
    render(
      <Menu trigger={<span>Actions</span>} triggerLabel="Actions menu">
        <MenuItem onSelect={vi.fn()}>Plain</MenuItem>
      </Menu>,
    );

    fireEvent.click(screen.getByRole("button", { name: "Actions menu" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Plain" }));

    expect(screen.queryByRole("menuitem")).toBeNull();
  });
});

describe("menu consumers", () => {
  it("closes the mobile navigation on Escape and returns focus to Menu", () => {
    render(<AppSidebar chats={[]} userEmail={null} userDisplayName={null} />);
    const menu = screen.getByRole("button", { name: "Menu" });
    const navigation = screen.getByRole("navigation", { name: "Workspace" });
    const controls = document.getElementById(menu.getAttribute("aria-controls")!);

    expect(controls?.contains(navigation)).toBe(true);
    expect(menu.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(menu);
    expect(menu.getAttribute("aria-expanded")).toBe("true");

    const research = screen.getByRole("link", { name: "Research" });
    research.focus();
    fireEvent.keyDown(research, { key: "Escape" });
    expect(menu.getAttribute("aria-expanded")).toBe("false");
    expect(document.activeElement).toBe(menu);
  });

  it("keeps account actions absent while closed and restores on Escape", () => {
    render(
      <UserProfileCard
        email="student@example.com"
        displayName="Student"
      />,
    );
    const trigger = screen.getByRole("button", {
      name: "Account menu for Student",
    });

    expect(screen.queryByRole("menuitem", { name: "Settings" })).toBeNull();
    trigger.focus();
    fireEvent.click(trigger);
    expect(document.activeElement).toBe(
      screen.getByRole("menuitem", { name: "Settings" }),
    );

    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("menuitem", { name: "Settings" })).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it("keeps document filters absent while their menu is closed", () => {
    render(<DocumentsLibrary documents={[]} collections={[]} />);
    const trigger = screen.getByRole("button", { name: "Filter documents" });

    expect(screen.queryByRole("menuitem", { name: /All documents/ })).toBeNull();
    fireEvent.click(trigger);
    expect(document.activeElement).toBe(
      screen.getByRole("menuitem", { name: /All documents/ }),
    );
    fireEvent.click(screen.getByRole("menuitem", { name: /All documents/ }));
    expect(screen.queryByRole("menuitem", { name: /All documents/ })).toBeNull();
  });

  it("unmounts the portalled chat menu and handles outside clicks", () => {
    render(
      <>
        <button type="button">Outside</button>
        <AppSidebar
          chats={[
            {
              id: "chat-1",
              title: "Cell biology",
              pinned: false,
            } as never,
          ]}
          userEmail={null}
          userDisplayName={null}
        />
      </>,
    );
    const trigger = screen.getByRole("button", {
      name: "More actions for Cell biology",
    });

    expect(screen.queryByRole("menuitem", { name: "Pin" })).toBeNull();
    fireEvent.click(trigger);
    expect(document.activeElement).toBe(
      screen.getByRole("menuitem", { name: "Pin" }),
    );

    fireEvent.mouseDown(screen.getByRole("button", { name: "Outside" }));
    expect(screen.queryByRole("menuitem", { name: "Pin" })).toBeNull();
  });

  it("keeps each chat to one row, its actions button overlaid rather than stacked", () => {
    // The wrapper once carried both `relative` and `absolute`. Tailwind emits
    // `.absolute` first, so `relative` won and the hidden actions button took a
    // second row under every chat title. jsdom has no stylesheet to lose that
    // fight in, so the class list is what is asserted.
    render(
      <AppSidebar
        chats={[{ id: "chat-1", title: "Cell biology", pinned: false } as never]}
        userEmail={null}
        userDisplayName={null}
      />,
    );

    const wrapper = screen.getByRole("button", {
      name: "More actions for Cell biology",
    }).parentElement!;

    expect(wrapper.classList.contains("absolute")).toBe(true);
    expect(wrapper.classList.contains("relative")).toBe(false);
  });
});

describe("the menu wrapper's position", () => {
  it("is relative by default, so an inline panel anchors to it", () => {
    render(
      <Menu trigger={<span>Actions</span>} triggerLabel="Actions menu">
        <MenuItem onSelect={vi.fn()}>First</MenuItem>
      </Menu>,
    );

    expect(
      screen.getByRole("button", { name: "Actions menu" }).parentElement!.classList.contains("relative"),
    ).toBe(true);
  });

  it("leaves positioning to a caller that sets it", () => {
    expect(hasPositionUtility("absolute right-1 top-1/2")).toBe(true);
    expect(hasPositionUtility("shrink-0 sticky")).toBe(true);
    expect(hasPositionUtility("shrink-0")).toBe(false);
    expect(hasPositionUtility(undefined)).toBe(false);
    // Only a base utility replaces the default; a breakpoint variant does not
    // position the wrapper below that breakpoint.
    expect(hasPositionUtility("lg:absolute")).toBe(false);
    expect(hasPositionUtility("absolute-ish")).toBe(false);
  });
});
