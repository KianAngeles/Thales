"use client";

import Link from "next/link";
import {
  useActionState,
  useMemo,
  useState,
  useSyncExternalStore,
  useTransition,
  type ReactNode,
  type SVGProps,
} from "react";
import {
  createCollectionAction,
  deleteCollectionAction,
  renameCollectionAction,
  type CollectionFormState,
} from "@/src/features/documents/actions/collections";
import {
  deleteDocumentsAction,
  moveDocumentsToCollectionAction,
  renameDocumentAction,
} from "@/src/features/documents/actions/documents";
import { GenerateCollectionQuizForm } from "@/src/features/documents/ui/generate-collection-quiz-form";
import { DeleteDocumentDialog } from "@/src/features/documents/ui/detail/delete-document-dialog";
import { useSignInPrompt } from "@/src/features/auth/ui/sign-in-prompt";
import {
  MAX_COLLECTION_DOCUMENTS,
  MIN_COLLECTION_DOCUMENTS,
} from "@/src/features/documents/domain/study-limits";
import {
  countChips,
  filterLibrary,
  getOutputSteps,
  getReadiness,
  LIBRARY_CHIPS,
  LIBRARY_SORTS,
  libraryViewStorageKey,
  parseLibraryView,
  READINESS_LABELS,
  type CollectionTab,
  type LibraryChip,
  type LibrarySort,
  type LibraryView,
} from "@/src/features/documents/domain/library";
import type { CollectionSummary } from "@/src/features/documents/domain/types";
import { buttonVariants } from "@/src/ui/button";
import { Dialog } from "@/src/ui/dialog";

/** One document as the Library shows it. Dates arrive already formatted. */
export type DocumentLibraryEntry = {
  id: string;
  title: string;
  fileName: string | null;
  isPdf: boolean;
  hasSummary: boolean;
  flashcardCount: number;
  quizQuestionCount: number;
  flashcardSetId: string | null;
  quizSetId: string | null;
  /** Scanned or image-only: only Gemini can read this file. */
  needsGeminiToRead: boolean;
  collectionId: string | null;
  collectionName: string | null;
  masteredCount: number;
  bestScorePercent: number | null;
  attemptCount: number;
  /** "Nov 28", or null when it has never been studied. */
  lastStudied: string | null;
  updated: string;
  chats: Array<{ id: string; title: string }>;
  /** Research projects whose sources use this document. */
  researchUseCount?: number;
};

// A collection id can never be this, so it is safe as the "no collection"
// option in a <select> whose other values are real ids.
const UNCATEGORIZED_TARGET = "__uncategorized__";

const DESKTOP_QUERY = "(min-width: 64rem)";

// Without matchMedia (old browsers, test environments) the panel stays a
// side column, which is the layout every width can at least scroll to.
function readDesktop() {
  return typeof window.matchMedia === "function" ? window.matchMedia(DESKTOP_QUERY).matches : true;
}

function subscribeToDesktop(onChange: () => void) {
  if (typeof window.matchMedia !== "function") {
    return () => {};
  }

  const query = window.matchMedia(DESKTOP_QUERY);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}

function subscribeToStorage(onChange: () => void) {
  window.addEventListener("storage", onChange);
  window.addEventListener("thales:library-view", onChange);
  return () => {
    window.removeEventListener("storage", onChange);
    window.removeEventListener("thales:library-view", onChange);
  };
}

/**
 * Grid or list, remembered per user in local storage. Storage can be off,
 * full or blocked in private windows, so every read and write is allowed to
 * fail and the grid is the fallback.
 */
function useLibraryView(userId: string | null): [LibraryView, (view: LibraryView) => void] {
  const key = libraryViewStorageKey(userId);
  const view = useSyncExternalStore(
    subscribeToStorage,
    () => {
      try {
        return parseLibraryView(window.localStorage.getItem(key));
      } catch {
        return "grid";
      }
    },
    () => "grid" as const,
  );

  function setView(next: LibraryView) {
    try {
      window.localStorage.setItem(key, next);
    } catch {
      // Not remembered; the toggle still works for this visit.
    }
    window.dispatchEvent(new Event("thales:library-view"));
  }

  return [view, setView];
}

function GridIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true" {...props}>
      <rect x="4" y="4" width="7" height="7" rx="1" />
      <rect x="13" y="4" width="7" height="7" rx="1" />
      <rect x="4" y="13" width="7" height="7" rx="1" />
      <rect x="13" y="13" width="7" height="7" rx="1" />
    </svg>
  );
}

function ListViewIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true" {...props}>
      <path d="M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01" />
    </svg>
  );
}

function PlusSmallIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true" {...props}>
      <path d="M12 5v14M5 12h14" />
    </svg>
  );
}

function ChatBubbleIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" aria-hidden="true" {...props}>
      <path d="M4 5h16v11H9l-5 4z" />
    </svg>
  );
}

const LINE_WIDTHS = [92, 84, 96, 70, 88, 94, 60, 80, 90];

/**
 * A drawn page standing in for a thumbnail: the title in small type and a
 * few lines of "text". Real PDF thumbnails are a later feature.
 */
function PagePreview({ title, seed, size }: { title: string; seed: number; size: "card" | "panel" }) {
  const panel = size === "panel";

  return (
    <div
      aria-hidden="true"
      className={[
        "relative flex justify-center overflow-hidden rounded-control border border-border bg-surface-2",
        panel ? "h-[150px] items-end" : "h-[132px] pt-3.5",
      ].join(" ")}
    >
      <div
        className={[
          "flex flex-col gap-[5px] border border-border-stronger bg-background",
          panel ? "h-32 w-[104px] rounded-t-[3px] border-b-0 px-2.5 py-3" : "h-[130px] w-[92px] rounded-[3px] px-[9px] py-2.5",
        ].join(" ")}
      >
        <span className="line-clamp-2 text-[7px] leading-tight font-semibold text-body">{title}</span>
        {Array.from({ length: 7 }, (_, index) => (
          <span
            key={index}
            className="block h-[3px] rounded-[1px] bg-border-stronger"
            style={{ width: `${LINE_WIDTHS[(index + seed) % LINE_WIDTHS.length]}%` }}
          />
        ))}
      </div>
    </div>
  );
}

function StatusDot({ done, size = "sm" }: { done: boolean; size?: "sm" | "md" }) {
  return (
    <span
      aria-hidden="true"
      className={[
        "shrink-0 rounded-full",
        size === "md" ? "size-[7px]" : "size-1.5",
        done ? "bg-foreground" : "border-[1.5px] border-disabled",
      ].join(" ")}
    />
  );
}

function Tag({ children, tone = "neutral" }: { children: ReactNode; tone?: "neutral" | "warning" }) {
  return (
    <span
      className={[
        "inline-flex h-[18px] items-center rounded-[4px] border bg-background px-1.5 text-[10px]",
        tone === "warning" ? "border-warning/45 text-warning" : "border-border-strong text-muted",
      ].join(" ")}
    >
      {children}
    </span>
  );
}

function outputsLabel(document: DocumentLibraryEntry) {
  return {
    cards:
      document.flashcardCount > 0
        ? `${document.flashcardCount} ${document.flashcardCount === 1 ? "card" : "cards"}`
        : "No cards",
    quiz:
      document.bestScorePercent !== null
        ? `${document.bestScorePercent}%`
        : document.quizQuestionCount > 0
          ? "Quiz"
          : "No quiz",
  };
}

function LibraryCard({
  document,
  index,
  selected,
  onPick,
}: {
  document: DocumentLibraryEntry;
  index: number;
  selected: boolean;
  onPick: () => void;
}) {
  const labels = outputsLabel(document);

  return (
    <button
      type="button"
      onClick={onPick}
      aria-pressed={selected}
      className={[
        "flex w-full min-w-0 flex-col gap-2.5 rounded-card border p-2.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none",
        selected ? "border-disabled bg-surface" : "border-border hover:border-border-stronger",
      ].join(" ")}
    >
      <div className="relative">
        <PagePreview title={document.title} seed={index * 2} size="card" />
        <span className="absolute top-2 left-2 font-mono">
          {document.needsGeminiToRead ? (
            <Tag tone="warning">Scanned PDF</Tag>
          ) : (
            <Tag>{document.isPdf ? "PDF" : "Notes"}</Tag>
          )}
        </span>
        <span className="absolute top-2 right-2">
          <Tag>{READINESS_LABELS[getReadiness(document)]}</Tag>
        </span>
      </div>
      <span className="flex min-w-0 flex-col gap-0.5">
        <span className="truncate font-medium text-foreground">{document.title}</span>
        <span className="truncate text-label text-faint">
          {document.collectionName ?? "Uncategorized"} ·{" "}
          {document.lastStudied ? `studied ${document.lastStudied}` : "not studied yet"}
        </span>
      </span>
      <span className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-label text-muted">
        <span className="flex items-center gap-1">
          <StatusDot done={document.hasSummary} />
          Summary
        </span>
        <span className="flex items-center gap-1">
          <StatusDot done={document.flashcardCount > 0} />
          {labels.cards}
        </span>
        <span className="flex items-center gap-1">
          <StatusDot done={document.quizQuestionCount > 0} />
          {labels.quiz}
        </span>
      </span>
    </button>
  );
}

