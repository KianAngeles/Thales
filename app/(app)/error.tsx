"use client";

import { ErrorRecovery } from "@/src/ui/errors/error-recovery";

export default function WorkspaceError({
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
      boundary="workspace"
      title="This study view hit a problem"
      description="Retry this view without leaving your workspace, or return to the dashboard."
    />
  );
}
