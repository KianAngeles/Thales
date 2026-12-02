"use client";

import {
  createContext,
  useContext,
  useEffect,
  useRef,
  type MutableRefObject,
  type ReactNode,
} from "react";

type OpenWithSelectionFn = (selectedText: string) => void;

// A selection made on the page (e.g. in a saved summary) needs to hand text
// to the widget, which lives as a sibling in the layout, not an ancestor —
// same ref-in-context shape as documents-upload-context.tsx.
const OpenWithSelectionContext =
  createContext<MutableRefObject<OpenWithSelectionFn | null> | null>(null);

export function AskWidgetProvider({ children }: { children: ReactNode }) {
  const handlerRef = useRef<OpenWithSelectionFn | null>(null);

  return (
    <OpenWithSelectionContext.Provider value={handlerRef}>
      {children}
    </OpenWithSelectionContext.Provider>
  );
}

/**
 * Claims the page's "Ask about this" selections. Null claims nothing: the
 * floating helper passes null on a document page, where the inline document
 * chat is the one that should receive them.
 */
export function useRegisterAskWidgetHandler(handler: OpenWithSelectionFn | null) {
  const handlerRef = useContext(OpenWithSelectionContext);

  useEffect(() => {
    if (!handlerRef || !handler) {
      return;
    }

    handlerRef.current = handler;

    return () => {
      if (handlerRef.current === handler) {
        handlerRef.current = null;
      }
    };
  }, [handlerRef, handler]);
}

export function useAskWidget() {
  const handlerRef = useContext(OpenWithSelectionContext);

  return (selectedText: string) => {
    handlerRef?.current?.(selectedText);
  };
}