const LIST_COLUMNS = "grid-cols-[minmax(0,1fr)_96px_54px_70px]";

function LibraryRow({
  document,
  selected,
  onPick,
}: {
  document: DocumentLibraryEntry;
  selected: boolean;
  onPick: () => void;
}) {
  const mastery =
    document.flashcardCount > 0 ? Math.round((document.masteredCount / document.flashcardCount) * 100) : 0;

  return (
    <button
      type="button"
      onClick={onPick}
      aria-pressed={selected}
      className={[
        `grid w-full ${LIST_COLUMNS} items-center gap-3 border-t border-border px-3.5 py-2.5 text-left transition-colors focus-visible:relative focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none`,
        selected ? "bg-active" : "hover:bg-surface",
      ].join(" ")}
    >
      <span className="flex min-w-0 flex-col">
        <span className="truncate font-medium text-foreground">{document.title}</span>
        <span className="truncate text-label text-faint">
          {document.fileName ?? (document.isPdf ? "PDF" : "Written notes")}
        </span>
      </span>
      <span className="flex items-center gap-1.5">
        <span className="block h-1 w-[52px] overflow-hidden rounded-[2px] bg-border-strong">
          <span className="block h-full bg-foreground" style={{ width: `${mastery}%` }} />
        </span>
        <span className="font-mono text-label text-faint">
          {document.flashcardCount > 0 ? `${document.masteredCount}/${document.flashcardCount}` : "—"}
        </span>
      </span>
      <span className="font-mono text-muted">
        {document.bestScorePercent !== null ? `${document.bestScorePercent}%` : "—"}
      </span>
      <span className="font-mono text-meta text-faint">{document.lastStudied ?? "never"}</span>
    </button>
  );
}

