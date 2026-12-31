import { ReportProblemLink } from "@/src/features/support/ui/report-problem-link";

/** What this visit calls a message before the server has saved it. */
const LOCAL_ID = /^local-/;

/** "Report" under a reply, once the reply is saved: a temporary id finds nothing. */
export function ReportReplyLink({
  message,
  className = "",
}: {
  message: { id: string; savedId?: string };
  className?: string;
}) {
  const messageId = message.savedId ?? (LOCAL_ID.test(message.id) ? undefined : message.id);

  return messageId ? (
    <ReportProblemLink
      label="Report"
      messageId={messageId}
      className={`flex h-7 w-fit shrink-0 items-center rounded-row px-1 text-meta text-faint transition-colors hover:bg-surface-2 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${className}`}
    />
  ) : null;
}
