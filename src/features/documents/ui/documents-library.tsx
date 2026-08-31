"use client";

import Link from "next/link";
import {
  useActionState,
  useEffect,
  useMemo,
  useRef,
  useState,
  useTransition,
} from "react";
import type { SVGProps } from "react";
import {
  createCollectionAction,
  deleteCollectionAction,
  renameCollectionAction,
  type CollectionFormState,
} from "@/src/features/documents/actions/collections";
import {
  deleteDocumentsAction,
  moveDocumentsToCollectionAction,
} from "@/src/features/documents/actions/documents";
import { GenerateCollectionQuizForm } from "@/src/features/documents/ui/generate-collection-quiz-form";
import { useSignInPrompt } from "@/app/_components/auth/sign-in-prompt";
import {
  MAX_COLLECTION_DOCUMENTS,
  MIN_COLLECTION_DOCUMENTS,
} from "@/src/features/documents/domain/study-limits";
import type { CollectionSummary } from "@/src/features/documents/server/collections";
import { EmptyState } from "@/src/ui/empty-state";

// The card answers "how far along am I with this?" rather than "when was
// this file uploaded?" — the study state is the reason to open it.
export type DocumentLibraryEntry = {
  id: string;
  title: string;
  preview: string;
  sourceLabel: string;
  fileName: string | null;
  isPdf: boolean;
  updatedAt: string;
  hasSummary: boolean;
  flashcardCount: number;
  quizQuestionCount: number;
  lastScorePercent: number | null;
  needsGeminiToRead: boolean;
  completedSteps: number;
  totalSteps: number;
  nextAction: string;
  collectionId: string | null;
  collectionName: string | null;
};

type SortKey = "recent" | "title" | "progress";

type FilterKey = "all" | "unstarted" | "no-quiz" | "needs-review" | "unreadable";

const filters: Array<{ id: FilterKey; label: string }> = [
  { id: "all", label: "All" },
  { id: "unstarted", label: "Not started" },
  { id: "no-quiz", label: "No quiz yet" },
  { id: "needs-review", label: "Needs review" },
  { id: "unreadable", label: "Unreadable PDF" },
];

const sorts: Array<{ id: SortKey; label: string }> = [
  { id: "recent", label: "Recently updated" },
  { id: "progress", label: "Least progress" },
  { id: "title", label: "Title A–Z" },
];

function SearchIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" {...props}>
      <circle cx="11" cy="11" r="6.5" stroke="currentColor" strokeWidth="1.6" />
      <path d="m16 16 4 4" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
    </svg>
  );
}

function CheckIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" {...props}>
      <path
        d="m5 12.5 4.5 4.5L19 7"
        stroke="currentColor"
        strokeWidth="2.2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function WarningIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" {...props}>
      <path
        d="M12 9v4m0 3h.01M10.3 4.3 2.6 17.7A2 2 0 0 0 4.3 21h15.4a2 2 0 0 0 1.7-3.3L13.7 4.3a2 2 0 0 0-3.4 0Z"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function FileIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" {...props}>
      <path
        d="M7 3.5h6.5L18 8v11.5A1.5 1.5 0 0 1 16.5 21h-9A1.5 1.5 0 0 1 6 19.5v-14A1.5 1.5 0 0 1 7 3.5Z"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
      <path
        d="M13.5 3.5V7a1 1 0 0 0 1 1H18"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
      <path d="M9 13h6M9 16.5h4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  );
}

function ArrowRightIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" {...props}>
      <path
        d="M5 12h14M13 6l6 6-6 6"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function FilterIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" {...props}>
      <path
        d="M4 5h16l-6.3 7.4V18l-3.4 1.8v-7.4L4 5Z"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function SmallCloseIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" {...props}>
      <path d="m6 6 12 12M18 6 6 18" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}

