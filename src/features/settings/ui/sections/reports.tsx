import { ReportRows } from "@/src/features/settings/ui/report-rows";
import { SettingsSection } from "@/src/features/settings/ui/settings-primitives";
import { formatTime } from "@/src/features/support/domain/report-link";
import type { OwnerReport } from "@/src/features/support/server/reports";

// Drawn for the owner only: settings-content.tsx leaves it out for everyone else.
export function ReportsSection({ reports, timeZone }: { reports: OwnerReport[]; timeZone: string }) {
  return (
    <SettingsSection
      id="reports"
      title="Problem reports"
      description="What students sent from Report a problem. The newest 50 are here, and each is deleted after 180 days or with the student's account."
    >
      <ReportRows reports={reports.map(({ createdAt, ...report }) => ({ ...report, time: formatTime(createdAt, timeZone) }))} />
    </SettingsSection>
  );
}
