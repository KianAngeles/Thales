"use client";

import {
  createContext,
  useContext,
  useEffect,
  useRef,
  type MutableRefObject,
  type ReactNode,
} from "react";

type SubmitFileFn = (file: File) => void;
type OpenFormFn = () => void;

// Two slots, kept as separate contexts so each value is a plain ref object:
// the upload form registers how to receive a dropped file, and the "Add
// document" dialog registers how to reveal that form. A drop needs both,
// because the form is hidden inside the dialog until it is asked for.
const SubmitFileContext =
  createContext<MutableRefObject<SubmitFileFn | null> | null>(null);
const OpenFormContext =
  createContext<MutableRefObject<OpenFormFn | null> | null>(null);

export function DocumentsUploadHandlerProvider({ children }: { children: ReactNode }) {
  const submitFileRef = useRef<SubmitFileFn | null>(null);
  const openFormRef = useRef<OpenFormFn | null>(null);

  return (
    <SubmitFileContext.Provider value={submitFileRef}>
      <OpenFormContext.Provider value={openFormRef}>
        {children}
      </OpenFormContext.Provider>
    </SubmitFileContext.Provider>
  );
}

export function useRegisterDocumentsUploadHandler(handler: SubmitFileFn) {
  const handlerRef = useContext(SubmitFileContext);

  useEffect(() => {
    if (!handlerRef) {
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

export function useRegisterDocumentsFormOpener(open: OpenFormFn) {
  const openRef = useContext(OpenFormContext);

  useEffect(() => {
    if (!openRef) {
      return;
    }

    openRef.current = open;

    return () => {
      if (openRef.current === open) {
        openRef.current = null;
      }
    };
  }, [openRef, open]);
}

export function useDocumentsUploadHandlerRef() {
  return useContext(SubmitFileContext);
}

export function useDocumentsFormOpenerRef() {
  return useContext(OpenFormContext);
}