function StudyStep({ done, label }: { done: boolean; label: string }) {
  return (
    <span
      className={[
        "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium",
        done
          ? "border-success/30 bg-success/10 text-success"
          : "border-border bg-background/60 text-muted",
      ].join(" ")}
    >
      {done ? (
        <CheckIcon className="size-3" />
      ) : (
        <span className="size-1.5 rounded-full border border-current" />
      )}
      {label}
    </span>
  );
}

function DocumentCardBody({ document }: { document: DocumentLibraryEntry }) {
  const subtitle =
    document.isPdf && document.fileName ? document.fileName : document.preview;

  // Rendered in two places: a centred side column on wide rows, and folded
  // into the badge row on mobile where that column would starve the title.
  const scorePill =
    document.lastScorePercent !== null ? (
      <span
        className={[
          "inline-flex items-center rounded-full border px-2.5 py-1 text-xs font-semibold",
          scoreTone(document.lastScorePercent),
        ].join(" ")}
      >
        Last score {document.lastScorePercent}%
      </span>
    ) : null;

  const updatedLabel = (
    <span className="whitespace-nowrap text-xs text-muted">
      Updated {document.updatedAt}
    </span>
  );

  return (
    <div className="flex items-center gap-4">
      <span className="flex size-11 shrink-0 items-center justify-center rounded-2xl border border-primary/15 bg-primary/10 text-primary">
        <FileIcon className="size-5" />
      </span>

      <div className="min-w-0 flex-1">
        <p className="truncate text-base font-semibold text-foreground">
          {document.title}
        </p>
        <p className="mt-1 truncate text-sm text-muted">
          {document.sourceLabel} · {subtitle}
        </p>

        <div className="mt-3.5 flex flex-wrap items-center gap-2">
          <StudyStep done={document.hasSummary} label="Summary" />
          <StudyStep
            done={document.flashcardCount > 0}
            label={
              document.flashcardCount > 0
                ? `${document.flashcardCount} cards`
                : "Flashcards"
            }
          />
          <StudyStep
            done={document.quizQuestionCount > 0}
            label={
              document.quizQuestionCount > 0
                ? `${document.quizQuestionCount} questions`
                : "Quiz"
            }
          />

          {document.needsGeminiToRead ? (
            <span
              title="No text could be extracted from this PDF, so backup models can't read it."
              className="inline-flex items-center gap-1.5 rounded-full border border-warning/40 bg-warning/10 px-2.5 py-1 text-xs font-medium text-warning"
            >
              <WarningIcon className="size-3" />
              Text not readable
            </span>
          ) : null}

          <div className="flex w-full flex-wrap items-center gap-2 sm:hidden">
            {scorePill}
            {updatedLabel}
          </div>
        </div>
      </div>

      {/* Sits in the outer centered row rather than beside the title, so the
          score and date stay vertically centred against the icon and the
          action button no matter how tall the text block gets. */}
      <div className="hidden shrink-0 flex-col items-center gap-1.5 sm:flex">
        {scorePill}
        {updatedLabel}
      </div>

      <span className="hidden shrink-0 items-center gap-1.5 rounded-xl border border-primary/30 bg-surface px-4 py-2.5 text-sm font-semibold text-primary transition-colors hover:border-primary hover:bg-primary hover:text-white sm:inline-flex">
        {document.nextAction}
        <ArrowRightIcon className="size-3.5" />
      </span>
    </div>
  );
}

function scoreTone(score: number) {
  if (score >= 80) {
    return "border-success/30 bg-success/10 text-success";
  }

  if (score >= 50) {
    return "border-warning/30 bg-warning/10 text-warning";
  }

  return "border-error/30 bg-error/10 text-error";
}

type CollectionFilter = "all" | "uncategorized" | string;

// A collection id can never be this, so it is safe as the "no collection"
// option in a <select> whose other values are real ids.
const UNCATEGORIZED_TARGET = "__uncategorized__";

