"use client";

import { useMemo, useState } from "react";
import {
  matrixToCsv,
  type MatrixRow,
} from "@/src/features/research/domain/matrix";
import { Badge } from "@/src/ui/badge";
import { Button } from "@/src/ui/button";

// The grid students are told to make and never do.
//
// **Zero AI calls**, and the badge says so. Every cell comes off a cached
// source card, so this renders instantly, re-renders free after every change,
// and can be checked against the papers on the student's desk — which is what
// makes it the honest half of a tab whose other half a model wrote.
//
// A client component only because sorting and the CSV download need to be. The
// rows arrive already built by a server component; nothing here fetches.

type SortKey = "position" | "year" | "authors" | "design";

const COLUMNS: Array<{ key: SortKey | null; label: string }> = [
  { key: "authors", label: "Source" },
  { key: "year", label: "Year" },
  { key: "design", label: "Design" },
  { key: null, label: "Sample" },
  { key: null, label: "Findings" },
  { key: null, label: "Limitations" },
  { key: null, label: "Relevance" },
];

export function LiteratureMatrix({
  rows,
  projectTitle,
}: {
  rows: MatrixRow[];
  /** Used to name the downloaded file. */
  projectTitle: string;
}) {
  const [sortKey, setSortKey] = useState<SortKey>("position");
  const [descending, setDescending] = useState(false);

  const sorted = useMemo(() => {
    if (sortKey === "position") {
      return rows;
    }

    const copy = [...rows];

    copy.sort((a, b) => {
      if (sortKey === "year") {
        // Sources with no year sort last either way: a missing year is not a
        // small year, and floating them to the top would bury the data.
        if (a.year === null) return 1;
        if (b.year === null) return -1;
        return a.year - b.year;
      }

      return a[sortKey].localeCompare(b[sortKey]);
    });

    return descending ? copy.reverse() : copy;
  }, [rows, sortKey, descending]);

  function toggleSort(key: SortKey) {
    if (key === sortKey) {
      setDescending(!descending);
      return;
    }

    setSortKey(key);
    setDescending(false);
  }

  function downloadCsv() {
    // A Blob rather than a server round trip: the grid is already here, and
    // asking a route to rebuild it would be a request to reproduce state the
    // browser is holding.
    const blob = new Blob([matrixToCsv(rows)], {
      type: "text/csv;charset=utf-8;",
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");

    link.href = url;
    link.download = `${projectTitle.replace(/[^\w\s-]/g, "").trim() || "literature"}-matrix.csv`;
    link.click();

    URL.revokeObjectURL(url);
  }

  if (rows.length === 0) {
    return (
      <p className="text-sm leading-7 text-muted">
        The matrix fills in as you add sources and generate their cards. It
        costs nothing to build and nothing to rebuild.
      </p>
    );
  }

  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="text-xs font-semibold uppercase tracking-[0.16em] text-muted">
            Literature matrix
          </h3>
          <Badge size="sm" tone="neutral">
            No AI — built from your source cards
          </Badge>
        </div>

        <Button type="button" variant="secondary" size="sm" onClick={downloadCsv}>
          Download CSV
        </Button>
      </div>

      {/* Its own scroll container: a seven-column grid of prose will not fit a
          phone, and the page body must never scroll sideways. */}
      <div className="overflow-x-auto rounded-2xl border border-border">
        <table className="w-full min-w-[52rem] border-collapse text-left">
          <thead>
            <tr className="border-b border-border bg-surface/70">
              {COLUMNS.map((column) => (
                <th
                  key={column.label}
                  scope="col"
                  aria-sort={
                    column.key && column.key === sortKey
                      ? descending
                        ? "descending"
                        : "ascending"
                      : undefined
                  }
                  className="px-3 py-2.5 text-xs font-semibold uppercase tracking-[0.14em] text-muted"
                >
                  {column.key ? (
                    <button
                      type="button"
                      onClick={() => toggleSort(column.key as SortKey)}
                      className="inline-flex items-center gap-1 transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      {column.label}
                      {column.key === sortKey ? (
                        <span aria-hidden>{descending ? "↓" : "↑"}</span>
                      ) : null}
                    </button>
                  ) : (
                    column.label
                  )}
                </th>
              ))}
            </tr>
          </thead>

          <tbody>
            {sorted.map((row) => (
              <tr
                key={row.sourceId}
                className={[
                  "border-b border-border/60 align-top last:border-0",
                  // A row not in the synthesis reads as set aside rather than
                  // as missing: it is still part of the reading.
                  row.qualifies ? "" : "opacity-70",
                ]
                  .filter(Boolean)
                  .join(" ")}
              >
                <td className="px-3 py-3">
                  <p className="text-sm font-semibold leading-6 text-foreground">
                    {row.title}
                  </p>
                  <p className="text-xs leading-5 text-muted">{row.authors}</p>
                  {!row.qualifies ? (
                    <p className="mt-1 text-xs leading-5 text-warning">
                      Not in the synthesis — {row.excludedReason}
                    </p>
                  ) : null}
                </td>
                <td className="px-3 py-3 text-sm text-muted">{row.year ?? "—"}</td>
                <td className="px-3 py-3 text-sm text-muted">{row.design || "—"}</td>
                <td className="px-3 py-3 text-sm text-muted">{row.sample || "—"}</td>
                <td className="px-3 py-3 text-sm leading-6 text-muted">
                  {row.findings.length > 0 ? (
                    <ul className="space-y-1">
                      {row.findings.map((finding) => (
                        <li key={finding}>{finding}</li>
                      ))}
                    </ul>
                  ) : (
                    "—"
                  )}
                </td>
                <td className="px-3 py-3 text-sm leading-6 text-muted">
                  {row.limitations.join("; ") || "—"}
                </td>
                <td className="px-3 py-3 text-sm leading-6 text-muted">
                  {row.relevance || "—"}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
