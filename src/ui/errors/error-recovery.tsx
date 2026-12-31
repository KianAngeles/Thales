"use client";

import { ReportProblemLink } from "@/src/features/support/ui/report-problem-link";
import { useErrorReport } from "@/src/ui/errors/use-error-report";

const secondaryClassName =
  "inline-flex h-9 items-center justify-center rounded-control border border-border-strong px-4 text-ui font-medium text-foreground transition hover:border-border-stronger hover:bg-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

export function ErrorRecovery({
  error,
  retry,
  boundary,
  title,
  description,
}: {
  error: Error & { digest?: string };
  retry: () => void;
  boundary: "app" | "workspace";
  title: string;
  description: string;
}) {
  const reportId = useErrorReport(error, boundary);

  return (
    <section
      role="alert"
      aria-labelledby={`${boundary}-error-title`}
      className="mx-auto flex min-h-[60vh] max-w-2xl items-center justify-center px-4 py-12"
    >
      <div className="w-full rounded-card border border-border px-6 py-10 text-center sm:p-12">
        <h1
          id={`${boundary}-error-title`}
          className="text-title font-semibold text-foreground"
        >
          {title}
        </h1>
        <p className="mx-auto mt-1.5 max-w-lg text-ui leading-6 text-muted">
          {description}
        </p>
        <div className="mt-7 flex flex-wrap justify-center gap-3">
          <button
            type="button"
            onClick={retry}
            className="inline-flex h-9 items-center justify-center rounded-control bg-primary px-4 text-ui font-medium text-on-primary transition hover:bg-primary-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            Try again
          </button>
          {/* A plain anchor on purpose: a full load is the reset an error
              boundary needs, where a client navigation could keep whatever
              state broke. (The app's catch-all 404 route makes the lint rule
              treat every path as a page.) */}
          {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
          <a
            href="/home"
            className={secondaryClassName}
          >
            Go to Home
          </a>
          {/* With no form to open, the link joins the row and the address goes under it. */}
          <ReportProblemLink
            reference={reportId}
            className={secondaryClassName}
            address={{
              box: "contents",
              line: "flex basis-full flex-wrap items-center justify-center gap-3 text-ui text-muted",
              copy: secondaryClassName,
            }}
          />
        </div>
        {reportId ? (
          <p className="mt-6 font-mono text-meta text-faint">
            Reference: {reportId}
          </p>
        ) : null}
      </div>
    </section>
  );
}
