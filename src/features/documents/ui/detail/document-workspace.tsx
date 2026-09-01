"use client";

import { useCallback, useState, type ReactNode } from "react";
import {
  type DocumentView,
} from "@/src/features/documents/domain/document-view";
import { DocumentViewProvider } from "@/src/features/documents/ui/detail/document-view-context";
import { Tabs, tabPanelId, type TabItem } from "@/src/ui/tabs";

// The tabbed shell. Every panel arrives already rendered on the server, so the
// notes form, the summary editor and the PDF viewer are composed exactly as
// they were when this page was one long scroll — this component only decides
// which of them is visible.

type DocumentWorkspaceProps = {
  initialView: DocumentView;
  tabs: TabItem<DocumentView>[];
  header: ReactNode;
  sidebar: ReactNode;
  panels: Partial<Record<DocumentView, ReactNode>>;
};

export function DocumentWorkspace({
  initialView,
  tabs,
  header,
  sidebar,
  panels,
}: DocumentWorkspaceProps) {
  const [view, setViewState] = useState<DocumentView>(initialView);
  // Every panel a student has opened, so it can stay mounted afterwards.
  //
  // Mounting all six up front looks tidier but breaks the PDF: the viewer
  // measures its container once on mount to size the pages, and a container
  // inside a `hidden` panel measures zero, with no resize event later to
  // correct it. Mounting on first open measures a laid-out box; keeping it
  // mounted afterwards means coming back does not re-download the file, and an
  // unsaved note draft survives a look at the quiz.
  const [opened, setOpened] = useState<DocumentView[]>([initialView]);

  const setView = useCallback((next: DocumentView) => {
    setViewState(next);
    setOpened((previous) =>
      previous.includes(next) ? previous : [...previous, next],
    );

    // replaceState rather than router.replace: this only needs the URL to stay
    // shareable and survive a reload. Going through the router would re-run the
    // server render and remount the PDF viewer, which is the one thing on this
    // page that is expensive to build twice.
    const url = new URL(window.location.href);

    if (next === "overview") {
      url.searchParams.delete("view");
    } else {
      url.searchParams.set("view", next);
    }

    window.history.replaceState(window.history.state, "", url);
  }, []);

  return (
    <DocumentViewProvider value={{ view, setView }}>
      {header}

      <Tabs
        label="Study views"
        idPrefix="document"
        items={tabs}
        value={view}
        onChange={setView}
        className="mt-6"
      />

      <div className="mt-8 grid items-start gap-9 xl:grid-cols-[minmax(0,1fr)_348px]">
        <div className="min-w-0">
          {tabs.map((tab) => {
            const panel = panels[tab.value];

            if (!panel) {
              return null;
            }

            return (
              <div
                key={tab.value}
                id={tabPanelId("document", tab.value)}
                role="tabpanel"
                aria-labelledby={`document-tab-${tab.value}`}
                tabIndex={0}
                hidden={tab.value !== view}
                className="focus-visible:outline-none"
              >
                {opened.includes(tab.value) ? panel : null}
              </div>
            );
          })}
        </div>

        <aside
          aria-label="Study sidebar"
          className="grid gap-8 md:grid-cols-2 xl:sticky xl:top-6 xl:grid-cols-1"
        >
          {sidebar}
        </aside>
      </div>
    </DocumentViewProvider>
  );
}
