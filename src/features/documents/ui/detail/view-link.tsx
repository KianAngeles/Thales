"use client";

import type { ReactNode } from "react";
import type { DocumentView } from "@/src/features/documents/domain/document-view";
import { useDocumentView } from "@/src/features/documents/ui/detail/document-view-context";
import { buttonVariants } from "@/src/ui/button";

// How a panel points at another tab: a client leaf the server page can drop
// anywhere inside the workspace.

/** A jump to another tab, wearing a button. */
export function ViewButton({
  view,
  children,
  variant = "secondary",
  size = "md",
  className,
}: {
  view: DocumentView;
  children: ReactNode;
  variant?: "primary" | "secondary" | "ghost";
  size?: "sm" | "md" | "lg";
  className?: string;
}) {
  const { setView } = useDocumentView();

  return (
    <button
      type="button"
      onClick={() => setView(view)}
      className={buttonVariants({ variant, size, className })}
    >
      {children}
    </button>
  );
}
