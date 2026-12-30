"use client";

import { Fragment, useState, type ReactNode } from "react";
import Link from "next/link";
import { useDocumentView } from "@/src/features/documents/ui/detail/document-view-context";
import { DeleteDocumentDialog } from "@/src/features/documents/ui/detail/delete-document-dialog";
import {
  RegenerateAllDialog,
  RegenerateAllStatus,
} from "@/src/features/documents/ui/detail/regenerate-all-dialog";
import { useRegenerateAll } from "@/src/features/documents/ui/detail/use-regenerate-all";
import type { RegeneratePrices } from "@/src/features/documents/domain/regenerate";
import type { PrimaryAction } from "@/src/features/documents/domain/library";
import { buttonVariants } from "@/src/ui/button";
import { Menu, MenuItem, MenuLinkItem, MenuSeparator } from "@/src/ui/menu";
import {
  ChatIcon,
  DownloadIcon,
  ExternalLinkIcon,
  MoreHorizontalIcon,
  PencilIcon,
  RefreshIcon,
  TrashIcon,
} from "@/src/ui/icons";

export type HeaderMetaItem = { text: string; mono?: boolean; tone?: "warning" };

type DocumentDetailHeaderProps = {
  documentId: string;
  title: string;
  /** Already-formatted: "PDF", "Text extracted from PDF", "Updated Aug 31". */
  meta: HeaderMetaItem[];
  collection: { id: string; name: string } | null;
  primary: PrimaryAction;
  /** The quiz, when the primary button is not already about it. */
  secondary: { label: string; href: string } | null;
  studyPartnerHref: string;
  fileUrl: string | null;
  exportHref: string;
  /** What "Regenerate everything" would rewrite; empty means nothing exists yet. */
  regenerateTargets: string[];
  /** The most rewriting each part can cost. The student is shown the sum. */
  regeneratePrices: RegeneratePrices;
  summaryEdited: boolean;
  summaryCount: number;
  flashcardCount: number;
  quizQuestionCount: number;
  researchUseCount?: number;
  /** The tab strip, laid under the title. */
  tabs?: ReactNode;
};

export function DocumentDetailHeader({
  documentId,
  title,
  meta,
  collection,
  primary,
  secondary,
  studyPartnerHref,
  fileUrl,
  exportHref,
  regenerateTargets,
  regeneratePrices,
  summaryEdited,
  summaryCount,
  flashcardCount,
  quizQuestionCount,
  researchUseCount,
  tabs,
}: DocumentDetailHeaderProps) {
  const { setView } = useDocumentView();
  const [deleteOpen, setDeleteOpen] = useState(false);
  // Here, not in the dialog, so that closing the dialog doesn't end it.
  const regenerate = useRegenerateAll(documentId, regeneratePrices);
  const canRegenerate = regenerateTargets.length > 0 || regenerate.running;
  const crumb = "touch-target rounded-row text-faint hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

  return (
    <header className="flex flex-col gap-3 border-b border-border">
      <nav aria-label="Breadcrumb" className="flex items-center gap-1.5 text-meta text-faint">
        <Link href="/library" className={crumb}>
          Library
        </Link>
        <span aria-hidden="true">/</span>
        {collection ? (
          <Link href={`/library?collection=${encodeURIComponent(collection.id)}`} className={crumb}>
            {collection.name}
          </Link>
        ) : (
          <Link href="/library?collection=uncategorized" className={crumb}>
            Uncategorized
          </Link>
        )}
      </nav>

      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between sm:gap-4">
        <div className="flex min-w-0 flex-col gap-1">
          <h1 className="text-[22px] leading-tight font-semibold tracking-[-0.015em] text-foreground">{title}</h1>
          <p className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-meta text-faint">
            {meta.map((item, index) => (
              <Fragment key={item.text}>
                {index > 0 ? <span aria-hidden="true">·</span> : null}
                <span className={[item.mono ? "font-mono" : "", item.tone === "warning" ? "text-warning" : ""].join(" ")}>
                  {item.text}
                </span>
              </Fragment>
            ))}
          </p>
        </div>

        <div className="flex shrink-0 flex-row-reverse items-center justify-end gap-2 sm:flex-row">
          <Menu
            triggerLabel="More document actions"
            triggerClassName="inline-flex size-8 items-center justify-center rounded-control border border-border-strong text-muted transition-colors hover:border-border-stronger hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            trigger={<MoreHorizontalIcon className="size-4" />}
          >
            <MenuItem onSelect={() => setView("original")}>
              <PencilIcon className="size-4" />
              Edit notes and details
            </MenuItem>
            <MenuLinkItem href={studyPartnerHref}>
              <ChatIcon className="size-4" />
              Open in Study Partner
            </MenuLinkItem>
            {fileUrl ? (
              <MenuLinkItem href={fileUrl} newTab>
                <ExternalLinkIcon className="size-4" />
                Open PDF
              </MenuLinkItem>
            ) : null}
            {canRegenerate ? (
              <MenuItem onSelect={regenerate.show}>
                <RefreshIcon className="size-4" />
                Regenerate everything
              </MenuItem>
            ) : null}
            {/* A route handler, so the browser requests it itself rather than
                the client router. Not `download`: the route redirects an
                expired session to /login, and the attribute would save that
                page as a file. Its Content-Disposition: attachment is what
                makes a successful export download. */}
            <MenuLinkItem href={exportHref} native>
              <DownloadIcon className="size-4" />
              Export study materials
            </MenuLinkItem>
            <MenuSeparator />
            <MenuItem tone="danger" onSelect={() => setDeleteOpen(true)}>
              <TrashIcon className="size-4" />
              Delete document
            </MenuItem>
          </Menu>

          {secondary ? (
            <Link href={secondary.href} className={buttonVariants({ variant: "secondary", size: "sm" })}>
              {secondary.label}
            </Link>
          ) : null}

          {primary.kind === "link" ? (
            <Link href={primary.href} className={buttonVariants({ size: "sm" })}>
              {primary.label}
            </Link>
          ) : (
            <button type="button" onClick={() => setView(primary.tab)} className={buttonVariants({ size: "sm" })}>
              {primary.label}
            </button>
          )}
        </div>
      </div>

      {tabs}

      <DeleteDocumentDialog
        open={deleteOpen}
        onClose={() => setDeleteOpen(false)}
        documentId={documentId}
        title={title}
        summaryCount={summaryCount}
        flashcardCount={flashcardCount}
        quizQuestionCount={quizQuestionCount}
        researchUseCount={researchUseCount}
      />

      <RegenerateAllStatus run={regenerate} />
      <RegenerateAllDialog run={regenerate} targets={regenerateTargets} summaryEdited={summaryEdited} />
    </header>
  );
}
