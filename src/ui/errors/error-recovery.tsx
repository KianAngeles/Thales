"use client";

import { useErrorReport } from "@/src/ui/errors/use-error-report";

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
      <div className="w-full rounded-[28px] border border-border bg-surface p-8 text-center shadow-[var(--shadow)] sm:p-12">
        <p className="font-mono text-xs font-semibold uppercase tracking-[0.2em] text-primary">
          Thales recovery
        </p>
        <h1
          id={`${boundary}-error-title`}
          className="mt-4 font-serif text-3xl font-semibold text-foreground"
        >
          {title}
        </h1>
        <p className="mx-auto mt-3 max-w-lg text-sm leading-6 text-muted">
          {description}
        </p>
        <div className="mt-7 flex flex-wrap justify-center gap-3">
          <button
            type="button"
            onClick={retry}
            className="inline-flex h-11 items-center justify-center rounded-full bg-primary px-5 text-sm font-semibold text-on-primary transition hover:bg-primary-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            Try again
          </button>
          <a
            href="/dashboard"
            className="inline-flex h-11 items-center justify-center rounded-full border border-border bg-surface px-5 text-sm font-semibold text-foreground transition hover:bg-surface-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            Go to dashboard
          </a>
        </div>
        {reportId ? (
          <p className="mt-6 font-mono text-xs text-muted">
            Reference: {reportId}
          </p>
        ) : null}
      </div>
    </section>
  );
}