function DetailPanel({
  document,
  collections,
  onDelete,
}: {
  document: DocumentLibraryEntry;
  collections: CollectionSummary[];
  onDelete: () => void;
}) {
  const steps = getOutputSteps(document);
  const [mode, setMode] = useState<"idle" | "move" | "rename">("idle");
  const [moveTarget, setMoveTarget] = useState(document.collectionId ?? UNCATEGORIZED_TARGET);
  const [title, setTitle] = useState(document.title);
  const [message, setMessage] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function saveMove() {
    startTransition(async () => {
      const result = await moveDocumentsToCollectionAction(
        [document.id],
        moveTarget === UNCATEGORIZED_TARGET ? null : moveTarget,
      );
      setMessage(result.error ?? "Moved.");
      if (!result.error) {
        setMode("idle");
      }
    });
  }

  function saveRename() {
    startTransition(async () => {
      const result = await renameDocumentAction(document.id, title);
      setMessage(result.error ?? "Renamed.");
      if (!result.error) {
        setMode("idle");
      }
    });
  }

  const stats = [
    { label: "Last studied", value: document.lastStudied ?? "Never" },
    {
      label: "Cards mastered",
      value: document.flashcardCount > 0 ? `${document.masteredCount} of ${document.flashcardCount}` : "—",
    },
    { label: "Best quiz score", value: document.bestScorePercent !== null ? `${document.bestScorePercent}%` : "—" },
    { label: "Quiz tries", value: String(document.attemptCount) },
  ];

  return (
    <div className="flex flex-col gap-4">
      <PagePreview title={document.title} seed={3} size="panel" />
      <div className="flex flex-col gap-[3px]">
        <h2 className="text-[16px] font-semibold tracking-[-0.01em] text-foreground">{document.title}</h2>
        <span className="font-mono text-label break-all text-faint">
          {document.fileName ?? (document.isPdf ? "PDF" : "Written notes")}
        </span>
      </div>
      {document.needsGeminiToRead ? (
        <p className="rounded-control border border-warning/45 px-2.5 py-2 text-meta text-warning">
          No text could be extracted from this PDF, so only Gemini can read it. Backup models will refuse.
        </p>
      ) : null}
      <div className="flex gap-2">
        <Link href={`/documents/${document.id}`} className={buttonVariants({ size: "sm", className: "flex-1" })}>
          Open
        </Link>
        <Link
          href={`/study-partner?documentId=${encodeURIComponent(document.id)}`}
          className={buttonVariants({ variant: "secondary", size: "sm", className: "flex-1" })}
        >
          Ask about it
        </Link>
      </div>
      <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-panel border border-border bg-border">
        {stats.map((stat) => (
          <div key={stat.label} className="flex flex-col-reverse bg-background px-3 py-[9px]">
            <dt className="text-label text-faint">{stat.label}</dt>
            <dd className="font-mono text-[15px] text-foreground">{stat.value}</dd>
          </div>
        ))}
      </dl>
      <ul className="flex flex-col overflow-hidden rounded-panel border border-border">
        {steps.map((step, index) => (
          <li
            key={step.key}
            className={["flex items-center gap-2.5 px-3 py-[9px]", index === 0 ? "" : "border-t border-border"].join(" ")}
          >
            <StatusDot done={step.done} size="md" />
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="font-medium text-foreground">{step.label}</span>
              <span className="truncate text-label text-faint">{step.status}</span>
            </span>
            <Link
              href={step.href}
              aria-label={`${step.action} ${step.label.toLowerCase()}`}
              className={buttonVariants({
                variant: step.primary ? "primary" : "secondary",
                size: "sm",
                className: "h-[26px] px-2.5 text-meta",
              })}
            >
              {step.action}
            </Link>
          </li>
        ))}
      </ul>
      {document.chats.length > 0 ? (
        <div className="flex flex-col gap-1.5">
          <span className="text-label text-faint">Used in chats</span>
          {document.chats.map((chat) => (
            <Link
              key={chat.id}
              href={`/study-partner?session=${encodeURIComponent(chat.id)}`}
              className="flex min-w-0 items-center gap-2 rounded-row text-body hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <ChatBubbleIcon className="size-[13px] shrink-0 text-faint" />
              <span className="truncate">{chat.title}</span>
            </Link>
          ))}
        </div>
      ) : null}

      {mode === "move" ? (
        <div className="flex flex-wrap items-center gap-2">
          <select
            value={moveTarget}
            onChange={(event) => setMoveTarget(event.target.value)}
            aria-label={`Collection for ${document.title}`}
            className="h-8 min-w-0 flex-1 rounded-control border border-border-strong bg-surface px-2 text-ui text-foreground focus:outline-none focus:ring-2 focus:ring-ring"
          >
            <option value={UNCATEGORIZED_TARGET}>Uncategorized</option>
            {collections.map((collection) => (
              <option key={collection.id} value={collection.id}>
                {collection.name}
              </option>
            ))}
          </select>
          <button type="button" onClick={saveMove} disabled={pending} className={buttonVariants({ size: "sm" })}>
            {pending ? "Moving…" : "Move"}
          </button>
          <button type="button" onClick={() => setMode("idle")} className={buttonVariants({ variant: "ghost", size: "sm" })}>
            Cancel
          </button>
        </div>
      ) : mode === "rename" ? (
        <form
          className="flex flex-wrap items-center gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            saveRename();
          }}
        >
          <input
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            maxLength={120}
            aria-label="Document name"
            className="h-8 min-w-0 flex-1 rounded-control border border-border-strong bg-surface px-2 text-ui text-foreground focus:outline-none focus:ring-2 focus:ring-ring"
          />
          <button type="submit" disabled={pending} className={buttonVariants({ size: "sm" })}>
            {pending ? "Saving…" : "Save"}
          </button>
          <button type="button" onClick={() => setMode("idle")} className={buttonVariants({ variant: "ghost", size: "sm" })}>
            Cancel
          </button>
        </form>
      ) : (
        <div className="flex gap-3.5 text-meta">
          <button type="button" onClick={() => setMode("move")} className="rounded-row text-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            Move
          </button>
          <button type="button" onClick={() => setMode("rename")} className="rounded-row text-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            Rename
          </button>
          <button type="button" onClick={onDelete} className="ml-auto rounded-row text-muted hover:text-warning focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            Delete
          </button>
        </div>
      )}
      {message ? (
        <p role="status" className="text-meta text-muted">
          {message}
        </p>
      ) : null}
    </div>
  );
}

