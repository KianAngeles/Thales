"use client";

import dynamic from "next/dynamic";

// pdfjs-dist touches browser-only globals (DOMMatrix, etc.) at module
// top-level, which breaks Next's SSR pass for the real implementation even
// though it's already marked "use client" — that alone doesn't skip SSR,
// only a dynamic import with ssr:false does, and dynamic() itself has to be
// called from a Client Component rather than the Server Component page
// that renders this.
export const PdfSelectableViewer = dynamic(
  () =>
    import("@/app/_components/documents/pdf-selectable-viewer").then(
      (mod) => mod.PdfSelectableViewer,
    ),
  {
    ssr: false,
    loading: () => (
      <div className="flex h-[75vh] w-full items-center justify-center bg-background/40 text-sm text-muted">
        Loading PDF viewer…
      </div>
    ),
  },
);