export function DocumentsLibrary({
  documents,
  collections,
}: {
  documents: DocumentLibraryEntry[];
  collections: CollectionSummary[];
}) {
  const { requireAuth } = useSignInPrompt();
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<FilterKey>("all");
  const [sort, setSort] = useState<SortKey>("recent");
  const [rawActiveCollection, setActiveCollection] = useState<CollectionFilter>("all");
  const [showCreateCollection, setShowCreateCollection] = useState(false);
  const [isRenaming, setIsRenaming] = useState(false);
  const [selectMode, setSelectMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [isDeleting, startDeleteTransition] = useTransition();
  const [moveTarget, setMoveTarget] = useState("");
  const [isMoving, startMoveTransition] = useTransition();
  // Moving into a collection you are not currently filtered to changes
  // nothing on screen, so the result has to be stated rather than shown.
  const [moveNotice, setMoveNotice] = useState<string | null>(null);
  const [filterMenuOpen, setFilterMenuOpen] = useState(false);
  const filterMenuRef = useRef<HTMLDivElement>(null);

  const [createState, createFormAction, createPending] = useActionState<
    CollectionFormState,
    FormData
  >(createCollectionAction, {});

  const [renameState, renameFormAction, renamePending] = useActionState<
    CollectionFormState,
    FormData
  >(renameCollectionAction, {});

  // If the active chip's collection was deleted, treat it as "All" for this
  // render rather than showing an empty filter for a chip that no longer
  // exists — derived here instead of synced back with an effect.
  const activeCollection =
    rawActiveCollection === "all" ||
    rawActiveCollection === "uncategorized" ||
    collections.some((collection) => collection.id === rawActiveCollection)
      ? rawActiveCollection
      : "all";

  const activeCollectionData =
    activeCollection !== "all" && activeCollection !== "uncategorized"
      ? (collections.find((collection) => collection.id === activeCollection) ?? null)
      : null;

  const inCollection = useMemo(() => {
    if (activeCollection === "all") {
      return documents;
    }

    if (activeCollection === "uncategorized") {
      return documents.filter((document) => !document.collectionId);
    }

    return documents.filter((document) => document.collectionId === activeCollection);
  }, [documents, activeCollection]);

  const visible = useMemo(() => {
    const normalizedQuery = query.trim().toLowerCase();

    const matched = inCollection.filter((document) => {
      if (
        normalizedQuery &&
        !document.title.toLowerCase().includes(normalizedQuery) &&
        !document.preview.toLowerCase().includes(normalizedQuery)
      ) {
        return false;
      }

      switch (filter) {
        case "unstarted":
          return document.completedSteps === 0;
        case "no-quiz":
          return document.quizQuestionCount === 0;
        case "needs-review":
          return document.lastScorePercent !== null && document.lastScorePercent < 80;
        case "unreadable":
          return document.needsGeminiToRead;
        default:
          return true;
      }
    });

    return [...matched].sort((a, b) => {
      if (sort === "title") {
        return a.title.localeCompare(b.title);
      }

      if (sort === "progress") {
        return a.completedSteps - b.completedSteps || a.title.localeCompare(b.title);
      }

      return 0; // Already ordered by most recently updated from the server.
    });
  }, [inCollection, query, filter, sort]);

  // Counts scoped to the active collection, shared by the filter menu's
  // per-option counts and the single active-filter chip shown inline.
  const filterCounts = useMemo(() => {
    const counts: Record<FilterKey, number> = {
      all: inCollection.length,
      unstarted: 0,
      "no-quiz": 0,
      "needs-review": 0,
      unreadable: 0,
    };

    for (const document of inCollection) {
      if (document.completedSteps === 0) {
        counts.unstarted += 1;
      }
      if (document.quizQuestionCount === 0) {
        counts["no-quiz"] += 1;
      }
      if (document.lastScorePercent !== null && document.lastScorePercent < 80) {
        counts["needs-review"] += 1;
      }
      if (document.needsGeminiToRead) {
        counts.unreadable += 1;
      }
    }

    return counts;
  }, [inCollection]);

  const activeFilterEntry =
    filter !== "all" ? (filters.find((entry) => entry.id === filter) ?? null) : null;

  useEffect(() => {
    if (!filterMenuOpen) {
      return;
    }

    function handlePointerDown(event: MouseEvent) {
      if (!filterMenuRef.current?.contains(event.target as Node)) {
        setFilterMenuOpen(false);
      }
    }

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setFilterMenuOpen(false);
      }
    }

    document.addEventListener("mousedown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);

    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [filterMenuOpen]);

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

  function selectAllVisible() {
    setMoveNotice(null);
    setSelectedIds(new Set(visible.map((document) => document.id)));
  }

  function handleBulkMove() {
    const ids = [...selectedIds];

    if (ids.length === 0 || !moveTarget || isMoving) {
      return;
    }

    const target = moveTarget === UNCATEGORIZED_TARGET ? null : moveTarget;
    const targetName =
      collections.find((collection) => collection.id === target)?.name ?? "";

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
      setMoveNotice(
        target
          ? `Moved ${noun} to ${targetName}.`
          : `Removed ${noun} from their collection.`,
      );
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

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <label className="relative flex-1 lg:max-w-sm">
          <span className="sr-only">Search documents</span>
          <SearchIcon className="pointer-events-none absolute left-4 top-1/2 size-4 -translate-y-1/2 text-muted" />
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search your documents"
            className="h-11 w-full rounded-full border border-border bg-surface pl-11 pr-4 text-sm text-foreground outline-none placeholder:text-muted focus:border-primary focus:ring-4 focus:ring-ring"
          />
        </label>

        <label className="flex items-center gap-2 text-sm text-muted">
          <span className="shrink-0">Sort by</span>
          <select
            value={sort}
            onChange={(event) => setSort(event.target.value as SortKey)}
            className="h-11 rounded-full border border-border bg-surface px-4 text-sm text-foreground outline-none focus:border-primary focus:ring-4 focus:ring-ring"
          >
            {sorts.map((entry) => (
              <option key={entry.id} value={entry.id}>
                {entry.label}
              </option>
            ))}
          </select>
        </label>

        <div ref={filterMenuRef} className="relative shrink-0">
          <button
            type="button"
            onClick={() => setFilterMenuOpen((value) => !value)}
            aria-haspopup="menu"
            aria-expanded={filterMenuOpen}
            className={[
              "inline-flex h-11 items-center gap-2 rounded-full border px-4 text-sm font-medium",
              filter !== "all"
                ? "border-primary/40 bg-primary/10 text-primary"
                : "border-border bg-surface text-muted hover:text-foreground",
            ].join(" ")}
          >
            <FilterIcon className="size-4" />
            Filter
          </button>

          <div
            role="menu"
            className={[
              "absolute right-0 top-full z-20 mt-2 w-64 origin-top-right rounded-2xl border border-border/70 bg-surface p-1.5 shadow-[var(--shadow)] transition-all duration-150 ease-out",
              filterMenuOpen
                ? "translate-y-0 scale-100 opacity-100"
                : "pointer-events-none -translate-y-1 scale-95 opacity-0",
            ].join(" ")}
          >
            {filters.map((entry) => (
              <button
                key={entry.id}
                type="button"
                role="menuitem"
                onClick={() => {
                  setFilter(entry.id);
                  setFilterMenuOpen(false);
                }}
                disabled={entry.id !== "all" && filterCounts[entry.id] === 0}
                className={[
                  "flex w-full items-center justify-between rounded-xl px-3 py-2.5 text-left text-sm font-medium disabled:cursor-not-allowed disabled:opacity-40",
                  filter === entry.id
                    ? "bg-primary/10 text-primary"
                    : "text-foreground hover:bg-surface-strong",
                ].join(" ")}
              >
                <span>{entry.id === "all" ? "All documents" : entry.label}</span>
                <span className="text-xs opacity-70">{filterCounts[entry.id]}</span>
              </button>
            ))}
          </div>
        </div>

        <button
          type="button"
          onClick={toggleSelectMode}
          className={[
            "h-11 shrink-0 rounded-full border px-4 text-sm font-medium",
            selectMode
              ? "border-primary/40 bg-primary/10 text-primary"
              : "border-border bg-surface text-muted hover:text-foreground",
          ].join(" ")}
        >
          {selectMode ? "Cancel" : "Select"}
        </button>
      </div>

      {selectMode ? (
        <div className="flex flex-wrap items-center gap-3 rounded-[24px] border border-border bg-surface px-5 py-3">
          <span className="text-sm font-medium text-foreground">
            {selectedIds.size} selected
          </span>
          <button
            type="button"
            onClick={selectAllVisible}
            className="text-sm font-semibold text-primary"
          >
            Select all {visible.length} visible
          </button>
          {selectedIds.size > 0 ? (
            <button
              type="button"
              onClick={() => setSelectedIds(new Set())}
              className="text-sm font-semibold text-muted hover:text-foreground"
            >
              Clear
            </button>
          ) : null}
          {collections.length > 0 ? (
            <div className="flex items-center gap-2">
              {/*
                A bare <select> that acted on change would fire once per
                option as a keyboard user arrows through it, moving the
                selection again each time. Hence the explicit button.
              */}
              <select
                value={moveTarget}
                onChange={(event) => {
                  setMoveTarget(event.target.value);
                  setMoveNotice(null);
                }}
                disabled={selectedIds.size === 0 || isMoving}
                aria-label="Collection to move the selected documents into"
                className="h-10 rounded-full border border-border bg-surface px-4 text-sm text-foreground outline-none focus:border-primary focus:ring-4 focus:ring-ring disabled:cursor-not-allowed disabled:opacity-55"
              >
                <option value="">Move to...</option>
                {collections.map((collection) => (
                  <option key={collection.id} value={collection.id}>
                    {collection.name}
                  </option>
                ))}
                <option value={UNCATEGORIZED_TARGET}>
                  Remove from collection
                </option>
              </select>
              <button
                type="button"
                onClick={handleBulkMove}
                disabled={selectedIds.size === 0 || !moveTarget || isMoving}
                className="inline-flex h-10 items-center justify-center rounded-full border border-primary bg-primary px-4 text-sm font-semibold text-white hover:bg-primary-strong disabled:cursor-not-allowed disabled:opacity-55"
              >
                {isMoving ? "Moving..." : "Move"}
              </button>
            </div>
          ) : null}
          <button
            type="button"
            onClick={handleBulkDelete}
            disabled={selectedIds.size === 0 || isDeleting}
            className="ml-auto inline-flex h-10 items-center justify-center rounded-full border border-error/30 bg-error/10 px-4 text-sm font-semibold text-error hover:bg-error/20 disabled:cursor-not-allowed disabled:opacity-55"
          >
            {isDeleting
              ? "Deleting..."
              : `Delete ${selectedIds.size} document${selectedIds.size === 1 ? "" : "s"}`}
          </button>

          {moveNotice ? (
            <p className="w-full text-sm text-muted" role="status">
              {moveNotice}
            </p>
          ) : null}
        </div>
      ) : null}

      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs font-semibold uppercase tracking-[0.16em] text-muted">
          Collections
        </span>
        <button
          type="button"
          onClick={() => setActiveCollection("all")}
          aria-pressed={activeCollection === "all"}
          className={[
            "rounded-full border px-3.5 py-1.5 text-sm font-medium",
            activeCollection === "all"
              ? "border-primary/40 bg-primary/10 text-primary"
              : "border-border bg-surface text-muted hover:text-foreground",
          ].join(" ")}
        >
          All
          <span className="ml-1.5 text-xs opacity-70">{documents.length}</span>
        </button>

        {activeFilterEntry ? (
          <button
            type="button"
            onClick={() => setFilter("all")}
            className="inline-flex items-center gap-1.5 rounded-full border border-primary/40 bg-primary/10 px-3.5 py-1.5 text-sm font-medium text-primary"
          >
            {activeFilterEntry.label}
            <span className="text-xs opacity-70">{filterCounts[activeFilterEntry.id]}</span>
            <SmallCloseIcon className="size-3" />
          </button>
        ) : null}

        {collections.length > 0
          ? (() => {
              const uncategorizedCount = documents.filter(
                (document) => !document.collectionId,
              ).length;

              if (uncategorizedCount === 0) {
                return null;
              }

              return (
                <button
                  type="button"
                  onClick={() => setActiveCollection("uncategorized")}
                  aria-pressed={activeCollection === "uncategorized"}
                  className={[
                    "rounded-full border px-3.5 py-1.5 text-sm font-medium",
                    activeCollection === "uncategorized"
                      ? "border-primary/40 bg-primary/10 text-primary"
                      : "border-border bg-surface text-muted hover:text-foreground",
                  ].join(" ")}
                >
                  Uncategorized
                  <span className="ml-1.5 text-xs opacity-70">{uncategorizedCount}</span>
                </button>
              );
            })()
          : null}

        {collections.map((collection) => {
          const count = documents.filter(
            (document) => document.collectionId === collection.id,
          ).length;

          return (
            <button
              key={collection.id}
              type="button"
              onClick={() => {
                setActiveCollection(collection.id);
                setIsRenaming(false);
              }}
              aria-pressed={activeCollection === collection.id}
              className={[
                "rounded-full border px-3.5 py-1.5 text-sm font-medium",
                activeCollection === collection.id
                  ? "border-primary/40 bg-primary/10 text-primary"
                  : "border-border bg-surface text-muted hover:text-foreground",
              ].join(" ")}
            >
              {collection.name}
              <span className="ml-1.5 text-xs opacity-70">{count}</span>
            </button>
          );
        })}

        <button
          type="button"
          onClick={() =>
            requireAuth(() => setShowCreateCollection((value) => !value))
          }
          className="rounded-full border border-dashed border-border px-3.5 py-1.5 text-sm font-medium text-muted hover:text-foreground"
        >
          + New collection
        </button>
      </div>

      {showCreateCollection ? (
        <form
          key={collections.length}
          action={createFormAction}
          className="flex flex-wrap items-start gap-2"
        >
          <div>
            <input
              name="name"
              placeholder="Collection name"
              maxLength={60}
              className="h-10 rounded-full border border-border bg-surface px-4 text-sm text-foreground outline-none placeholder:text-muted focus:border-primary focus:ring-4 focus:ring-ring"
            />
            {createState.fieldErrors?.name ? (
              <p className="mt-1.5 text-sm text-error">{createState.fieldErrors.name}</p>
            ) : null}
          </div>
          <button
            type="submit"
            disabled={createPending}
            className="h-10 rounded-full border border-primary bg-primary px-4 text-sm font-semibold text-white hover:bg-primary-strong disabled:opacity-60"
          >
            {createPending ? "Creating..." : "Create"}
          </button>
        </form>
      ) : null}

      {activeCollectionData ? (
        <div className="flex flex-col gap-3">
          {/*
            Above the rename ternary on purpose: renaming a collection should
            not make the way to study it disappear.
          */}
          <GenerateCollectionQuizForm
            key={activeCollectionData.id}
            collectionId={activeCollectionData.id}
            collectionName={activeCollectionData.name}
            documentCount={inCollection.length}
            minimumDocuments={MIN_COLLECTION_DOCUMENTS}
            maximumDocuments={MAX_COLLECTION_DOCUMENTS}
            hasQuiz={Boolean(activeCollectionData.quizSet)}
          />

          <div className="flex flex-wrap items-start gap-3">
          {isRenaming ? (
            <form
              key={activeCollectionData.name}
              action={renameFormAction}
              className="flex flex-wrap items-start gap-2"
            >
              <input type="hidden" name="collectionId" value={activeCollectionData.id} />
              <div>
                <input
                  name="name"
                  defaultValue={activeCollectionData.name}
                  maxLength={60}
                  className="h-10 rounded-full border border-border bg-surface px-4 text-sm text-foreground outline-none placeholder:text-muted focus:border-primary focus:ring-4 focus:ring-ring"
                />
                {renameState.fieldErrors?.name ? (
                  <p className="mt-1.5 text-sm text-error">{renameState.fieldErrors.name}</p>
                ) : null}
              </div>
              <button
                type="submit"
                disabled={renamePending}
                className="h-10 rounded-full border border-primary bg-primary px-4 text-sm font-semibold text-white hover:bg-primary-strong disabled:opacity-60"
              >
                {renamePending ? "Saving..." : "Save"}
              </button>
              <button
                type="button"
                onClick={() => setIsRenaming(false)}
                className="h-10 rounded-full border border-border bg-surface px-4 text-sm font-semibold text-foreground hover:bg-surface-strong"
              >
                Cancel
              </button>
            </form>
          ) : (
            <>
              <button
                type="button"
                onClick={() => setIsRenaming(true)}
                className="text-sm font-semibold text-primary"
              >
                Rename collection
              </button>
              <form
                action={deleteCollectionAction}
                onSubmit={(event) => {
                  // Deleting a collection only un-groups its documents, so it
                  // needs no confirmation — unless it owns a collection quiz,
                  // which cascades away with it along with every attempt.
                  const quizSet = activeCollectionData.quizSet;

                  if (!quizSet) {
                    return;
                  }

                  const attempts = quizSet._count.attempts;
                  const confirmed = window.confirm(
                    `Deleting "${activeCollectionData.name}" also deletes its collection quiz and ${attempts} saved ${
                      attempts === 1 ? "attempt" : "attempts"
                    }.\n\nIts documents and their own quizzes are not affected.`,
                  );

                  if (!confirmed) {
                    event.preventDefault();
                  }
                }}
              >
                <input type="hidden" name="collectionId" value={activeCollectionData.id} />
                <button type="submit" className="text-sm font-semibold text-error">
                  Delete collection
                </button>
              </form>
            </>
          )}
          </div>
        </div>
      ) : null}

      {visible.length === 0 ? (
        documents.length === 0 ? (
          <EmptyState
            title="Your library is empty"
            description="Add a PDF or write your own notes to start building summaries, flashcards, and quizzes."
          />
        ) : inCollection.length === 0 ? (
          <EmptyState
            title="Nothing in this collection yet"
            description="Move a document here from its detail page, or add a new one straight into it."
          />
        ) : (
          <EmptyState
            title="Nothing matches"
            description="Try a different search or clear the filter."
          />
        )
      ) : (
        <div className="grid gap-3">
          {visible.map((document) => {
            if (selectMode) {
              const selected = selectedIds.has(document.id);

              return (
                <div
                  key={document.id}
                  role="button"
                  tabIndex={0}
                  onClick={() => toggleSelected(document.id)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" || event.key === " ") {
                      event.preventDefault();
                      toggleSelected(document.id);
                    }
                  }}
                  className={[
                    "group flex min-w-0 cursor-pointer items-start gap-4 rounded-[24px] border px-5 py-4",
                    selected
                      ? "border-primary/40 bg-primary/5"
                      : "border-border bg-surface hover:border-primary/30 hover:bg-surface-strong/70",
                  ].join(" ")}
                >
                  <input
                    type="checkbox"
                    checked={selected}
                    readOnly
                    className="mt-1 size-4 shrink-0 rounded border-border text-primary focus:ring-primary"
                  />
                  <div className="min-w-0 flex-1">
                    <DocumentCardBody document={document} />
                  </div>
                </div>
              );
            }

            return (
              <Link
                key={document.id}
                href={`/documents/${document.id}`}
                className="row-density group block min-w-0 rounded-[24px] border border-border bg-surface px-5 hover:border-primary/30 hover:bg-surface-strong/70"
              >
                <DocumentCardBody document={document} />
              </Link>
            );
          })}
        </div>
      )}
    </div>
  );
}
