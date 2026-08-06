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

const DocumentsUploadHandlerContext =
  createContext<MutableRefObject<SubmitFileFn | null> | null>(null);

export function DocumentsUploadHandlerProvider({ children }: { children: ReactNode }) {
  const handlerRef = useRef<SubmitFileFn | null>(null);

  return (
    <DocumentsUploadHandlerContext.Provider value={handlerRef}>
      {children}
    </DocumentsUploadHandlerContext.Provider>
  );
}

export function useRegisterDocumentsUploadHandler(handler: SubmitFileFn) {
  const handlerRef = useContext(DocumentsUploadHandlerContext);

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

export function useDocumentsUploadHandlerRef() {
  return useContext(DocumentsUploadHandlerContext);
}