export function DocumentsLibrary({
  documents,
  collections,
  userId = null,
  initialCollection = "all",
  header,
  strip,
  footer,
}: {
  documents: DocumentLibraryEntry[];
  collections: CollectionSummary[];
  userId?: string | null;
  initialCollection?: CollectionTab;
  /** The title row, rendered by the server page. */
  header?: ReactNode;
  /** The summary strip, rendered by the server page. */
  strip?: ReactNode;
  /** Pagination, kept inside the list column. */
  footer?: ReactNode;
}) {
  const { requireAuth } = useSignInPrompt();
  const [query, setQuery] = useState("");
  const [chip, setChip] = useState<LibraryChip | null>(null);
  const [sort, setSort] = useState<LibrarySort>("recent");
  const [rawCollection, setCollection] = useState<CollectionTab>(initialCollection);
  const [view, setView] = useLibraryView(userId);
  const [showCreateCollection, setShowCreateCollection] = useState(false);
  const [isRenamingCollection, setIsRenamingCollection] = useState(false);
  const [selectMode, setSelectMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [isDeleting, startDeleteTransition] = useTransition();
  const [moveTarget, setMoveTarget] = useState("");
  const [isMoving, startMoveTransition] = useTransition();
  // Moving into a collection you are not looking at changes nothing on
  // screen, so the result has to be said rather than shown.
  const [moveNotice, setMoveNotice] = useState<string | null>(null);
  const [pickedId, setPickedId] = useState<string | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [deleteId, setDeleteId] = useState<string | null>(null);
  const isDesktop = useSyncExternalStore(subscribeToDesktop, readDesktop, () => true);

  const [createState, createFormAction, createPending] = useActionState<CollectionFormState, FormData>(
    createCollectionAction,
    {},
  );
  const [renameState, renameFormAction, renamePending] = useActionState<CollectionFormState, FormData>(
    renameCollectionAction,
    {},
  );

  // A tab whose collection was deleted reads as "All" for this render rather
  // than an empty list under a tab that no longer exists.
  const collection =
    rawCollection === "all" ||
    rawCollection === "uncategorized" ||
    collections.some((entry) => entry.id === rawCollection)
      ? rawCollection
      : "all";
  const activeCollection =
    collection !== "all" && collection !== "uncategorized"
      ? (collections.find((entry) => entry.id === collection) ?? null)
      : null;

  const inCollection = useMemo(
    () => filterLibrary(documents, { collection, query: "", chip: null, sort: "recent" }),
    [documents, collection],
  );
  const chipCounts = useMemo(() => countChips(inCollection), [inCollection]);
  const visible = useMemo(
    () => filterLibrary(documents, { collection, query, chip, sort }),
    [documents, collection, query, chip, sort],
  );

  const picked = visible.find((document) => document.id === pickedId) ?? visible[0] ?? null;
  const uncategorizedCount = documents.filter((document) => !document.collectionId).length;
  const deleting = documents.find((document) => document.id === deleteId) ?? null;

  const tabs: Array<{ id: CollectionTab; label: string; count: number }> = [
    { id: "all", label: "All documents", count: documents.length },
    ...(collections.length > 0 && uncategorizedCount > 0
      ? [{ id: "uncategorized", label: "Uncategorized", count: uncategorizedCount }]
      : []),
    ...collections.map((entry) => ({ id: entry.id, label: entry.name, count: entry._count.documents })),
  ];

  function pick(documentId: string) {
    if (selectMode) {
      toggleSelected(documentId);
      return;
    }

    setPickedId(documentId);
    setSheetOpen(true);
  }

  function toggleSelectMode() {
    setSelectMode((value) => !value);
    setSelectedIds(new Set());
    setMoveNotice(null);
    setMoveTarget("");
  }

  function toggleSelected(documentId: string) {
    setMoveNotice(null);
    setSelectedIds((current) => {
      const next = new Set(current);

      if (next.has(documentId)) {
        next.delete(documentId);
      } else {
        next.add(documentId);
      }

      return next;
    });
  }

  function handleBulkMove() {
    const ids = [...selectedIds];

    if (ids.length === 0 || !moveTarget || isMoving) {
      return;
    }

    const target = moveTarget === UNCATEGORIZED_TARGET ? null : moveTarget;
    const targetName = collections.find((entry) => entry.id === target)?.name ?? "";

    startMoveTransition(async () => {
      const result = await moveDocumentsToCollectionAction(ids, target);

      if (result.error) {
        setMoveNotice(result.error);
        return;
      }

      const noun = `${result.movedCount} document${result.movedCount === 1 ? "" : "s"}`;

      // Selection clears but select mode stays on: sorting a backlog means
      // several batches in a row, not one.
      setSelectedIds(new Set());
      setMoveTarget("");
      setMoveNotice(target ? `Moved ${noun} to ${targetName}.` : `Removed ${noun} from their collection.`);
    });
  }

  function handleBulkDelete() {
    const ids = [...selectedIds];

    if (ids.length === 0 || isDeleting) {
      return;
    }

    startDeleteTransition(async () => {
      await deleteDocumentsAction(ids);
      setSelectedIds(new Set());
      setSelectMode(false);
    });
  }

  const tabClass = (active: boolean) =>
    [
      "inline-flex shrink-0 items-center gap-1.5 border-b-2 pb-2.5 text-ui font-medium whitespace-nowrap transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none",
      active ? "border-foreground text-foreground" : "border-transparent text-faint hover:text-foreground",
    ].join(" ");

  const panel = picked ? (
    <DetailPanel
      key={picked.id}
      document={picked}
      collections={collections}
      onDelete={() => setDeleteId(picked.id)}
    />
  ) : null;

  return (
    <div className="lg:-my-8 lg:-mr-8 lg:flex">
      <div className="@container flex min-w-0 flex-1 flex-col gap-4 lg:py-8 lg:pr-6">
        {header}
        {strip}

        {/* The rule under the tabs is an inset shadow rather than a border, so
            the active tab's underline can sit on it without overflowing a
            container that has to scroll sideways on a phone. */}
        <div
          className="thin-scrollbar flex items-center gap-5 overflow-x-auto overflow-y-hidden shadow-[inset_0_-1px_0_0_var(--border)]"
          role="group"
          aria-label="Collections"
        >
          {tabs.map((tab) => (
            <button
              key={tab.id}
              type="button"
              aria-pressed={collection === tab.id}
              onClick={() => {
                setCollection(tab.id);
                setIsRenamingCollection(false);
              }}
              className={tabClass(collection === tab.id)}
            >
              {tab.label}
              <span className="font-mono text-label text-faint">{tab.count}</span>
            </button>
          ))}
          <button
            type="button"
            onClick={() => requireAuth(() => setShowCreateCollection((value) => !value))}
            aria-expanded={showCreateCollection}
            className={tabClass(false)}
          >
            <PlusSmallIcon className="size-3" />
            New collection
          </button>
        </div>

        {showCreateCollection ? (
          <form key={collections.length} action={createFormAction} className="flex flex-wrap items-start gap-2">
            <div>
              <input
                name="name"
                placeholder="Collection name"
                aria-label="Collection name"
                maxLength={60}
                className="h-8 rounded-control border border-border-strong bg-surface px-2.5 text-ui text-foreground placeholder:text-faint focus:outline-none focus:ring-2 focus:ring-ring"
              />
              {createState.fieldErrors?.name ? (
                <p className="mt-1.5 text-meta text-warning">{createState.fieldErrors.name}</p>
              ) : null}
            </div>
            <button type="submit" disabled={createPending} className={buttonVariants({ size: "sm" })}>
              {createPending ? "Creating…" : "Create"}
            </button>
          </form>
        ) : null}

        {activeCollection ? (
          <div className="flex flex-col gap-3">
            {/* Above the rename form on purpose: renaming a collection should
                not make the way to study it disappear. */}
            <GenerateCollectionQuizForm
              key={activeCollection.id}
              collectionId={activeCollection.id}
              collectionName={activeCollection.name}
              documentCount={inCollection.length}
              minimumDocuments={MIN_COLLECTION_DOCUMENTS}
              maximumDocuments={MAX_COLLECTION_DOCUMENTS}
              quiz={activeCollection.quizSet?._count ?? null}
            />
            {isRenamingCollection ? (
              <form key={activeCollection.name} action={renameFormAction} className="flex flex-wrap items-start gap-2">
                <input type="hidden" name="collectionId" value={activeCollection.id} />
                <div>
                  <input
                    name="name"
                    defaultValue={activeCollection.name}
                    aria-label="Collection name"
                    maxLength={60}
                    className="h-8 rounded-control border border-border-strong bg-surface px-2.5 text-ui text-foreground focus:outline-none focus:ring-2 focus:ring-ring"
                  />
                  {renameState.fieldErrors?.name ? (
                    <p className="mt-1.5 text-meta text-warning">{renameState.fieldErrors.name}</p>
                  ) : null}
                </div>
                <button type="submit" disabled={renamePending} className={buttonVariants({ size: "sm" })}>
                  {renamePending ? "Saving…" : "Save"}
                </button>
                <button type="button" onClick={() => setIsRenamingCollection(false)} className={buttonVariants({ variant: "secondary", size: "sm" })}>
                  Cancel
                </button>
              </form>
            ) : (
              <div className="flex gap-3.5 text-meta">
                <button type="button" onClick={() => setIsRenamingCollection(true)} className="rounded-row text-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                  Rename collection
                </button>
                <form
                  action={deleteCollectionAction}
                  onSubmit={(event) => {
                    // Deleting a collection only un-groups its documents, so
                    // it needs no confirmation, unless it owns a collection
                    // quiz, which cascades away with every attempt.
                    const quizSet = activeCollection.quizSet;

                    if (!quizSet) {
                      return;
                    }

                    const attempts = quizSet._count.attempts;
                    const confirmed = window.confirm(
                      `Deleting "${activeCollection.name}" also deletes its collection quiz and ${attempts} saved ${
                        attempts === 1 ? "attempt" : "attempts"
                      }.\n\nIts documents and their own quizzes are not affected.`,
                    );

                    if (!confirmed) {
                      event.preventDefault();
                    }
                  }}
                >
                  <input type="hidden" name="collectionId" value={activeCollection.id} />
                  <button type="submit" className="rounded-row text-muted hover:text-warning focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                    Delete collection
                  </button>
                </form>
              </div>
            )}
          </div>
        ) : null}

        <div className="flex flex-wrap items-center gap-2">
          <label className="w-full sm:w-[200px]">
            <span className="sr-only">Search your library</span>
            <input
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search documents"
              className="h-8 w-full rounded-control border border-border-strong bg-surface px-2.5 text-ui text-foreground placeholder:text-faint focus:border-border-stronger focus:outline-none focus:ring-2 focus:ring-ring"
            />
          </label>
          {LIBRARY_CHIPS.map((entry) => {
            const active = chip === entry.id;

            return (
              <button
                key={entry.id}
                type="button"
                aria-pressed={active}
                onClick={() => setChip(active ? null : entry.id)}
                className={[
                  "h-7 rounded-full border px-2.5 text-meta transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none",
                  active ? "border-disabled bg-active text-foreground" : "border-border-strong text-muted hover:text-foreground",
                ].join(" ")}
              >
                <span className="font-mono">{chipCounts[entry.id]}</span> {entry.label}
              </button>
            );
          })}
          <div className="ml-auto flex items-center gap-2">
            <label className="flex items-center gap-1.5 text-meta text-faint">
              <span className="sr-only sm:not-sr-only">Sort</span>
              <select
                value={sort}
                onChange={(event) => setSort(event.target.value as LibrarySort)}
                className="h-8 rounded-control border border-border-strong bg-surface px-2 text-ui text-foreground focus:outline-none focus:ring-2 focus:ring-ring"
              >
                {LIBRARY_SORTS.map((entry) => (
                  <option key={entry.id} value={entry.id}>
                    {entry.label}
                  </option>
                ))}
              </select>
            </label>
            <button
              type="button"
              onClick={toggleSelectMode}
              aria-pressed={selectMode}
              className={buttonVariants({ variant: selectMode ? "secondary" : "ghost", size: "sm" })}
            >
              {selectMode ? "Cancel" : "Select"}
            </button>
            <div role="group" aria-label="View" className="flex rounded-control border border-border-strong p-0.5">
              {(["grid", "list"] as const).map((option) => (
                <button
                  key={option}
                  type="button"
                  onClick={() => setView(option)}
                  aria-pressed={view === option}
                  aria-label={option === "grid" ? "Grid view" : "List view"}
                  className={[
                    "flex h-[26px] w-7 items-center justify-center rounded-row focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    view === option ? "bg-active text-foreground" : "text-faint hover:text-foreground",
                  ].join(" ")}
                >
                  {option === "grid" ? <GridIcon className="size-3.5" /> : <ListViewIcon className="size-3.5" />}
                </button>
              ))}
            </div>
          </div>
        </div>

        {selectMode ? (
          <div className="flex flex-wrap items-center gap-3 rounded-panel border border-border px-3.5 py-2.5">
            <span className="font-medium text-foreground">{selectedIds.size} selected</span>
            <button type="button" onClick={() => setSelectedIds(new Set(visible.map((document) => document.id)))} className="text-muted hover:text-foreground">
              Select all {visible.length} visible
            </button>
            {selectedIds.size > 0 ? (
              <button type="button" onClick={() => setSelectedIds(new Set())} className="text-muted hover:text-foreground">
                Clear
              </button>
            ) : null}
            {collections.length > 0 ? (
              <div className="flex items-center gap-2">
                {/* A bare <select> that acted on change would fire once per
                    option as a keyboard user arrows through it. Hence the
                    explicit button. */}
                <select
                  value={moveTarget}
                  onChange={(event) => {
                    setMoveTarget(event.target.value);
                    setMoveNotice(null);
                  }}
                  disabled={selectedIds.size === 0 || isMoving}
                  aria-label="Collection to move the selected documents into"
                  className="h-8 rounded-control border border-border-strong bg-surface px-2 text-ui text-foreground focus:outline-none focus:ring-2 focus:ring-ring disabled:opacity-50"
                >
                  <option value="">Move to…</option>
                  {collections.map((entry) => (
                    <option key={entry.id} value={entry.id}>
                      {entry.name}
                    </option>
                  ))}
                  <option value={UNCATEGORIZED_TARGET}>Remove from collection</option>
                </select>
                <button
                  type="button"
                  onClick={handleBulkMove}
                  disabled={selectedIds.size === 0 || !moveTarget || isMoving}
                  className={buttonVariants({ variant: "secondary", size: "sm" })}
                >
                  {isMoving ? "Moving…" : "Move"}
                </button>
              </div>
            ) : null}
            <button
              type="button"
              onClick={handleBulkDelete}
              disabled={selectedIds.size === 0 || isDeleting}
              className={buttonVariants({ variant: "danger", size: "sm", className: "ml-auto" })}
            >
              {isDeleting ? "Deleting…" : `Delete ${selectedIds.size} document${selectedIds.size === 1 ? "" : "s"}`}
            </button>
            {moveNotice ? (
              <p className="w-full text-meta text-muted" role="status">
                {moveNotice}
              </p>
            ) : null}
          </div>
        ) : null}

        {visible.length === 0 ? (
          <p className="rounded-panel border border-border px-4 py-8 text-center text-muted">
            {documents.length === 0
              ? "Your library is empty. Upload a PDF or write notes to make a summary, flashcards and a quiz from them."
              : inCollection.length === 0
                ? "Nothing in this collection yet. Move a document here from its panel or with Select."
                : "Nothing matches. Try a different search or clear the filter."}
          </p>
        ) : view === "grid" ? (
          <ul aria-label="Documents" className="grid grid-cols-1 gap-3.5 @md:grid-cols-2 @2xl:grid-cols-3">
            {visible.map((document, index) => (
              <li key={document.id} className="relative min-w-0">
                <LibraryCard
                  document={document}
                  index={index}
                  selected={selectMode ? selectedIds.has(document.id) : isDesktop && picked?.id === document.id}
                  onPick={() => pick(document.id)}
                />
                {selectMode ? (
                  <span aria-hidden="true" className="pointer-events-none absolute right-4 bottom-4">
                    <SelectBox checked={selectedIds.has(document.id)} />
                  </span>
                ) : null}
              </li>
            ))}
          </ul>
        ) : (
          <div className="overflow-x-auto rounded-panel border border-border">
            <div className="min-w-[520px]">
              <div className={`grid ${LIST_COLUMNS} gap-3 bg-surface px-3.5 py-[9px] text-label text-faint`} aria-hidden="true">
                <span>Name</span>
                <span>Mastery</span>
                <span>Quiz</span>
                <span>Studied</span>
              </div>
              <ul aria-label="Documents">
                {visible.map((document) => (
                  <li key={document.id} className="relative">
                    <LibraryRow
                      document={document}
                      selected={selectMode ? selectedIds.has(document.id) : isDesktop && picked?.id === document.id}
                      onPick={() => pick(document.id)}
                    />
                  </li>
                ))}
              </ul>
            </div>
          </div>
        )}

        <p className="rounded-panel border border-dashed border-border-stronger px-4 py-3 text-center text-meta text-faint">
          Drop a PDF anywhere on this page to add it. Scanned PDFs with no text layer can only be read by Gemini.
        </p>
        {footer}
      </div>

      {isDesktop ? (
        <aside
          aria-label="Selected document"
          className="thin-scrollbar sticky top-0 hidden h-dvh w-[320px] shrink-0 self-start overflow-y-auto border-l border-border p-5 lg:block"
        >
          {panel ?? <p className="text-meta text-faint">Pick a document to see where it stands.</p>}
        </aside>
      ) : (
        <Dialog
          open={sheetOpen && picked !== null}
          onClose={() => setSheetOpen(false)}
          title={picked?.title ?? "Document"}
          variant="drawer"
          drawerPlacement="end"
        >
          <div className="flex flex-col gap-3 p-5">
            <button
              type="button"
              onClick={() => setSheetOpen(false)}
              className={buttonVariants({ variant: "ghost", size: "sm", className: "self-end" })}
            >
              Close
            </button>
            {panel}
          </div>
        </Dialog>
      )}

      {deleting ? (
        <DeleteDocumentDialog
          open
          onClose={() => setDeleteId(null)}
          documentId={deleting.id}
          title={deleting.title}
          summaryCount={deleting.hasSummary ? 1 : 0}
          flashcardCount={deleting.flashcardCount}
          quizQuestionCount={deleting.quizQuestionCount}
          researchUseCount={deleting.researchUseCount}
        />
      ) : null}
    </div>
  );
}

function SelectBox({ checked }: { checked: boolean }) {
  return (
    <span
      className={[
        "flex size-4 items-center justify-center rounded-[4px] border",
        checked ? "border-foreground bg-foreground text-background" : "border-border-stronger bg-background",
      ].join(" ")}
    >
      {checked ? (
        <svg viewBox="0 0 24 24" className="size-3" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
          <path d="m5 12.5 4.5 4.5L19 7" />
        </svg>
      ) : null}
    </span>
  );
}
