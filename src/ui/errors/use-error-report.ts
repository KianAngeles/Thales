"use client";

import { useEffect, useState } from "react";

type BoundaryName = "app" | "workspace" | "global";

const reportIds = new WeakMap<Error, string>();
const sentReports = new Set<string>();

function reportIdFor(error: Error & { digest?: string }) {
  const existing = reportIds.get(error);

  if (existing) {
    return existing;
  }

  const reportId = error.digest || globalThis.crypto.randomUUID();
  reportIds.set(error, reportId);
  return reportId;
}

/** Report only identifiers and route context; exception text never leaves the browser. */
export function useErrorReport(
  error: Error & { digest?: string },
  boundary: BoundaryName,
) {
  const [reportId] = useState(() => reportIdFor(error));

  useEffect(() => {
    if (sentReports.has(reportId)) {
      return;
    }

    sentReports.add(reportId);

    void fetch("/api/errors/client", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        boundary,
        correlationId: reportId,
        digest: error.digest ?? null,
        path: window.location.pathname,
      }),
      cache: "no-store",
      keepalive: true,
    }).catch(() => {
      // Reporting must never replace the recovery UI with another failure.
    });
  }, [boundary, error, reportId]);

  return reportId;
}
