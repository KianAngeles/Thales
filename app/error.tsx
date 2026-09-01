"use client";

import { ErrorRecovery } from "@/src/ui/errors/error-recovery";

export default function AppError({
  error,
  retry,
}: {
  error: Error & { digest?: string };
  retry: () => void;
}) {
  return (
    <ErrorRecovery
      error={error}
      retry={retry}
      boundary="app"
      title="This page could not be loaded"
      description="Your work is still safe. Retry the page, or return to the dashboard and continue studying."
    />
  );
}
