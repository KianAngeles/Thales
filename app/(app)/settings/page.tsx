import { PageIntro } from "@/app/_components/app/page-intro";
import { PlaceholderPanel } from "@/app/_components/app/placeholder-panel";
import { requireOnboardedAppUser } from "@/app/_lib/auth/session";

export default async function SettingsPage() {
  await requireOnboardedAppUser();

  return (
    <div className="space-y-8">
      <PageIntro
        eyebrow="Settings"
        title="Account and workspace controls have a home."
        description="This page will later hold profile controls, storage details, and study preferences after authentication is available."
      />
      <PlaceholderPanel
        meta="Future surface"
        title="Settings forms will live here."
        description="The shell is intentionally minimal for now so real account management can be added incrementally."
      />
    </div>
  );
}
