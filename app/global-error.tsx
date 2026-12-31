"use client";

import { ReportProblemLink } from "@/src/features/support/ui/report-problem-link";
import { useErrorReport } from "@/src/ui/errors/use-error-report";
import { BrandSymbol } from "@/src/ui/layout/brand-symbol";
import "./global-error.css";

// Styled by its own CSS file. The {" "}s don't show with those styles; they keep
// words apart if the file fails to load.
export default function GlobalError({
  error,
  retry,
}: {
  error: Error & { digest?: string };
  retry: () => void;
}) {
  const reportId = useErrorReport(error, "global");

  return (
    <html lang="en">
      <head>
        <title>Something went wrong | Thales</title>
      </head>
      <body className="ge">
        <main role="alert" aria-labelledby="global-error-title" className="ge-main">
          <div className="ge-box">
            <p className="ge-mark">
              <BrandSymbol />{" "}
              Thales
            </p>
            <h1 id="global-error-title" className="ge-title">
              The app could not start
            </h1>
            <p className="ge-text">
              Try again. If the problem continues, go to Home and start a fresh session.
            </p>
            <div className="ge-actions">
              <button type="button" onClick={retry} className="ge-btn ge-primary">
                Try again
              </button>{" "}
              {/* A plain anchor on purpose: Next clears this page only when the
                  path changes, so on /home a client navigation does nothing. */}
              {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
              <a href="/home" className="ge-btn ge-secondary">
                Go to Home
              </a>{" "}
              <ReportProblemLink
                reference={reportId}
                className="ge-btn ge-secondary"
                address={{ box: "ge-report", line: "ge-address", copy: "ge-btn ge-secondary" }}
              />
            </div>
            {reportId ? <p className="ge-ref">Reference: {reportId}</p> : null}
          </div>
        </main>
      </body>
    </html>
  );
}
