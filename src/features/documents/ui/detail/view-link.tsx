"use client";

import type { ReactNode } from "react";
import type { DocumentView } from "@/src/features/documents/domain/document-view";
import { useDocumentView } from "@/src/features/documents/ui/detail/document-view-context";
import { buttonVariants } from "@/src/ui/button";

// The two ways a panel points at another panel. Both are client leaves the
// server page can drop anywhere inside the workspace.

/** A quiet inline "Open summary →" style link. */
export function ViewLink({
  view,
  children,
  className,
}: {
  view: DocumentView;
  children: ReactNode;
  className?: string;
}) {
  const { setView } = useDocumentView();

  return (
    <button
      type="button"
      onClick={() => setView(view)}
      className={[
        "text-sm font-semibold text-primary transition-colors hover:text-primary-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-sm",
        className,
      ]
        .filter(Boolean)
        .join(" ")}
    >
      {children}
    </button>
  );
}

/** The same jump, wearing a button. */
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
