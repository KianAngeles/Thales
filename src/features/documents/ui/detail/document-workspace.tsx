"use client";

import { useCallback, useLayoutEffect, useState, type ReactNode } from "react";
import type { DocumentView } from "@/src/features/documents/domain/document-view";
import {
  DocumentViewProvider,
  useDocumentView,
} from "@/src/features/documents/ui/detail/document-view-context";
import { RegeneratingProvider } from "@/src/features/documents/ui/detail/regenerating-context";
import { forgetAddress, replaceAddress } from "@/src/ui/app/pending-actions";
import { Tabs, tabPanelId, type TabItem } from "@/src/ui/tabs";

// The tabbed shell. Every panel arrives already rendered on the server, so the
// notes form, the summary editor and the PDF viewer are composed exactly as
// the server built them; this component only decides which one is visible.

type DocumentWorkspaceProps = {
  initialView: DocumentView;
  tabs: TabItem<DocumentView>[];
  header: ReactNode;
  /** Your progress, then the document chat. */
  aside: ReactNode;
  panels: Record<DocumentView, ReactNode>;
};

/** The tab strip, placed by the header under the title. */
export function DocumentTabs({ items }: { items: TabItem<DocumentView>[] }) {
  const { view, setView } = useDocumentView();

  return (
    <Tabs
      label="Document views"
      idPrefix="document"
      items={items}
      value={view}
      onChange={setView}
      className="-mx-3 border-b-0"
    />
  );
}

export function DocumentWorkspace({ initialView, tabs, header, aside, panels }: DocumentWorkspaceProps) {
  const [view, setViewState] = useState<DocumentView>(initialView);
  // Every panel a student has opened, so it can stay mounted afterwards.
  //
  // Mounting all four up front looks tidier but breaks the PDF: the viewer
  // measures its container once on mount to size the pages, and a container
  // inside a `hidden` panel measures zero, with no resize event later to
  // correct it. Mounting on first open measures a laid-out box; keeping it
  // mounted afterwards means coming back does not re-download the file, and an
  // unsaved note draft survives a look at the quiz.
  const [opened, setOpened] = useState<DocumentView[]>([initialView]);

  const setView = useCallback((next: DocumentView) => {
    setViewState(next);
    setOpened((previous) => (previous.includes(next) ? previous : [...previous, next]));

    // replaceState rather than router.replace: this only needs the URL to stay
    // shareable and survive a reload. Going through the router would re-run the
    // server render and remount the PDF viewer, which is the one thing on this
    // page that is expensive to build twice.
    // While something is being saved or made, the router hears of it afterwards.
    replaceAddress("view", (url) => {
      if (next === "summary") {
        url.searchParams.delete("view");
      } else {
        url.searchParams.set("view", next);
      }
    });
  }, []);

  // An action that redirects draws this again from scratch, on the tab it names.
  // A layout effect: a passive one can come after the timer that tells the router.
  useLayoutEffect(() => () => forgetAddress("view"), []);

  return (
    <DocumentViewProvider value={{ view, setView }}>
      <RegeneratingProvider>
      <div className="xl:-my-8 xl:-mr-8 xl:flex xl:min-h-dvh">
        <div className="min-w-0 flex-1 xl:pt-[18px] xl:pr-7">
          {header}

          <div className="mx-auto w-full max-w-[640px] py-6">
            {tabs.map((tab) => (
              <div
                key={tab.value}
                id={tabPanelId("document", tab.value)}
                role="tabpanel"
                aria-labelledby={`document-tab-${tab.value}`}
                tabIndex={0}
                hidden={tab.value !== view}
                className="rounded-panel focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ring"
              >
                {opened.includes(tab.value) ? panels[tab.value] : null}
              </div>
            ))}
          </div>
        </div>

        <aside
          aria-label="Study and ask"
          className="flex flex-col border-t border-border xl:sticky xl:top-0 xl:h-dvh xl:w-[320px] xl:shrink-0 xl:self-start xl:border-t-0 xl:border-l"
        >
          {aside}
        </aside>
      </div>
      </RegeneratingProvider>
    </DocumentViewProvider>
  );
}
