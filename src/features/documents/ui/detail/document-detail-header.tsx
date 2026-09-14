"use client";

import { Fragment, useState } from "react";
import Link from "next/link";
import { useDocumentView } from "@/src/features/documents/ui/detail/document-view-context";
import { DeleteDocumentDialog } from "@/src/features/documents/ui/detail/delete-document-dialog";
import { RegenerateAllDialog } from "@/src/features/documents/ui/detail/regenerate-all-dialog";
import { Button, buttonVariants } from "@/src/ui/button";
import { Menu, MenuItem, MenuLinkItem, MenuSeparator } from "@/src/ui/menu";
import {
  ArrowLeftIcon,
  ChatIcon,
  DownloadIcon,
  MoreHorizontalIcon,
  PencilIcon,
  RefreshIcon,
  TrashIcon,
} from "@/src/ui/icons";

type DocumentDetailHeaderProps = {
  documentId: string;
  title: string;
  /** Already-formatted facts: "PDF", "2.4 MB", "10,430 words", "Uploaded Aug 4, 2026". */
  facts: string[];
  collection: { id: string; name: string } | null;
  isPending: boolean;
  studyPartnerHref: string;
  fileUrl: string | null;
  exportHref: string;
  /** What "Regenerate everything" would rewrite; empty means nothing exists yet. */
  regenerateTargets: string[];
  summaryEdited: boolean;
  summaryCount: number;
  flashcardCount: number;
  quizQuestionCount: number;
};

export function DocumentDetailHeader({
  documentId,
  title,
  facts,
  collection,
  isPending,
  studyPartnerHref,
  fileUrl,
  exportHref,
  regenerateTargets,
  summaryEdited,
  summaryCount,
  flashcardCount,
  quizQuestionCount,
}: DocumentDetailHeaderProps) {
  const { setView } = useDocumentView();
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [regenerateOpen, setRegenerateOpen] = useState(false);
  const canRegenerate = regenerateTargets.length > 0;

  return (
    <header className="flex flex-col gap-5">
      <Link
        href="/documents"
        className="inline-flex items-center gap-2 self-start rounded-sm text-sm font-semibold text-muted transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <ArrowLeftIcon className="size-[15px]" />
        All documents
      </Link>

      <div className="flex flex-wrap items-end justify-between gap-8">
        <div className="min-w-0">
          <p className="text-[11px] font-semibold uppercase tracking-[0.2em] text-muted">
            Document
          </p>
          <h1 className="mt-2.5 text-[27px] leading-[1.15] text-foreground sm:text-[34px]">
            {title}
          </h1>

          <div className="mt-3 flex flex-wrap items-center gap-2.5 text-[13px] text-muted">
            {facts.map((fact, index) => (
              <Fragment key={fact}>
                {index > 0 ? (
                  <span aria-hidden className="opacity-50">
                    ·
                  </span>
                ) : null}
                <span>{fact}</span>
              </Fragment>
            ))}

            {collection ? (
              <>
                <span aria-hidden className="opacity-50">
                  ·
                </span>
                <Link
                  href={`/documents?collection=${collection.id}`}
                  className="rounded-sm text-muted underline decoration-muted/40 underline-offset-[3px] transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  {collection.name}
                </Link>
              </>
            ) : null}

            {isPending ? (
              <>
                <span aria-hidden className="opacity-50">
                  ·
                </span>
                <span className="inline-flex items-center gap-1.5 text-warning">
                  <span aria-hidden className="size-1.5 rounded-full bg-warning" />
                  Awaiting ingestion
                </span>
              </>
            ) : null}
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-end gap-2">
          <Link
            href={studyPartnerHref}
            className={buttonVariants({ variant: "primary", size: "md" })}
          >
            <ChatIcon className="size-4" />
            Study with Thales
          </Link>

          {fileUrl ? (
            <a
              href={fileUrl}
              target="_blank"
              rel="noreferrer"
              className={buttonVariants({ variant: "secondary", size: "md" })}
            >
              Open PDF
            </a>
          ) : null}

          {canRegenerate ? (
            <Button
              variant="secondary"
              onClick={() => setRegenerateOpen(true)}
            >
              <RefreshIcon className="size-[15px]" />
              Regenerate
            </Button>
          ) : null}

          <Button variant="ghost" onClick={() => setView("notes")}>
            <PencilIcon className="size-[15px]" />
            Edit notes
          </Button>

          <Button
            variant="ghost"
            onClick={() => setDeleteOpen(true)}
            className="text-error hover:bg-error/10 hover:text-error"
          >
            <TrashIcon className="size-[15px]" />
            Delete
          </Button>

          <Menu
            triggerLabel="More document actions"
            triggerClassName="inline-flex size-10 items-center justify-center rounded-full border border-border text-muted transition-colors hover:bg-surface-strong hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            trigger={<MoreHorizontalIcon className="size-4" />}
          >
            <MenuItem onSelect={() => setView("notes")}>
              <PencilIcon className="size-4" />
              Document settings
            </MenuItem>
            {canRegenerate ? (
              <MenuItem onSelect={() => setRegenerateOpen(true)}>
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
        </div>
      </div>

      <DeleteDocumentDialog
        open={deleteOpen}
        onClose={() => setDeleteOpen(false)}
        documentId={documentId}
        title={title}
        summaryCount={summaryCount}
        flashcardCount={flashcardCount}
        quizQuestionCount={quizQuestionCount}
      />

      <RegenerateAllDialog
        open={regenerateOpen}
        onClose={() => setRegenerateOpen(false)}
        documentId={documentId}
        targets={regenerateTargets}
        summaryEdited={summaryEdited}
      />
    </header>
  );
}
