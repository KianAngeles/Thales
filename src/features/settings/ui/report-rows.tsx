"use client";

import { unstable_rethrow } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { deleteReportAction } from "@/src/features/support/actions/owner-reports";
import type { OwnerReport } from "@/src/features/support/server/reports";
import { Button } from "@/src/ui/button";
import { Dialog } from "@/src/ui/dialog";
import { useToast } from "@/src/ui/toast-context";

type ReportRow = Omit<OwnerReport, "createdAt"> & { time: string };

/** The look of a disabled button, for ones that keep the focus while they work. */
const busyLook = "aria-disabled:cursor-not-allowed aria-disabled:opacity-50";

export function ReportRows({ reports }: { reports: ReportRow[] }) {
  const [deleting, setDeleting] = useState<ReportRow | null>(null);
  const [pending, startTransition] = useTransition();
  const { show } = useToast();
  const countRef = useRef<HTMLParagraphElement>(null);
  const focusCount = useRef(false);

  // The row that had focus goes away. This runs after the dialog has handed
  // focus back to that row's button.
  useEffect(() => {
    if (deleting === null && focusCount.current) {
      focusCount.current = false;
      countRef.current?.focus();
    }
  }, [deleting]);

  function remove(id: string) {
    if (pending) return;

    startTransition(async () => {
      let result: { message?: string };

      try {
        result = await deleteReportAction(id);
      } catch (error) {
        unstable_rethrow(error);
        // It may have been deleted before the connection went.
        result = { message: "The connection was lost, so we can't tell if the report was deleted. Please try again." };
      }

      if (result.message) {
        show({ tone: "error", message: result.message });
        return;
      }

      focusCount.current = true;
      setDeleting(null);
      show({ tone: "success", message: "Report deleted." });
    });
  }

  function close() {
    if (!pending) setDeleting(null);
  }

  return (
    <>
      <p
        ref={countRef}
        tabIndex={-1}
        className="px-4 py-3 text-ui text-muted focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
      >
        {reports.length === 0 ? "No reports yet." : `${reports.length} ${reports.length === 1 ? "report" : "reports"}`}
      </p>

      {reports.length > 0 ? (
        <ul>
          {reports.map((report) => (
            <li
              key={report.id}
              className="row-density flex flex-col items-start gap-2.5 border-t border-border px-4 wrap-anywhere sm:flex-row sm:justify-between sm:gap-6"
            >
              {/* Everything a student sent is drawn as plain text. */}
              <div className="flex min-w-0 max-w-full flex-1 flex-col gap-0.5 text-meta leading-normal text-faint">
                <p className="mb-1 whitespace-pre-wrap text-ui text-foreground">{report.text}</p>
                <p>{report.email}</p>
                <p>{report.time}</p>
                <p>Page: {report.path}</p>
                {report.reference ? <p>Reference: {report.reference}</p> : null}
                {report.messageId ? <p>Reply: {report.messageId}</p> : null}
              </div>
              <Button
                variant="danger"
                size="sm"
                className="shrink-0"
                aria-label={`Delete the report from ${report.email}, ${report.time}`}
                onClick={() => setDeleting(report)}
              >
                Delete
              </Button>
            </li>
          ))}
        </ul>
      ) : null}

      <Dialog
        open={deleting !== null}
        onClose={close}
        title="Delete this report?"
        description={`From ${deleting?.email}, ${deleting?.time}. This can't be undone.`}
      >
        <div className="flex flex-wrap gap-3">
          {/* Not `disabled` while it works: that would drop the focus. */}
          <Button variant="danger" className={busyLook} aria-disabled={pending} onClick={() => deleting && remove(deleting.id)}>
            {pending ? "Deleting…" : "Delete"}
          </Button>
          <Button variant="secondary" className={busyLook} aria-disabled={pending} onClick={close}>
            Cancel
          </Button>
        </div>
      </Dialog>
    </>
  );
}
